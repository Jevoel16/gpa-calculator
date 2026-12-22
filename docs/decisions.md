# Decisions

Short notes on choices that aren't obvious from the code. Each entry: the problem, what I considered, what I picked and what it costs.

## Sessions stored in MySQL

- **Problem:** Vercel runs the app as serverless functions, so each request can land on a different instance with its own memory.
- **Options:** JWTs in a cookie, express-session with the memory store, express-session with a MySQL store.
- **Choice:** express-session with `express-mysql-session`, reusing the app's pool. Tests use the memory store since they have no database.
- **Trade-off:** every request reads a session row. In return, sessions can be revoked on the server, which a password change needs to sign out other devices. JWTs can't do that without a blocklist.

## `express-mysql-session` forced onto the app's `mysql2`

- **Problem:** `express-mysql-session` pins an older `mysql2` that `npm audit` flags.
- **Options:** wait for an upstream release, switch session stores, add an npm `overrides` entry.
- **Choice:** `overrides` makes it use the same `mysql2` as the app.
- **Trade-off:** the store runs on a `mysql2` version it wasn't released with. The session tests and the live site cover it, and the override can go once upstream catches up.

## Plain HTML, CSS and JS, no framework

- **Problem:** the UI is a sign-in page, a setup page and one dashboard.
- **Options:** React or Vue with a bundler, plain files in `public/`.
- **Choice:** plain files served by Express, with no build step.
- **Trade-off:** the dashboard renders by hand. There's nothing to build or upgrade, and Vercel serves `public/` straight from its CDN.

## Dashboard split into ES modules, styles into one file per page

- **Problem:** `dashboard.js` (1,200 lines) and `style.css` (2,600 lines) held every view, so a change to one view meant reading all of them.
- **Options:** a bundler, several classic scripts sharing globals, native ES modules.
- **Choice:** native ES modules. `dashboard.js` imports one module per view from `app/` and wires them together; each module imports only what it uses. Styles split into `css/base.css` for every page plus one file per page or dashboard view.
- **Trade-off:** the dashboard now loads 7 stylesheets instead of 1, and its own code as 10 modules instead of 1 script. They're small, served over HTTP/2 and revalidated rather than downloaded again. Still no build step.

## Password hashing with Node's `scrypt`

- **Problem:** username and password accounts need a slow password hash.
- **Options:** `bcrypt` (native addon), `argon2` (native addon), `crypto.scrypt` (built in).
- **Choice:** `crypto.scrypt` with a random salt, stored as `scrypt$<N>$<r>$<p>$<salt>$<hash>` so the scheme and cost can change later.
- **Cost:** N=2^14, r=8, p=5. OWASP lists several settings; this one needs 16 MB per hash, while N=2^17 needs 128 MB, too much for a serverless function handling several sign-ins at once.
- **Trade-off:** scrypt is less familiar to reviewers than bcrypt, but it needs no dependency and no native build on Vercel.

## Forgotten passwords reset through OAuth

- **Problem:** someone who forgot their password had no way to set a new one.
- **Options:** emailed reset links, or skipping the current password right after a Google or GitHub sign-in.
- **Choice:** the OAuth sign-in. Every account starts with one, so it already proves who owns the email.
- **Trade-off:** anyone holding a session during those 10 minutes can change the password. In return there's no mail provider and no reset tokens to store.

## Consent before storing grades

- **Problem:** grades are education records, which the Philippine Data Privacy Act treats as sensitive, so storing them needs specific consent that can be taken back.
- **Options:** a box on the sign-up page, a separate consent log table, or a question at the first save with two columns on `users`.
- **Choice:** the question at the first save. It covers new and existing accounts with the same code, and the server refuses to save without it. Withdrawing deletes the saved grades, since consent was the only reason to keep them.
- **Trade-off:** only the current consent is kept, not a history of past ones.

## Rate limits counted in MySQL

- **Problem:** failed sign-ins and OAuth starts need a limit that holds across serverless instances.
- **Options:** an in-memory counter, Redis, a MySQL table.
- **Choice:** a MySQL table created on first use, falling back to memory if the database is unreachable.
- **Trade-off:** one extra query per attempt. It avoids adding Redis just for a counter.

## CSRF guard by checking `Origin`

- **Problem:** state-changing API calls need CSRF protection.
- **Options:** a token library such as `csurf`, a hand-made token, checking `Origin` (or `Referer`) on top of `sameSite` cookies.
- **Choice:** `middleware/same-origin.js` refuses POST, PUT and DELETE requests from another origin, or with neither header.
- **Trade-off:** it relies on browsers sending `Origin`, which all current ones do on `fetch`. No tokens to thread through every form.

## State machines as plain reducers

- **Problem:** five flows (listed in [state-machines.md](state-machines.md)) had state spread over several flags.
- **Options:** XState, plain `(state, event) => next` functions.
- **Choice:** plain reducer functions with frozen status constants, each with its own tests.
- **Trade-off:** no visualiser or devtools, but no dependency either, and each machine is under 100 lines.

## TiDB for the deployed database

- **Problem:** Vercel can't reach the MySQL server on my PC.
- **Options:** PlanetScale, Railway MySQL, TiDB Cloud Starter.
- **Choice:** TiDB Cloud Starter. It speaks MySQL, has a free tier with no card and a Singapore region.
- **Trade-off:** it requires TLS, so the app has a `DB_SSL` switch, and local and deployed data live apart (see [DEPLOY.md](../DEPLOY.md)).

## Transcript PDF through the print dialog

- **Problem:** users want their transcript as a PDF.
- **Options:** build the PDF on the server with `pdfkit`, build it in the browser with a library, print a transcript layout and let the browser save it.
- **Choice:** a print stylesheet. **Save as PDF** fills a hidden transcript, marks the page as printing and opens the print dialog.
- **Trade-off:** the user picks "Save as PDF" in the dialog themselves, and the page margins depend on the browser. In return there's no dependency, no new endpoint and nothing in the CSP to change.
