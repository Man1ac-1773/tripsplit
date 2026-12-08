[![CI](https://github.com/Man1ac-1773/tripsplit/actions/workflows/ci.yml/badge.svg)](https://github.com/Man1ac-1773/tripsplit/actions/workflows/ci.yml)

# TripSplit

A shared trip planner and expense splitter. Plan the route together, log who paid for what, and finish with the fewest transfers that settle everyone up.

- **Live app:** https://tripsplit-weld.vercel.app
- **Problem statement:** [`PS.md`](PS.md)

No sign-up. Create a trip, share the invite code, and everyone gets a personal link that works on any device. Try **"Try a demo trip"** on the home page to see a fully populated Rajasthan trip, including a late joiner, fixed costs and an exact split.

## Screenshots

| Overview | Summary |
| --- | --- |
| ![Overview](docs/screenshots/02-overview.png) | ![Summary](docs/screenshots/06-summary.png) |
| ![Expenses](docs/screenshots/03-expenses.png) | ![Route](docs/screenshots/04-route.png) |

<img src="docs/screenshots/07-mobile-overview.png" alt="Mobile overview" width="300">

## Features

| Area | What's there |
| --- | --- |
| Trips & people | Create a trip (dates, currency, optional budget). Join with an 8-character code. Admins and members. Personal device links. Admins can rotate the invite code or reissue a member's link. Close and reopen a trip. |
| Route | Ordered multi-stop itinerary with arrive and depart times and notes. Travel mode per leg (car, bus, train, flight, bike, walk). Insert a stop anywhere and reorder it. Concurrent edits are caught by optimistic versioning. |
| Expenses | Six categories. **Equal** or **exact** splits. Pick the payer and participants. Mark costs as *fixed* (pre-booked). Filter by category and person. Grouped by day. Anyone can add an expense, and the creator, the payer or an admin can edit it. |
| Late joiners / early leavers | Each member has a `joinedAt` and an optional `leftAt`. See the rule below. |
| Live balances | Paid, consumed, settled and net per person. Updates on every device in about a second through real-time long polling. |
| Settlement | The minimum number of transfers. Mark a transfer as paid and it's recorded as a payment, so balances move to zero. |
| End-of-trip analysis | Total, per-person average, fixed vs variable, busiest day, budget variance, spend by category, day-wise trend, paid vs consumed per person, final settlement, a table view of every chart, and a CSV export. |
| States | Loading, empty, error and offline/stale states on every screen. Errors from the API are human-readable. |

## Extra features (beyond section 4)

- **One-click demo trip.** The PS's Rajasthan scenario comes pre-filled, with Neha joining on Day 4, so evaluators can see everything without any setup.
- **Real-time sync (the PS bonus).** The PS minimum is refresh-based sync. Here each open trip holds a long-poll request, and the server replies as soon as the trip's version changes, so edits show up on other devices in about a second. There's no WebSocket server to run, it works within Vercel's serverless functions, and hidden tabs stop polling.
- **Record payments.** "Mark paid" on a settlement step records the transfer, and balances update for everyone.
- **Trip budget.** A progress bar on the overview, and over/under budget in the summary.
- **Activity feed.** Who added, edited or removed what, and when.
- **Copy for group chat.** One tap copies the settlement as plain text, ready to paste into WhatsApp.
- **CSV export** of every expense with each person's share. Safe against formula injection.
- **Personal device links.** No accounts. An admin can reissue a lost link, which revokes the old one, and rotate a leaked invite code.
- **Close and reopen a trip.** A closed trip locks expenses, the route and members, so the totals are final. Settlement payments can still be marked as paid, because that is how a closed trip gets settled.
- **Search and filters** on expenses by text, category and person.
- **Table view for every chart,** plus dark mode, keyboard navigation and screen-reader labels.
- **Offline-aware.** When the connection drops it shows the last saved data with a banner.
- **Length of stay** shown for each stop, worked out from its arrive and depart times.
- **Route map** (the PS's scenario step 8). A schematic SVG map of the stops with a line style for each travel mode and labels that don't collide. It's drawn in the browser with no map tiles and no third-party requests, so the strict CSP stays intact.
- **Travel estimates for each leg.** Distance and time from the coordinates, using a detour factor, typical speed and boarding overhead for each mode (for example, a flight adds 2 h of airport time). There's also a trip total.
- **Local food for each stop.** The Nearby dialog has an "Eat" section listing the signature dishes of the region the stop is in, for example dal baati churma and laal maas in Rajasthan, or Goan fish curry and bebinca in Goa. The region is found with a reverse geocode, and dishes come from a curated table covering every Indian state and UT plus popular countries. A link searches nearby restaurants on OpenStreetMap. This completes the PS's step 8: travel times, places to visit and local food.
- **Places to visit near each stop.** Sights within 10 km from Wikipedia geosearch. Landmarks like forts, palaces, temples and lakes are ranked first. Administrative pages such as constituencies, railway halts and wards are filtered out.
- **Smart place lookup.** Stops are geocoded on the server with OpenStreetMap Nominatim (rate-limited to one request per second, results cached). Ambiguous names are resolved toward the rest of the trip, so "Goa" after Mumbai lands in India, not Genoa. Lookups fail soft: a stop that can't be found still works, it just isn't drawn on the map.

## The late-joiner rule

A member is **active** for an expense when `joinedAt ≤ spentAt < leftAt` (`shared/money.ts → isActiveAt`).

How `joinedAt` is set:

- Joining with the invite code records the time you join. People who join before the trip starts count from the start of the trip, so pre-booked costs include them.
- The join form has an optional **Joining from** field, and admins can set a join date when adding someone or edit it later. This covers someone who joins on Day 4 but only gets round to opening the link afterwards, or a trip that is being logged after the fact.

- When you add an expense, the participant list defaults to the members who were active at that expense's time. If Neha joins on Day 4 at 10:00, she isn't preselected for the Day 1 hotel, and she is for Day 4 lunch.
- The server enforces this. A non-admin can't charge someone for an expense dated before they joined or after they left. The API returns `403` and names the people affected.
- **Admin override:** an admin can include anyone. One example is a pre-booked stay that a late joiner agreed to share. The form shows a warning next to each out-of-window person so the override is deliberate.
- Fixed costs follow the same rule. The *fixed* flag only labels the cost for the analysis.

## How the money works

All money logic lives in `shared/money.ts`. It's deterministic, and it's shared by the browser and the server. No LLM is involved.

- **Integer minor units everywhere** (paise or cents; 0 decimals for JPY). Amounts are parsed from text without floating point and stored as `bigint`.
- **Equal split with exact rounding:** `amount ÷ n` is floored, and the leftover minor units go one each to the first participants in a stable order. Shares always sum exactly to the total. For example, ₹100.00 split 3 ways becomes 33.34 + 33.33 + 33.33.
- **Exact split:** shares must sum exactly to the total. Otherwise the API returns a `400` that names the difference.
- **Balances:** `net = paid − consumed + sent − received`. The nets across a trip always sum to zero, and the tests assert this.
- **Settlement:** the fewest transfers equals *n − (the maximum number of disjoint zero-sum groups)*. For up to 16 non-zero balances we solve that exactly with a subset dynamic program in O(2ⁿ·n), which also collapses circular debts. For example, nets `{+6, +5, −5, −4, −2}` settle in **3** transfers, where naive greedy pairing needs 4. Larger groups fall back to greedy matching, which still uses at most n−1 transfers.

## Architecture

```
src/      React 19 SPA (Vite). No UI framework, one hand-written CSS file, charts in plain HTML and CSS.
shared/   Types and money logic, imported by both sides.
server/   Framework-agnostic API: handle(req) → res.
  api.ts        router, error mapping, JSON content-type check
  core.ts       shared types, auth, row mappers, rate limiting, activity log helpers
  routes/       trips, members, stops, expenses, payments (one module each)
  validate.ts   input validation · db.ts schema + Neon/PGlite · geo.ts, food.ts, demo.ts
api/      Thin Vercel Function adapter around server/api.ts.
tests/    Vitest: unit tests for the money logic and end-to-end API tests against real Postgres (PGlite).
```

- **Database:** Postgres. Production uses Neon over HTTP (`@neondatabase/serverless`). Dev and tests use PGlite, a real Postgres engine in WASM, so `npm run dev` needs no setup and tests run against the same SQL. The schema migrates itself on first request.
- **Sync:** every write bumps `trips.version`. Clients long-poll `GET /api/trips/:id?v=<version>&wait=1`. The server checks that one indexed row every 750 ms for up to 20 s, then returns the full snapshot as soon as the version moves, or `{unchanged:true}` (a few bytes) on timeout. The client re-arms immediately, aborts while the tab is hidden, and backs off when offline. After your own edits it refetches straight away.
- **Atomic writes:** each change and its activity-log entry go in one statement or transaction.

## Security

- **Capability tokens:** each member gets 32 random bytes (base64url). Only the **SHA-256 hash** is stored. The token travels as `Authorization: Bearer` and is kept in `localStorage`. Personal links carry it in the URL **fragment** (`#key=`), which never reaches servers, logs or `Referer`.
- Every query is scoped to the caller's trip. Admin-only actions are checked on the server. The last admin can't be removed or demoted.
- **All SQL is parameterised.** Input is validated server-side (`server/validate.ts`): types, lengths, enum values, date ranges, amount caps and stripped control characters. Database `CHECK` constraints back up the money and date rules (positive amounts, end date not before start, departure not before arrival).
- `415` for non-JSON bodies. Per-IP rate limits on create, join and demo. Size limits on members, stops, expenses and payments.
- **Headers** (`vercel.json`): strict CSP (`default-src 'self'`, no inline scripts), HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer` and a locked-down `Permissions-Policy`. API responses are `no-store`.
- CSV export neutralises spreadsheet formula injection.
- No secrets in the client. `DATABASE_URL` exists only on the server.

## Accessibility

- Tested in WebKit (Safari), Chromium and Firefox on phones from 320 px wide, tablets and desktop, with no horizontal scrolling on any screen (see Testing).
- Semantic landmarks and a skip link. ARIA tabs with arrow, Home and End keys. Native `<dialog>` for modals, which handles the focus trap and Esc.
- Every input has a label. Errors are announced with `role="alert"` and the stale state with `role="status"`.
- Charts never rely on colour alone. Each has a visible value label and a **"Show as tables"** toggle, and the day bars are keyboard-focusable with accessible names.
- High-contrast dark theme (text above 14:1, accent 16:1 on the background). Visible focus rings. `prefers-reduced-motion` and `forced-colors` are respected. Layout is responsive down to 320 px.

## Efficiency

- About 83 KB gzipped of JS in total. Six runtime dependencies: React, React DOM, the Neon driver (server only), nanoid and two self-hosted font packages.
- Long polls carry a version number: an idle trip costs one indexed lookup per 750 ms server-side and a few bytes per 20 s on the wire. Rendering is memoised, and settlement is a bit-mask DP over typed arrays.
- Hashed assets are served with `immutable` caching. The API is a single function with lazy database initialisation.

## Testing

```bash
npm test        # 55 tests: money, geo and CSV units + full API flows on real Postgres (PGlite)
npm run coverage  # ~83% statements, ~87% lines over server/ and shared/ (money.ts 99%)
npm run lint    # oxlint
npm run build   # tsc (strict) + vite build
npm run e2e     # headless-browser walkthrough + axe-core WCAG 2.1 AA audit (needs `npm run dev` and `npx playwright install chromium`)
npm run e2e:devices  # cross-browser + mobile sweep: WebKit, Chromium and Firefox on 8 phone/tablet/desktop sizes
```

**CI** (`.github/workflows/ci.yml`) runs lint, a strict typecheck and build, tests with coverage, the browser walkthrough with the accessibility audit, the cross-browser device sweep, and `npm audit` on every push.

**Cross-browser and mobile sweep** (`e2e/devices.mjs`). The app is checked in three browser engines on eight screens: Safari's engine (WebKit) on iPhone SE, iPhone 13 and iPad Mini; Chromium on a Pixel 7 in portrait and landscape and on a 320 px phone; and Firefox on a 360 px phone and on desktop. On each one the sweep opens a trip, visits every tab, checks nothing is wider than the screen, opens the add-expense and nearby dialogs to check they fit and can be completed, and fails on any page or console error. It runs with touch and mobile emulation where the device has them. The sweep found three real layout bugs, all now fixed: long unbroken names widened the page, route cards overflowed by about 15 px on small phones, and a long trip name pushed the tabs off screen.

**Adversarial testing on the live site.** A separate pass attacked the deployed app with the cases in section 5 and beyond. It covered the section 9 scenario recomputed by hand, concurrent edits to the same expense and stop, bad amounts (`0`, negative, `1e20`, strings, `null`), exact shares that are short, over, negative or duplicated, circular debts, cross-trip tokens and IDs, every admin-only action as a non-admin, HTML and script in names, emoji, impossible dates, malformed JSON and oversized bodies. It found five bugs, all fixed (the four server bugs have regression tests):
- an equal split with nobody selected returned 500;
- dates like 30 February returned 500 (JavaScript rolls them into March, so they slipped past validation);
- two stops inserted at the same spot at once broke later inserts (stop positions are now renumbered when they collide);
- `Content-Type: Application/JSON` was rejected because the check was case-sensitive;
- names that start with an emoji showed a broken avatar letter.

**Security audit.** A code review against the grading criteria checked git history for leaked secrets (none), SQL parameterisation, SSRF in the geocoding calls, CSV injection and the security headers. It found three issues, all fixed with tests:
- removing a member ID from another trip wrote that person's name into your trip's activity log before returning 404 (lookups are now scoped to the trip and checked before any write);
- member edits were still allowed on closed trips;
- a member joining a future-dated trip in advance could not say when they would actually join (the join form now takes an optional "Joining from" time).

**Accessibility audit.** axe-core checks the home page, all five trip tabs, the add-expense dialog and the nearby dialog against WCAG 2.1 A/AA, with zero violations.

Every flow was also driven end to end in a headless browser: the demo trip and all five tabs, the table-view toggle, the mobile layout with no horizontal overflow, creating a trip, joining from a second device, the second device seeing the change by polling, adding an expense, settling from the other device, invalid amounts, a bad invite code and an unknown trip link. That walkthrough caught one real bug, now covered by a regression test: a trip creator wasn't counted as active for an expense logged that same minute.

The tests cover parsing and formatting, the rounding remainder, exact-split validation, the active-window edges, the zero-sum invariant, settlement optimality (plus 200 randomised rounds), the trip lifecycle, auth isolation between trips, polling, admin-only actions, stop-version conflicts, late-joiner rejection and admin override, settling to zero, edit conflicts, member protection, the closed-trip lock, code and link rotation, the activity log, demo consistency, 404, 415 and rate limiting.

## Edge cases handled

| Case | Behaviour |
| --- | --- |
| Uneven split (₹100 ÷ 3) | Leftover paise are distributed deterministically, and the shares sum exactly to the total |
| Exact shares don't add up | `400` with the difference |
| Expense before someone joined | Not preselected. The server blocks it for non-admins. An admin can override with a visible warning |
| Member leaves mid-trip | Excluded from later expenses by default, and they keep their history |
| Removing a member with expenses | Blocked. Mark them as left instead |
| Two people edit the same stop or expense | The second save gets `409` and the client refreshes |
| Stop departs before it arrives, or trip ends before it starts | Rejected by validation and DB constraints |
| Closed trip | Expenses, route and members are locked until an admin reopens it; settlement payments can still be recorded |
| Lost device | An admin reissues the member's link, which invalidates the old one |
| Leaked invite code | An admin rotates it |
| Offline or server down | "Offline — showing last saved data" banner, and a retry on reconnect |
| Huge or negative amounts, junk input | Validation errors, never a 500 |
| Equal split with nobody selected | `400` "Pick at least one person" |
| Impossible dates (30 Feb) | `400`, never silently rolled into March |
| Two people insert a stop at the same spot | Both are kept, and the route is renumbered so later inserts land where you click |
| Very long names, emoji names | Wrap on narrow screens; avatars use the first whole character, so emoji are not split |
| Joining a trip before it starts | "Joining from" sets when you actually join, so you are not charged for earlier days |

## Running locally

```bash
npm install
npm run dev     # http://localhost:5173. API included, in-memory Postgres, no setup.
```

To use a real database, copy `.env.example` to `.env` and set `DATABASE_URL`.

## Deploying (Vercel + Neon)

1. Import the GitHub repo into Vercel. The framework is detected as Vite.
2. Go to **Storage → Create → Neon Postgres** and connect it to the project. This sets `DATABASE_URL`.
3. Deploy. Tables are created on the first API request.

## License

MIT. See [LICENSE](LICENSE).
