// Headless-browser walkthrough of every user flow. Usage: npm run dev, then `npm run e2e [baseUrl] [screenshotDir]`.
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright';
const BASE = process.argv[2] ?? process.env.BASE_URL ?? 'http://localhost:5173';
const SHOTS = process.argv[3];
const errors = [];
const browser = await chromium.launch();
const mk = async (opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, ...opts });
  const page = await ctx.newPage();
  page.on('console', (m) => m.type() === 'error' && errors.push(`[console] ${m.text()}`));
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  // /nearby may 503 when the public place APIs are down; the UI handles that.
  page.on('response', (r) => r.status() >= 500 && !r.url().includes('/nearby') && errors.push(`[5xx] ${r.url()}`));
  return page;
};
const shot = async (page, name, full = true) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full });
const step = async (name, fn) => { try { await fn(); console.log('PASS', name); } catch (e) { console.log('FAIL', name, e.message.split('\n')[0]); errors.push(name); } };

/** WCAG 2.1 AA audit with axe-core; fails the step on any violation. */
const audit = async (page, where) => {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  if (violations.length)
    throw new Error(`${where}: ` + violations.map((v) => `${v.id} (${v.nodes.length}): ${v.nodes[0].target.join(' ')}`).join('; '));
};

// 1. Demo trip: every tab renders
const a = await mk();
await a.goto(BASE);
await shot(a, '01-home', false);
await step('a11y home', () => audit(a, 'home'));
await step('demo opens', async () => {
  await a.getByRole('button', { name: 'Try a demo trip' }).click();
  await a.getByRole('tab', { name: 'Overview' }).waitFor();
});
for (const tab of ['Overview', 'Expenses', 'Route', 'People', 'Summary']) {
  await step(`tab ${tab}`, async () => {
    await a.getByRole('tab', { name: tab }).click();
    await a.waitForTimeout(300);
    const txt = await a.locator('[role=tabpanel]').innerText();
    if (txt.length < 30) throw new Error('panel nearly empty');
    await shot(a, `0${['Overview','Expenses','Route','People','Summary'].indexOf(tab)+2}-${tab.toLowerCase()}`);
  });
  await step(`a11y ${tab}`, () => audit(a, tab));
}
await step('a11y add-expense dialog', async () => {
  await a.getByRole('tab', { name: 'Expenses' }).click();
  await a.getByRole('button', { name: 'Add expense' }).first().click();
  await a.locator('dialog[open]').waitFor();
  await audit(a, 'expense dialog');
  await a.keyboard.press('Escape');
  await a.getByRole('tab', { name: 'Summary' }).click();
});
await step('a11y nearby dialog', async () => {
  await a.getByRole('tab', { name: 'Route' }).click();
  await a.getByRole('button', { name: 'Nearby places around Jaipur' }).click();
  await a.locator('dialog[open] .chips, dialog[open] .empty, dialog[open] .error').first().waitFor({ timeout: 15000 });
  await audit(a, 'nearby dialog');
  await a.keyboard.press('Escape');
  await a.getByRole('tab', { name: 'Summary' }).click();
});
await step('summary table toggle', async () => {
  await a.getByRole('button', { name: 'Show as tables' }).click();
  await a.getByRole('columnheader', { name: 'Category' }).waitFor();
  await a.getByRole('button', { name: 'Show charts' }).click();
});
await step('mobile layout', async () => {
  await a.setViewportSize({ width: 375, height: 800 });
  await a.getByRole('tab', { name: 'Overview' }).click();
  await shot(a, '07-mobile-overview');
  const overflow = await a.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (overflow) throw new Error('horizontal overflow on mobile');
  await a.setViewportSize({ width: 1280, height: 860 });
});

// 2. Fresh trip: create → join from another device → expense → settle
const b = await mk();
await b.goto(BASE);
let code;
await step('create trip', async () => {
  await b.getByLabel('Trip name').fill('Goa weekend');
  await b.locator('#c-origin').fill('Pune');
  await b.locator('#c-dest').fill('Goa');
  await b.locator('#c-admin').fill('Asha');
  await b.getByRole('button', { name: 'Create trip' }).click();
  await b.getByRole('tab', { name: 'People' }).click();
  code = (await b.locator('.invite .code').innerText()).trim();
  if (!/^[A-Z0-9]{8}$/.test(code)) throw new Error('bad code ' + code);
});
const c = await mk();
await step('join from second device', async () => {
  await c.goto(BASE);
  await c.getByLabel('Invite code').fill(code);
  await c.locator('#j-name').fill('Bilal');
  await c.getByRole('button', { name: 'Join trip' }).click();
  await c.getByRole('tab', { name: 'Overview' }).waitFor();
});
await step('first device sees new member via polling', async () => {
  await b.getByText('Bilal').first().waitFor({ timeout: 10000 });
});
await step('add expense equal split', async () => {
  await b.getByRole('tab', { name: 'Expenses' }).click();
  await b.getByRole('button', { name: 'Add expense' }).first().click();
  await b.getByLabel('What was it for?').fill('Beach shack dinner');
  await b.getByLabel(/^Amount/).fill('1000.01');
  await shot(b, '08-add-expense', false);
  await b.locator('dialog').getByRole('button', { name: 'Add expense' }).click();
  await b.getByText('Beach shack dinner').waitFor();
});
await step('second device sees balance and settles', async () => {
  await c.getByText(/You owe/).waitFor({ timeout: 10000 });
  c.once('dialog', (d) => d.accept());
  await c.getByRole('button', { name: 'Mark paid' }).click();
  await c.getByText('Settled').first().waitFor({ timeout: 10000 });
});
await step('bad input shows error, no 500', async () => {
  await b.getByRole('button', { name: 'Add expense' }).first().click();
  await b.getByLabel('What was it for?').fill('x');
  await b.getByLabel(/^Amount/).fill('-5');
  await b.locator('dialog').getByRole('button', { name: 'Add expense' }).click();
  await b.waitForTimeout(400);
  const open = await b.locator('dialog[open]').count();
  if (!open) throw new Error('dialog closed on invalid amount');
  await b.keyboard.press('Escape');
});
await step('bad join code error', async () => {
  const d = await mk();
  await d.goto(BASE);
  await d.getByLabel('Invite code').fill('ZZZZZZZZ');
  await d.locator('#j-name').fill('X');
  await d.getByRole('button', { name: 'Join trip' }).click();
  await d.getByRole('alert').filter({ hasText: /./ }).first().waitFor({ timeout: 5000 });
});
await step('unknown trip link shows error state', async () => {
  const d = await mk();
  await d.goto(BASE + '/t/doesnotexist');
  await d.waitForTimeout(800);
  const t = await d.locator('main').innerText();
  if (!/not|access|link/i.test(t)) throw new Error('no error state: ' + t.slice(0, 120));
});
console.log('\nERRORS:', errors.length ? errors.join('\n') : 'none');
await browser.close();
process.exitCode = errors.filter((e) => !e.startsWith('[console]')).length ? 1 : 0;
