# Development

## Project structure

```
gpa-calculator/
├── .github/workflows/
│   └── ci.yml             # Lint, format check, tests and npm audit on the .nvmrc Node version, plus a gitleaks secret scan
├── db/
│   ├── db.js              # MySQL connection pool
│   └── schema.sql         # Database schema
├── docs/                  # Guides like this one; images/ holds the README screenshots
├── lib/
│   ├── scales.js          # Resolves grading-system ids for routes (hook for custom scales)
│   ├── app-url.js         # Public site address (APP_URL) shared by OAuth, robots.txt and sitemap.xml
│   ├── password.js        # scrypt password hashing
│   ├── account-status.js  # State machine for an account's lifecycle (users.status)
│   ├── grades-consent.js  # State machine and current version of the consent to store grades
│   ├── session-state.js   # State machine for who a session belongs to (session.auth)
│   └── rate-limit.js      # Failed-attempt counter stored in MySQL (memory fallback)
├── middleware/
│   └── auth.js            # Session guard for protected routes
├── public/
│   ├── home.html          # Homepage: Overview and How to use it tabs
│   ├── home.js            # Homepage tabs
│   ├── login.html         # Sign-in page
│   ├── login.js           # Sign-in form and OAuth error messages
│   ├── setup.html         # Choose a username and password after the first OAuth sign-in
│   ├── setup.js           # Setup form logic
│   ├── 404.html           # Not-found page
│   ├── dashboard.html     # Main app: header tabs, New Term, Cumulative, History, Settings
│   ├── dashboard.js       # Dashboard entry: wires the views in app/ together and loads the page
│   ├── app/               # Dashboard ES modules
│   │   ├── shared.js      # DOM lookup, escaping, toasts, confirm dialog, API calls, scale formatting
│   │   ├── nav.js         # Switching views by the URL hash
│   │   ├── lists.js       # Loading the saved terms and saved CGPA lists
│   │   ├── term.js        # New Term view
│   │   ├── cumulative.js  # Cumulative view: term picker, extra subjects, CGPA calculation and saving
│   │   ├── target.js      # Cumulative view's Target tab
│   │   ├── consent.js     # Asking for, showing and withdrawing consent to store grades
│   │   ├── saved-cgpa.js  # Cumulative view's Saved CGPA tab
│   │   ├── history.js     # History view: scale panel, trend chart, term cards, CSV and PDF transcript
│   │   └── settings.js    # Settings view and the signed-in account
│   ├── css/               # Styles: base.css on every page, then one file per page or dashboard view
│   ├── grading-scales.js  # Grading systems as data + GPA math, shared by the server and dashboard
│   ├── course-row.js      # What an unfinished course row still needs (also used by the tests)
│   ├── myiit-paste.js     # Parses grades copied from MyIIT (also used by the tests)
│   ├── cumulative-state.js # State machine for the Cumulative view's calculation
│   ├── term-form-state.js # State machine for the New Term form's mode (new, copy, editing)
│   ├── list-state.js      # State machine for loading the saved terms and saved CGPA lists
│   ├── transcript.js      # Terms in date order per grading system, running CGPA and the CSV (also used by the tests)
│   ├── trend-chart.js     # Draws the History chart as SVG
│   ├── target-gpa.js      # Average needed next term for a target CGPA
│   ├── analytics.js       # Filters what Vercel Web Analytics may count
│   ├── darkmode.js        # Theme handling (follows the system until you choose)
│   ├── fonts/             # Self-hosted Inter variable font and its OFL license
│   ├── icons/             # App icons (192, 512, maskable, Apple touch icon)
│   ├── favicon.ico        # Legacy favicon for crawlers and old browsers
│   ├── logo.svg           # Vector logo and modern favicon
│   ├── manifest.webmanifest # Install-to-home-screen metadata
│   ├── og-image.png       # 1200×630 social share image
│   └── llms.txt           # Plain-language summary for AI crawlers
├── routes/
│   ├── auth.js            # OAuth, password sign-in, setup, change password, session routes
│   └── gpa.js             # GPA and CGPA routes
├── services/
│   ├── gpa.js             # Term and CGPA validation, GPA maths and queries
│   └── users.js           # Sign-in policy, account linking, passwords, setup, preferences
├── scripts/
│   ├── setup-db.js        # Creates/upgrades the tables (npm run db:setup)
│   ├── import-terms.js    # Copies terms from an old mysqldump (npm run db:import)
│   └── seed-demo.js       # Resets the local demo account for screenshots (npm run db:seed-demo)
├── test/                  # Automated tests (npm test); only database.test.js needs a database
├── server.js              # Express app, security headers, robots.txt and sitemap.xml
├── LICENSE                # Sprucetrap Source-Available License 1.1
├── vercel.json            # Clean URLs and security headers on Vercel
└── .env.example           # Environment template
```

