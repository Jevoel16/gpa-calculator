# Performance

Budgets: Lighthouse 90 or higher in every category on mobile, LCP under 2.5s, CLS under 0.1, and at most 170 KB of gzipped JavaScript on first load.

## Latest results

Measured on 22 December 2026 with Lighthouse 13.9.1 (its default mobile profile) against a local server.

| Page | Performance | Accessibility | Best practices | SEO | LCP | CLS |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| `/` | 100 | 100 | 96 | 100 | 1.9s | 0 |
| `/login` | 100 | 100 | 96 | 100 | 0.9s | 0 |
| `/accessibility` | 100 | 100 | 96 | 100 | 0.9s | 0 |
| `/privacy` | 100 | 100 | 96 | 100 | 0.9s | 0 |

Best practices is 96 because `/_vercel/insights/script.js` only exists on Vercel and logs a 404 locally. The dashboard needs a sign-in, so it isn't in the table; its own JavaScript is 32 KB gzipped.

## What keeps it fast

- One self-hosted variable font, preloaded.
- No framework or bundler; the dashboard loads as small ES modules.
- The theme picker, lists and images have their space reserved, so nothing moves while the page loads.
- Saved lists come in pages of up to 100 rows, read from an index in the order they are shown.

CSS and JS files have no hash in their names, so browsers check for a new version on each visit instead of caching them for a year.

## Measuring again

With the server running:

```bash
npx lighthouse http://localhost:3000/login --chrome-flags="--headless=new"
```

Update the table when a change could affect loading.
