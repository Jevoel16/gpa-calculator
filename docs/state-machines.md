# State machines

Each machine has one `status` field, one transition function and tests for every allowed transition plus rejected ones. Nothing else changes the status.

## Cumulative GPA calculation

Owner: [`public/cumulative-state.js`](../public/cumulative-state.js), used by `public/app/cumulative.js` through `dispatchCumulative()`. Tests: `test/cumulative-state.test.js`.

The Cumulative view asks the server for a CGPA every time the selection changes. The machine keeps track of which answer is current, so a slow older answer never overwrites a newer one and a save always uses the selection on screen.

| State | Data | Screen |
| --- | --- | --- |
| `idle` | none | `0`, `0.00`, `0.00`; no save row |
| `calculating` | `requestId`, `inputs`, `previous` (last result or `null`) | the previous numbers, dimmed (`aria-busy`), or `—` if there are none |
| `ready` | `inputs`, `result` | the result; save row when `result.gpaUnits > 0` |
| `failed` | `message` | `—` in all three numbers and an error toast |

| From | Event | To |
| --- | --- | --- |
| any | `cleared` (nothing selected) | `idle` |
| any | `started` | `calculating` (keeps the last result on screen) |
| `calculating` | `succeeded` with the current `requestId` | `ready` |
| `calculating` | `failed` with the current `requestId` | `failed` |
| any | `succeeded` / `failed` for an older or missing request | unchanged |
| any | unknown event | unchanged |

What must stay true:

- `saveCgpa()` waits while the status is `calculating` and saves only from `ready` (`canSave()`), using that state's `inputs`. The server recomputes the CGPA from them.
- The save row follows the result on screen, so it doesn't flicker while a new result is calculated.

## New Term form mode

Owner: [`public/term-form-state.js`](../public/term-form-state.js), used by `public/app/term.js` through `dispatchTermForm()`. Tests: `test/term-form-state.test.js`.

The mode decides what **Save** does: create a new term or update the one being edited. The form fields themselves stay in the DOM.

| State | Data | Screen | Save |
| --- | --- | --- | --- |
| `new` | none | "Save record" | `POST /api/gpa/save` |
| `copy` | `sourceName` | "Save record", note that saving creates a new record | `POST /api/gpa/save` |
| `editing` | `recordId`, `termName` | "Update record", editing banner | `PUT /api/gpa/:recordId` |

| From | Event | To |
| --- | --- | --- |
| any | `cleared` (Clear, after a save, or the edited term was deleted) | `new` |
| any | `copyLoaded` (Copy on a History card) | `copy` |
| any | `editLoaded` (Edit on a History card) | `editing` |
| `copy` | `pasted` (a MyIIT paste replaced the courses) | `new` |
| `new`, `editing` | `pasted` | unchanged |
| any | unknown event | unchanged |

What must stay true:

- `saveTerm()` reads the mode once, at the click. If another term is opened while the request runs, the form keeps that term instead of being cleared.
- Deleting the term being edited clears the form (`isEditing()`).

## Saved lists

Owner: [`public/list-state.js`](../public/list-state.js), used by `public/app/lists.js` through `loadList()` and `dispatchList()`. Tests: `test/list-state.test.js`.

One machine per list: `terms` (drawn in History and in the Cumulative term picker) and `cgpa` (the Saved CGPA tab). `listRows()` draws the skeleton or the error and hands the rows to the list's own renderer.

| State | Data | Screen |
| --- | --- | --- |
| `loading` | `requestId`, `previous` (rows on screen or `null`) | the rows from before, or the skeleton (`aria-busy`) if there are none |
| `loaded` | `items` | the rows, or the list's empty state |
| `failed` | `message` | the error with **Try again** |

| From | Event | To |
| --- | --- | --- |
| any | `started` | `loading` (keeps the rows on screen) |
| `loading` | `loaded` with the current `requestId` | `loaded` |
| `loading` | `failed` with the current `requestId` | `failed` |
| any | `loaded` / `failed` for an older or missing request | unchanged |
| any | unknown event | unchanged |

What must stay true:

- Lists start in `loading`, because the page opens with the skeleton already in the HTML.
- `loadList()` never throws. A failed reload after a save shows in the list, so the save's own success message still stands.
- Changing the Cumulative grading system while terms are loading or failed keeps the skeleton or the error instead of claiming there are no saved terms.

## Account lifecycle

