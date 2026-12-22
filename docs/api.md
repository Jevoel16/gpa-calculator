# API reference

Every `/api/gpa/*` endpoint requires a signed-in session. After a first OAuth sign-in the session is *pending* (redirected to `/setup`) until a username and password are chosen.

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/auth/google` | Start Google sign-in |
| `GET` | `/api/auth/google/callback` | Google OAuth callback |
| `GET` | `/api/auth/github` | Start GitHub sign-in |
| `GET` | `/api/auth/github/callback` | GitHub OAuth callback |
| `POST` | `/api/auth/login` | Sign in `{ identifier, password }` (username or email) |
| `GET` | `/api/auth/setup` | Name and email of the account waiting for setup |
| `POST` | `/api/auth/setup` | Finish setup `{ username, password }`; `409` if the username is taken or the account is already set up |
| `POST` | `/api/auth/password` | Change password `{ currentPassword, newPassword }`; signs out other sessions. `currentPassword` can be left out once, within 10 minutes of a Google or GitHub sign-in |
| `POST` | `/api/auth/grades-consent` | Agree to storing grades `{ version }`; `409` if the wording has changed since |
| `DELETE` | `/api/auth/grades-consent` | Withdraw it, which deletes every saved term and CGPA |
| `DELETE` | `/api/auth/account` | Delete the account and all its records `{ currentPassword }`, which can be left out within 10 minutes of a Google or GitHub sign-in |
| `GET` | `/api/auth/config` | Sign-in policy (`allowedDomains`, `allowExternal`) |
| `GET` | `/api/auth/status` | `{ signedIn, pendingSetup }`, always `200` (used by public pages) |
| `GET` | `/api/auth/me` | Current user (`id`, `name`, `email`, `username`, `defaultScale`, `canResetPassword`, `gradesConsent` `{ status, agreedAt }`) |
| `PUT` | `/api/auth/preferences` | Set the default grading system `{ defaultScale }` |
| `POST` | `/api/auth/logout` | Sign out |
| `GET` | `/api/gpa/history` | One page of saved terms, newest first (each with its `scaleId`); see [Lists](#lists) |
| `POST` | `/api/gpa/save` | Save a term `{ termName, courses[], scaleId? }`; without `scaleId` the account default is used |
| `PUT` | `/api/gpa/:id` | Update a term; without `scaleId` it keeps its own scale |
| `DELETE` | `/api/gpa/:id` | Delete a term |
| `POST` | `/api/gpa/calculate-cumulative` | Compute CGPA `{ scaleId?, termIds[], additionalSubjects[] }`; `400` if the terms use different grading systems or an additional subject is invalid |
| `GET` | `/api/gpa/cgpa` | One page of saved CGPA records, newest first; see [Lists](#lists) |
| `POST` | `/api/gpa/save-cgpa` | Save a CGPA record (recomputed on the server) |
| `DELETE` | `/api/gpa/cgpa/:id` | Delete a CGPA record |
| `GET` | `/api/health` | Health check, including the database (result cached for 30 seconds) |
| `GET` | `/robots.txt`, `/sitemap.xml` | Built from `APP_URL` |

Saving a term or a CGPA answers `403` until the user has agreed to storing grades.

Every `/api/*` response is sent with `Cache-Control: no-store`. Pages use clean URLs: `/login`, `/setup`, `/dashboard`. Old `.html` links get a `301` to the clean URL. Unknown `/api/*` routes return `404` JSON; other unknown URLs show `public/404.html`.

## Lists

`/api/gpa/history` and `/api/gpa/cgpa` take `?limit=` (1–100, default 50) and `?offset=`. Ask for the next page with `offset=nextOffset` until it is `null`.

```http
GET /api/gpa/history?limit=2&offset=0
```

```json
{
  "items": [
    { "id": 12, "termName": "2nd Sem 2025–2026", "scaleId": "msu-iit", "gpa": 1.5, "courses": [], "createdAt": "2026-05-30T08:00:00.000Z" },
    { "id": 9, "termName": "1st Sem 2025–2026", "scaleId": "msu-iit", "gpa": 1.75, "courses": [], "createdAt": "2025-12-15T08:00:00.000Z" }
  ],
  "nextOffset": 2
}
```

## Example: change password

The new password must be 8–128 characters. You stay signed in on this device; other devices are signed out.

```http
POST /api/auth/password
Content-Type: application/json

{ "currentPassword": "old-password", "newPassword": "new-password" }
```