## Automated tests

```bash
npm test
```

The tests use Node's built-in test runner. All but one file need **no database** (they point at an address that refuses connections and keep sessions in memory). `test/database.test.js` runs only when `TEST_DATABASE_URL` is set, as it is in CI.

To run it locally, create an empty database whose name ends in `_test`. The tests **delete every row in it**, and refuse any other name. From Git Bash:

```bash
DATABASE_URL=mysql://USER:PASSWORD@localhost:3306/gpa_app_test DB_SSL=false npm run db:setup
TEST_DATABASE_URL=mysql://USER:PASSWORD@localhost:3306/gpa_app_test npm test
```

CI: GitHub Actions ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs them, plus `npm run lint`, `npm run format:check`, `npm audit` and a gitleaks scan of the full history, on the Node version in `.nvmrc` for every push and pull request to `main`; a newer push cancels the older run.

| File | Covers |
| --- | --- |
| `test/grading-scales.test.js` | Scale lookup, grade normalising (`1` → `1.00`, `drp` → `DROP`), weighted GPA, credit-only grades, standings, every preset (well-formed data, points, percentage range, conditional and NP grades) and which grades carry over when a term switches systems |
| `test/scales-api.test.js` | Routes with a stubbed database: account-default scale, saving on a percentage preset, an all-failing CGPA on a 4.0 scale, unknown scale ids, grades off the scale, edits keeping their scale, refusing mixed-scale CGPAs, the preferences endpoint |
| `test/database.test.js` | The main flows on a real MySQL database: sign-in, term and CGPA create/read/update/delete, one user kept out of another's terms, password change and logout, accents, the sign-in limit, the history index |
| `test/oauth-callbacks.test.js` | Google and GitHub sign-in from the callback on, with the providers and database stubbed: new accounts, linking by email, refused emails, replacing a forgotten password, logout |
| `test/course-row.test.js` | Which fields an unfinished course row still needs, and the message that says so |
| `test/grades-consent.test.js` | Consent to storing grades: the machine, saves refused without it, agreeing, withdrawing, and the dialog's version and unticked box |
| `test/delete-account.test.js` | Deleting your own account: password needed, everything removed or nothing |
| `test/analytics.test.js` | What page view counts may contain, and that every page loads the filter first |
| `test/gpa.test.js` | Weighted GPA, `P` / `INC` / `DROP` rules, input validation limits, optional course code |
| `test/seed-demo.test.js` | The demo seed writes only to `gpa_app_dev`, and its sample terms pass the same checks as saved ones |
| `test/myiit-paste.test.js` | Parsing MyIIT copies: term name, courses, grade normalising, spaced copies, ignoring ordinary text |
| `test/transcript.test.js` | Terms in date order, grouped by grading system, the running CGPA, CSV rows, quote escaping and defused formulas |
| `test/trend-chart.test.js` | The History chart: better grades drawn higher on both scale directions, ungraded terms left out, escaped term names |
| `test/target-gpa.test.js` | The average needed next term: rounding toward the stricter side, unreachable and already-met targets, bad inputs, which scales carry honors cut-offs |
| `test/cumulative-state.test.js` | The cumulative calculation machine: every allowed transition, stale and out-of-place answers ignored, when a CGPA can be saved |
| `test/term-form-state.test.js` | The New Term form mode: every allowed transition, pastes that keep the mode, matching the edited record |
| `test/list-state.test.js` | Loading a saved list: every allowed transition, reloads keeping the rows, stale answers ignored |
| `test/account-status.test.js` | The account lifecycle machine: setup makes an account active, once |
| `test/account-setup.test.js` | Setup route with a stubbed database: the status guard on the update, already-set-up and racing setups refused, password sign-in only for active accounts |
| `test/session-state.test.js` | The auth session machine: every allowed and rejected transition, converting old sessions, the unchanged `/api/auth/status` shape |
| `test/password.test.js` | scrypt hashing, salts, verification, rejecting non-scrypt values |
| `test/rate-limit.test.js` | Failure counting, windows, clearing, memory fallback |
| `test/api.test.js` | 401 on private routes, `no-store`, security headers, cross-origin block, bad JSON / missing / too-large bodies, OAuth `state` and short session, robots/sitemap, redirects, 404s, static assets |

## Manual checks

Run these with `npm run dev` before each commit that changes the UI:

