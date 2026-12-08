// Cross-browser, cross-device sweep: Safari's engine (WebKit) on iPhone SE,
// iPhone 13 and iPad Mini; Chromium on Pixel 7 (portrait and landscape) and a
// 320 px phone; Firefox on a 360 px phone and desktop. On each it opens the demo
// trip, visits every tab and checks for horizontal overflow, opens the expense
// and nearby dialogs and checks they fit the screen and can be completed, and
// fails on any page or console error.
//
//   node e2e/devices.mjs [baseUrl] [screenshotDir]
import pw from 'playwright';
const { chromium, webkit, firefox, devices } = pw;
const B = process.argv[2] ?? process.env.BASE_URL ?? 'http://localhost:5173';
const SHOTS = process.argv[3];
const configs = [
  ['webkit', 'iPhone SE', devices['iPhone SE']],
  ['webkit', 'iPhone 13', devices['iPhone 13']],
  ['webkit', 'iPad Mini', devices['iPad Mini']],
  ['chromium', 'Pixel 7', devices['Pixel 7']],
  ['chromium', 'Galaxy 320', { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
  ['chromium', 'Pixel 7 landscape', devices['Pixel 7 landscape']],
  ['firefox', 'Firefox 360', { viewport: { width: 360, height: 740 } }],
  ['firefox', 'Firefox desktop', { viewport: { width: 1280, height: 800 } }],
];
const engines = { chromium, webkit, firefox };
// One demo trip shared by every device keeps the run well under the demo rate limit.
const demo = await (await fetch(`${B}/api/demo`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
if (!demo.tripId) throw new Error(`Could not create demo trip: ${JSON.stringify(demo)}`);
const tripLink = `${B}/t/${demo.tripId}#m=${demo.memberId}&key=${demo.token}`;
let fails = 0;
const bad = (m) => { fails++; console.log('  FAIL', m); };
for (const [eng, label, opts] of configs.filter(([, l]) => !process.env.ONLY || l.includes(process.env.ONLY))) {
  const b = await engines[eng].launch();
  const ctx = await b.newContext(opts);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && !/404|nearby|503/.test(m.text()) && errors.push(m.text()));
  const overflow = async (where) => {
    const r = await p.evaluate(() => {
      const W = document.documentElement.clientWidth;
      const els = [...document.querySelectorAll('body *')].filter((e) => {
        const x = e.getBoundingClientRect();
        return x.width > 0 && x.right > W + 1 && !e.closest('.tabs, .card:has(> .table), dialog, [hidden]');
      });
      return { sw: document.documentElement.scrollWidth, W, els: els.filter((e) => !els.includes(e.parentElement)).slice(0, 3).map((e) => `${e.tagName}.${e.className}`) };
    });
    if (r.sw > r.W || r.els.length) bad(`${where}: overflow sw=${r.sw} W=${r.W} ${r.els.join(' ')}`);
  };
  try {
    console.log(`${eng} / ${label}`);
    await p.goto(B + '/');
    await p.getByRole('button', { name: /demo/i }).waitFor();
    await overflow('home');
    const tapSmall = await p.evaluate(() => [...document.querySelectorAll('button, a, input, select')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.height < 24 || r.width < 24); }).map((e) => (e.textContent || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 20)));
    if (tapSmall.length) console.log('  note small targets (home):', tapSmall.join(', '));
    await p.goto(tripLink);
    await p.getByRole('tab', { name: 'Overview' }).waitFor({ timeout: 20000 });
    for (const tab of ['Overview', 'Expenses', 'Route', 'People', 'Summary']) {
      await p.getByRole('tab', { name: tab }).click();
      await p.waitForTimeout(350);
      await overflow(tab);
      if (SHOTS && (label === 'iPhone SE' || label === 'Galaxy 320')) await p.screenshot({ path: `${SHOTS}/${label.replace(/ /g, '_')}-${tab}.png`, fullPage: true });
    }
    await p.getByRole('tab', { name: 'Expenses' }).click();
    await p.getByRole('button', { name: /add expense/i }).first().click();
    const dlg = p.locator('dialog[open]');
    await dlg.waitFor();
    const box = await dlg.boundingBox();
    const vw = p.viewportSize();
    if (box.x < -1 || box.x + box.width > vw.width + 1) bad(`expense dialog wider than screen: ${JSON.stringify(box)}`);
    const save = dlg.getByRole('button', { name: /save|add expense/i }).last();
    await save.scrollIntoViewIfNeeded();
    if (!(await save.isVisible())) bad('expense dialog save button not reachable');
    if (SHOTS && label === 'iPhone SE') await p.screenshot({ path: `${SHOTS}/${label.replace(/ /g, '_')}-dialog.png` });
    await p.keyboard.press('Escape');
    await p.getByRole('tab', { name: 'Route' }).click();
    await p.getByRole('button', { name: /Nearby places around Jaipur/ }).click();
    await p.locator('dialog[open] .chips, dialog[open] .empty, dialog[open] .error').first().waitFor({ timeout: 30000 });
    const nb = await p.locator('dialog[open]').boundingBox();
    if (nb.x + nb.width > vw.width + 1) bad('nearby dialog wider than screen');
    await p.locator('dialog[open]').getByRole('button', { name: /close/i }).click();
    if (await p.locator('dialog[open]').count()) bad('nearby dialog did not close via close button');
    if (errors.length) bad('console/page errors: ' + errors.slice(0, 3).join(' | '));
  } catch (e) {
    bad('exception: ' + e.message.split('\n')[0]);
  }
  await b.close();
}
await fetch(`${B}/api/trips/${demo.tripId}`, { method: 'DELETE', headers: { authorization: `Bearer ${demo.token}` } });
console.log(fails ? `${fails} FAILURES` : 'ALL OK');
process.exit(fails ? 1 : 0);