Owner: [`lib/account-status.js`](../lib/account-status.js), stored in `users.status` (`ENUM('pending_setup', 'active')`), used by `services/users.js`. Tests: `test/account-status.test.js`, `test/account-setup.test.js`.

An account made by a first Google or GitHub sign-in has no username or password yet. It can't sign in with a password or open the dashboard until setup is finished.

| State | Means |
| --- | --- |
| `pending_setup` | Created by OAuth; the next OAuth sign-in leads to `/setup` |
| `active` | Has a username and password; OAuth and password sign-in open the dashboard |

| From | Event | To |
| --- | --- | --- |
| `pending_setup` | `setupCompleted` (`POST /api/auth/setup`) | `active` |
| `active` | `setupCompleted` | rejected, `409` |
| `active` | account deleted (`DELETE /api/auth/account`) | the row is gone, with its records and sessions |

What must stay true:

- New rows start as `pending_setup` (the column default).
- The setup update runs `WHERE id = ? AND status = ?`, so two tabs finishing setup at once can't both change the account; the loser gets `409`.
- An `active` account always has a username and password hash. `npm run db:setup` backfills the column from those two when it adds it.

## Consent to storing grades

Owner: [`lib/grades-consent.js`](../lib/grades-consent.js), stored in `users.grades_consent_version` and `users.grades_consent_at`, used by `services/users.js`, `routes/gpa.js` and `public/app/consent.js`. Tests: `test/grades-consent.test.js`, `test/database.test.js`.

| State | Data | Means |
| --- | --- | --- |
| `needed` | none | Never agreed, withdrew, or agreed to an older wording. Saving a term or CGPA answers `403` |
| `given` | version, date | Agreed to the current wording; grades can be saved |

| From | Event | To |
| --- | --- | --- |
| any | `agreed` with the current version (`POST /api/auth/grades-consent`) | `given` (agreeing again keeps the first date) |
| any | `agreed` with another version | rejected, `409` |
| any | `withdrawn` (`DELETE /api/auth/grades-consent`) | `needed`, and every saved term and CGPA is deleted |

What must stay true:

- The status is worked out from the stored version, so changing `CONSENT_VERSION` asks everyone again.
- `CONSENT_VERSION` matches `data-version` on the dialog in `dashboard.html`. Change both whenever its wording changes.
- The server checks consent on every save; the dialog is only how people give it.
- Accounts with grades from before this was asked see a notice. Their grades stay readable until they agree, delete them or delete the account.

## Auth session

Owner: [`lib/session-state.js`](../lib/session-state.js), stored as `session.auth`, used by `routes/auth.js`, `middleware/auth.js` and `server.js`. Tests: `test/session-state.test.js`, plus the route tests in `test/sessions.test.js` and `test/auth-limits.test.js`.

Every session-starting route asks `transition()` for the next state, then `startSession()` regenerates the session id and stores it. `requireAuth` lets only `signed_in` through and sets `req.userId` for the GPA routes.

| State | Data | Means |
| --- | --- | --- |
| `anonymous` | none (`session.auth` missing) | Not signed in; may hold an OAuth `state` nonce during a sign-in |
| `pending_setup` | `userId` | Signed in with OAuth to an account still in `pending_setup`; only `/setup` works. Expires after 30 idle minutes |
| `signed_in` | `userId`, `oauthAt` (only after a Google or GitHub sign-in) | Full access. Expires after 7 idle days |

| From | Event | To |
| --- | --- | --- |
| any | `signedIn` (password sign-in, or OAuth to an `active` account) | `signed_in` |
| any | `setupStarted` (OAuth to a `pending_setup` account) | `pending_setup` |
| `pending_setup` | `setupCompleted` | `signed_in` as the same user |
| `signed_in` | `passwordChanged` | `signed_in` (new session id, no `oauthAt`; the account's other sessions are deleted) |
| other | `setupCompleted` / `passwordChanged` | rejected, `401` |
| any | logout | session destroyed (`anonymous`) |

What must stay true:

- `canResetPassword()` lets a password change skip the current password for 10 minutes after `oauthAt`. The change drops `oauthAt`, so it works once per sign-in.
- Only `startSession()` writes `session.auth`, always on a fresh session id.
- `GET /api/auth/status` still answers `{ signedIn, pendingSetup }`, derived from the status.
- Sessions saved before `session.auth` held `userId` or `pendingUserId`. `upgradeLegacySession()` in `server.js` converts each on its next request, and the password-change cleanup still matches those fields for sessions that haven't been back. Both can go once no session from before the change can still be alive (7 idle days after it is deployed).