1. **Sign-in:** Google, GitHub, and username/password all reach the dashboard; a wrong password shows one generic error; an empty submit focuses the empty field.
2. **Desktop layout (1440×900):** every tab fits the window with no page scrollbar; add 15+ courses and the course list scrolls inside its panel.
3. **New Term:** the GPA updates while typing; **Save record** adds a History card. Pasting a MyIIT copy fills the term name and courses and highlights the units.
4. **Cumulative:** ticking terms updates the totals; extra subjects are included; the name-and-save row shows only on **Saved terms**; a named CGPA saves, appears under **Saved CGPA** and can be deleted. On **Target**, an honors goal or a typed CGPA plus next term's units shows the average needed, and says when a goal is out of reach.
5. **History:** the grading scale fills the height on the left; **Edit**, **Copy** and **Delete** work; Delete asks first and Escape cancels. The chart shows term GPA dots and the CGPA line with better grades higher, and follows the scale picked on the left. **Download CSV** saves one row per course; **Save as PDF** opens the print dialog on the transcript only, and Ctrl+P elsewhere still prints the page.
6. **Navigation:** switching sections changes the URL; browser back/forward moves between sections.
7. **Settings:** your username and email show; a wrong current password, a mismatched confirmation and a short password are rejected; a valid change shows a success toast, the new password signs in, and another browser's session is signed out.
8. **Phone (375 px):** the bottom tab bar reaches every section, nothing hides behind it, no horizontal scroll.
9. **Themes:** light and dark both look right, including scrollbars and dropdowns.
10. **Keyboard:** Tab from the top shows "Skip to content" on every page; every control has a visible focus ring, and a focused field is never hidden under the sticky header or the phone tab bar.
11. **SEO files:** `/robots.txt`, `/sitemap.xml` and `/llms.txt` load, use your `APP_URL` and list `/accessibility`.

## Accessibility checks

The goal is WCAG 2.2 AA. With the dev server running, check every public page (`/`, `/login`, `/accessibility`, `/404`, `/setup`):

```bash
npx lighthouse http://localhost:3000/login --only-categories=accessibility --chrome-flags="--headless=new"
npx @axe-core/cli http://localhost:3000/login --tags wcag2a,wcag2aa,wcag21a,wcag21aa,wcag22aa,best-practice
```

Public pages need Lighthouse Accessibility 100 and zero axe violations; the dashboard needs 95 or more (pass the session cookie with `--extra-headers`). Before each release, go through the main flow with the keyboard alone, then with NVDA, and update the date on the [accessibility statement](../public/accessibility.html).

Last run on 17 November 2026: Lighthouse 100 on `/login`, `/accessibility`, `/404`, `/setup` and `/dashboard` (mobile and desktop), and 0 axe violations on the public pages.

## Code notes

Background that used to live in long code comments.

- **Grading scales** (`public/grading-scales.js`): the systems are plain data shared by the dashboard (browser global) and the server (CommonJS), so both compute the same GPA. A shipped scale's grade → points mapping must never change, because saved terms are recomputed from it; fix a scale by shipping a new id. When a term switches scales, a numeric grade carries over only between scales of the same kind ("1.50" on MSU-IIT is not 1.5% or a 4.0-scale 1.5), and marks such as `P` or `INC` carry over only if the new scale has them.
- **Scale lookup** (`lib/scales.js`): every route resolves scale ids here, so user-defined scales (a future `grading_scales` table with ids like `custom:12`) can plug in in one place.
- **MyIIT paste** (`public/myiit-paste.js`): parses a block like `SY: 2023-2024 SEM: 1 (BSIT:…)` followed by `CODE<TAB>Title<TAB>Grade` lines. Shared by the dashboard and the tests.
- **State machines**: listed with their transition tables in [`state-machines.md`](state-machines.md).
- **Rate limiting** (`lib/rate-limit.js`): failure counts live in MySQL (`auth_attempts`) so every serverless instance shares them. If the database is unreachable it falls back to an in-memory map, so a database hiccup never disables the guard.
- **Sessions** (`server.js`): the session store reuses the app's MySQL pool so a serverless instance doesn't open a second set of connections; the tests run without a database and keep sessions in memory.
- **Theme** (`public/darkmode.js`): runs in `<head>` to apply the saved or system theme before the first paint. With no saved choice the page follows the system theme live; picking the system's own theme clears the saved choice.
- **Schema upgrades** (`scripts/setup-db.js`): `CREATE TABLE IF NOT EXISTS` leaves old tables alone, so later columns are added with `ALTER TABLE`. The column and its unique index are added separately because TiDB can't do both in one statement.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `refactor:`, `chore:`, `style:`, `perf:`, `test:`, `ci:`) with an imperative subject of 72 characters or less, a blank line, then one bullet per change. Subjects carry no version (e.g. `feat: add CSV export`). The version changes only in a release commit, `chore: release vX.Y.Z`, which bumps `package.json`, `package-lock.json` and the README version badge (breaking → major, `feat` → minor, anything else → patch) and gets an annotated `vX.Y.Z` tag. Run `npm run lint`, `npm run format:check` and `npm test` before each commit. Never commit `.env` or downloaded `client_secret_*.json` files.
