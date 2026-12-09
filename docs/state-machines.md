# State machines

Each machine has one `status` field, one transition function and tests for every allowed transition plus rejected ones. Nothing else changes the status.

## Cumulative GPA calculation

Owner: [`public/cumulative-state.js`](../public/cumulative-state.js), used by `public/dashboard.js` through `dispatchCumulative()`. Tests: `test/cumulative-state.test.js`.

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

Owner: [`public/term-form-state.js`](../public/term-form-state.js), used by `public/dashboard.js` through `dispatchTermForm()`. Tests: `test/term-form-state.test.js`.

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
