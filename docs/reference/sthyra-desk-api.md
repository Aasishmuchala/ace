# The desk's API, for your own apps

A read-only way for an app of the studio's own (a phone app, a script, a dashboard) to read everything on the desk:
projects, clients, people, tasks, milestones, deliverables, files' details, the overview and the activity record. It
cannot change anything.

The routes below are written from `lib/api/endpoints.ts`, the same description the desk's `GET /api/v1` answer and its
page at Settings → Mobile app and other programs → "Everything the app can ask for" (`/settings/api`) are made from.
`tests/unit/api.test.ts` fails when this file and that description disagree. Change the description first.

## The address

The desk's own address followed by `/api/v1`, for example `https://sthyra-desk.vercel.app/api/v1`. Settings shows the
exact one, in a box with a Copy button.

## The key

An admin makes a key in Settings (Mobile app and other programs → Make a key). It looks like `desk_` followed by 40
letters, digits, `-` and `_`. It is shown once, in full, when made; after that Settings shows only its first 10
characters. The desk keeps only a fingerprint of it (SHA-256), so nobody can read it back, not even from the database.

Send it with every request, in a header:

```
Authorization: Bearer desk_…
```

Nothing else is accepted: not a key in the address (`?key=…`), not a signed-in browser's cookie. A key works on
`/api/v1` only, never on the desk's own pages or other routes.

A key stops working when it is switched off in Settings (for good: make a new one to start again), and when the admin
who made it is switched off or is no longer an admin (a key reads what an admin reads, so it lasts only as long as its
maker does).

```js
const res = await fetch('https://sthyra-desk.vercel.app/api/v1/projects', {
  headers: { Authorization: 'Bearer desk_your_key_here' },
})
if (res.ok) {
  const { items } = await res.json()
}
```

## Connecting by QR code

When a key is made, Settings also shows a QR code beside it. It holds the address and the key together, so an app can
be connected by scanning instead of typing. The app scans it with its own scanner (a camera permission and any QR
reading library), reads the text, and stores the two values.

The text inside the code is one small JSON object:

```json
{ "app": "sthyra-desk", "v": 1, "address": "https://sthyra-desk.vercel.app/api/v1", "key": "desk_…" }
```

- `app` is always `sthyra-desk`: refuse any QR code without it.
- `v` is the layout's version, `1` today: refuse a number the app does not know.
- `address` is where to send requests; `key` goes in the `Authorization: Bearer` header.

```js
function connect(scannedText) {
  const c = JSON.parse(scannedText)
  if (c.app !== 'sthyra-desk' || c.v !== 1) throw new Error('Not a desk connect code')
  secureStore.set('desk.address', c.address) // Keychain / Keystore
  secureStore.set('desk.key', c.key)
}
```

The code is as secret as the key. It is drawn in the admin's browser, never stored and never sent anywhere, and it is
shown only at the moment the key is made: after leaving the page it is gone, like the key. To connect another phone,
make another key. It is deliberately not a web address, so a phone's ordinary camera shows it as text and opens
nothing.

## Answers

- Always JSON, never stored by a cache along the way (`Cache-Control: no-store`). GET only.
- Names are snake_case, as in the desk's database. Ids are the desk's own.
- Dates are `YYYY-MM-DD`; times are ISO (`2026-12-07T06:30:00.000Z`, UTC); `today` is the date in India.
- Money is whole rupees. Flags (`active`, `shared`, `asked`, `client_hidden`, `done`) are `true`/`false`.
- A field with no value is `null`.
- Short lists answer `{ "items": [...] }`. Long ones (tasks, files) answer a page:
  `{ "items": [...], "total": 120, "limit": 200, "offset": 0 }`; ask again with `offset` moved on by `limit` while
  `offset + limit < total`. The activity record answers `{ "items", "total", "limit", "next_before" }`; pass
  `next_before` as `before` for the next page (it is `null` on the last).
- A project, the overview, a file link and `/api/v1` itself answer the object.
- New fields may be added to answers later; an app should ignore ones it does not know.

### Never in any answer

Passwords or their hashes, sign-in sessions, set-password links, sign-in counts, app keys or their fingerprints, the
outgoing emails (they hold sign-in links), where and how files are stored, each person's own notices, settings other
than the designs, the addresses people signed in from, and comments a client has not sent yet. Every answer is built
from a fixed list of fields, so a column added to the desk later is not sent until it is added to that list.

## Every route

### `GET /api/v1`

Checks the key and lists every address here.

```json
{
  "desk": "Sthyra Studios",
  "version": 1,
  "time": "2026-12-07T06:30:00.000Z",
  "today": "2026-12-07",
  "endpoints": [
    {
      "route": "/api/v1/projects",
      "says": "Every project with its small counts.",
      "filters": []
    }
  ]
}
```

### `GET /api/v1/projects`

Every project with its client, stage, dates, manager and small counts.

```json
{
  "items": [
    {
      "id": "p1",
      "code": "STH-26-015",
      "name": "The Banyan Residences",
      "client_id": "c1",
      "client_name": "Banyan Developers",
      "type": "Residential",
      "stage": "production",
      "launch_on": "2027-01-20",
      "start_on": "2026-11-02",
      "delivery_on": "2026-12-30",
      "delivered_on": null,
      "manager_id": "u2",
      "manager_name": "Meera Nair",
      "created_at": "2026-10-28T09:12:00.000Z",
      "tasks_done": 6,
      "tasks_total": 14,
      "deliverables_approved": 1,
      "deliverables_total": 3,
      "next_milestone": {
        "id": "m1",
        "name": "Still renders",
        "due_on": "2026-12-18",
        "words": "In 11 days"
      },
      "late": false,
      "late_days": 0,
      "forecast": "On time",
      "waiting": "Studio: 8 tasks open"
    }
  ]
}
```

### `GET /api/v1/projects/<code>`

One project in full: client and contacts, contract, terms, invoices, requirements, deliverables, team, milestones, tasks, files and client comments.

```json
{
  "id": "p1",
  "code": "STH-26-015",
  "name": "The Banyan Residences",
  "client_id": "c1",
  "client_name": "Banyan Developers",
  "type": "Residential",
  "stage": "production",
  "launch_on": "2027-01-20",
  "start_on": "2026-11-02",
  "delivery_on": "2026-12-30",
  "delivered_on": null,
  "manager_id": "u2",
  "manager_name": "Meera Nair",
  "created_at": "2026-10-28T09:12:00.000Z",
  "tasks_done": 6,
  "tasks_total": 14,
  "deliverables_approved": 1,
  "deliverables_total": 3,
  "next_milestone": {
    "id": "m1",
    "name": "Still renders",
    "due_on": "2026-12-18",
    "words": "In 11 days"
  },
  "late": false,
  "late_days": 0,
  "forecast": "On time",
  "waiting": "Studio: 8 tasks open",
  "site_address": "Whitefield, Bengaluru",
  "rera": null,
  "onboarding_started_on": "2026-10-28",
  "onboarding_done_on": "2026-11-01",
  "plan_confirmed_on": "2026-11-02",
  "onboarded_by": "u2",
  "onboarded_by_name": "Meera Nair",
  "client": {
    "id": "c1",
    "name": "Banyan Developers",
    "legal_name": "Banyan Developers Pvt Ltd",
    "gstin": "29ABCDE1234F1Z5",
    "pan": "ABCDE1234F",
    "billing_address": "Bengaluru",
    "how_found": "Referral",
    "created_at": "2026-10-28T09:00:00.000Z",
    "contacts": [
      {
        "id": "k1",
        "name": "Priya Menon",
        "role": "Marketing head",
        "phone": "+91 98450 00000",
        "email": "priya@banyan.example",
        "access": "approver",
        "user_id": "u9",
        "invited_on": "2026-11-01"
      }
    ]
  },
  "contract": {
    "number": "SS/26/015",
    "value": 720000,
    "status": "signed",
    "signed_on": "2026-11-01"
  },
  "terms": {
    "rounds": 2,
    "reply_days": 3
  },
  "invoices": [
    {
      "id": "i1",
      "milestone": "Advance",
      "amount": 360000,
      "raised_on": "2026-11-01",
      "paid_on": "2026-11-05"
    }
  ],
  "documents": [],
  "requirements": [],
  "deliverables": [
    {
      "id": "d1",
      "project_id": "p1",
      "project_code": "STH-26-015",
      "kind": "Still renders",
      "spec": "12 views at 4K",
      "first_draft_on": "2026-12-18",
      "final_on": "2026-12-28",
      "rounds": 2,
      "round": 1,
      "status": "with_client",
      "shared_on": "2026-12-04",
      "reply_due_on": "2026-12-09",
      "client_replied_on": null,
      "approved_on": null,
      "approved_by": null,
      "link": null,
      "sort": 0
    }
  ],
  "team": [],
  "milestones": [
    {
      "id": "m1",
      "project_id": "p1",
      "project_code": "STH-26-015",
      "project_name": "The Banyan Residences",
      "name": "Still renders",
      "due_on": "2026-12-18",
      "done_on": null,
      "deliverable_id": "d1",
      "deliverable_kind": "Still renders",
      "client_hidden": false,
      "sort": 2,
      "done": false,
      "state": "ahead",
      "words": "In 11 days",
      "tasks_done": 2,
      "tasks_total": 5
    }
  ],
  "tasks": [
    {
      "id": "t1",
      "project_id": "p1",
      "project_code": "STH-26-015",
      "deliverable_id": "d1",
      "milestone_id": "m1",
      "title": "Render the 12 views",
      "assignee_id": "u5",
      "assignee_name": "Kabir Sethi",
      "start_on": "2026-12-01",
      "due_on": "2026-12-12",
      "days": 8,
      "waits_for": null,
      "status": "doing",
      "note": "Eight of twelve done",
      "asked": false,
      "nudged_at": null,
      "done_on": null,
      "comment_id": null,
      "sort": 3,
      "created_by": "u2",
      "created_at": "2026-11-20T10:00:00.000Z",
      "notes": []
    }
  ],
  "files": [
    {
      "id": "f1",
      "project_code": "STH-26-015",
      "deliverable_id": "d1",
      "name": "view-01.png",
      "label": "View 01 · Arrival court",
      "version": 2,
      "size": 18400000,
      "kind": "image",
      "width": 3840,
      "height": 2160,
      "duration": null,
      "shared": true,
      "uploaded_by": "u5",
      "uploaded_by_name": "Kabir Sethi",
      "uploaded_at": "2026-12-04T08:30:00.000Z"
    }
  ],
  "comments": []
}
```

### `GET /api/v1/clients`

Every client with its contacts and the codes of its projects.

```json
{
  "items": [
    {
      "id": "c1",
      "name": "Banyan Developers",
      "legal_name": "Banyan Developers Pvt Ltd",
      "gstin": "29ABCDE1234F1Z5",
      "pan": "ABCDE1234F",
      "billing_address": "Bengaluru",
      "how_found": "Referral",
      "created_at": "2026-10-28T09:00:00.000Z",
      "contacts": [
        {
          "id": "k1",
          "name": "Priya Menon",
          "role": "Marketing head",
          "phone": "+91 98450 00000",
          "email": "priya@banyan.example",
          "access": "approver",
          "user_id": "u9",
          "invited_on": "2026-11-01"
        }
      ],
      "project_codes": [
        "STH-26-015"
      ]
    }
  ]
}
```

### `GET /api/v1/people`

Everyone with a login: name, email, role, work, whether on, whether they have signed in.

```json
{
  "items": [
    {
      "id": "u5",
      "name": "Kabir Sethi",
      "email": "kabir@studio.example",
      "role": "employee",
      "job": "Lighting",
      "active": true,
      "has_signed_in": true
    }
  ]
}
```

### `GET /api/v1/tasks`

Tasks, with who each is given to, a page at a time.

| Filter | What it does |
|---|---|
| `project` | Only this project, by its code (STH-26-015). |
| `assignee` | Only this person's tasks, by their id. |
| `status` | Only todo, doing, waiting or done. |
| `milestone` | Only this milestone's tasks, by its id. |
| `limit` | How many to answer, up to 500 (usually 200). |
| `offset` | How many to skip first, for the next page. |

```json
{
  "items": [
    {
      "id": "t1",
      "project_id": "p1",
      "project_code": "STH-26-015",
      "deliverable_id": "d1",
      "milestone_id": "m1",
      "title": "Render the 12 views",
      "assignee_id": "u5",
      "assignee_name": "Kabir Sethi",
      "start_on": "2026-12-01",
      "due_on": "2026-12-12",
      "days": 8,
      "waits_for": null,
      "status": "doing",
      "note": "Eight of twelve done",
      "asked": false,
      "nudged_at": null,
      "done_on": null,
      "comment_id": null,
      "sort": 3,
      "created_by": "u2",
      "created_at": "2026-11-20T10:00:00.000Z"
    }
  ],
  "total": 1,
  "limit": 200,
  "offset": 0
}
```

### `GET /api/v1/milestones`

Every milestone by deadline, with where it stands and its tasks counted.

| Filter | What it does |
|---|---|
| `project` | Only this project, by its code (STH-26-015). |

```json
{
  "items": [
    {
      "id": "m1",
      "project_id": "p1",
      "project_code": "STH-26-015",
      "project_name": "The Banyan Residences",
      "name": "Still renders",
      "due_on": "2026-12-18",
      "done_on": null,
      "deliverable_id": "d1",
      "deliverable_kind": "Still renders",
      "client_hidden": false,
      "sort": 2,
      "done": false,
      "state": "ahead",
      "words": "In 11 days",
      "tasks_done": 2,
      "tasks_total": 5
    }
  ]
}
```

### `GET /api/v1/deliverables`

Every deliverable and where it stands with the client.

| Filter | What it does |
|---|---|
| `project` | Only this project, by its code (STH-26-015). |

```json
{
  "items": [
    {
      "id": "d1",
      "project_id": "p1",
      "project_code": "STH-26-015",
      "kind": "Still renders",
      "spec": "12 views at 4K",
      "first_draft_on": "2026-12-18",
      "final_on": "2026-12-28",
      "rounds": 2,
      "round": 1,
      "status": "with_client",
      "shared_on": "2026-12-04",
      "reply_due_on": "2026-12-09",
      "client_replied_on": null,
      "approved_on": null,
      "approved_by": null,
      "link": null,
      "sort": 0
    }
  ]
}
```

### `GET /api/v1/files`

Finished files' details (never the files themselves), newest first, a page at a time.

| Filter | What it does |
|---|---|
| `project` | Only this project, by its code (STH-26-015). |
| `deliverable` | Only this deliverable's files, by its id. |
| `limit` | How many to answer, up to 500 (usually 200). |
| `offset` | How many to skip first, for the next page. |

```json
{
  "items": [
    {
      "id": "f1",
      "project_code": "STH-26-015",
      "deliverable_id": "d1",
      "name": "view-01.png",
      "label": "View 01 · Arrival court",
      "version": 2,
      "size": 18400000,
      "kind": "image",
      "width": 3840,
      "height": 2160,
      "duration": null,
      "shared": true,
      "uploaded_by": "u5",
      "uploaded_by_name": "Kabir Sethi",
      "uploaded_at": "2026-12-04T08:30:00.000Z"
    }
  ],
  "total": 1,
  "limit": 200,
  "offset": 0
}
```

### `GET /api/v1/files/<id>/link`

A download address for one file that works for 6 hours (hosted desk only).

```json
{
  "url": "https://…/files/…?X-Amz-Expires=21600&…",
  "expires_in": 21600
}
```

### `GET /api/v1/overview`

The Overview's counts and project rows, and the Deadlines list (late, this week, next week, later).

```json
{
  "today": "2026-12-07",
  "counts": {
    "projects": 4,
    "on_time": 3,
    "late": 1,
    "waiting_on_client": 2,
    "changes_open": 3,
    "invoices_to_chase": 1
  },
  "projects": [
    {
      "id": "p1",
      "code": "STH-26-015",
      "name": "The Banyan Residences",
      "client_name": "Banyan Developers",
      "stage": "production",
      "tasks_done": 6,
      "tasks_total": 14,
      "percent_done": 43,
      "deliverables_approved": 1,
      "deliverables_total": 3,
      "delivery": "30 Dec 2026",
      "forecast": "On time",
      "late": false,
      "late_days": 0,
      "on_time": true,
      "waiting": "Studio: 8 tasks open",
      "waiting_on_client": false
    }
  ],
  "deadlines": {
    "late": [],
    "week": [
      {
        "id": "m1",
        "project_code": "STH-26-015",
        "project_name": "The Banyan Residences",
        "name": "Still renders",
        "due_on": "2026-12-11",
        "words": "In 4 days",
        "tasks_done": 2,
        "tasks_total": 5
      }
    ],
    "next": [],
    "later": []
  }
}
```

### `GET /api/v1/activity`

Who did what, newest first.

| Filter | What it does |
|---|---|
| `limit` | How many to answer, up to 200 (usually 50). |
| `before` | Only things done before this time (ISO); use next_before from the last answer for the next page. |

```json
{
  "items": [
    {
      "id": "a1",
      "at": "2026-12-07T06:00:00.000Z",
      "user_id": "u1",
      "user_name": "Ishaan Rao",
      "role": "admin",
      "what": "Approved a deliverable",
      "detail": "Still renders",
      "project_id": "p1",
      "project_code": "STH-26-015"
    }
  ],
  "total": 1,
  "limit": 50,
  "next_before": null
}
```

### `GET /api/v1/everything`

All of the lists above in one answer (projects in full), to copy the lot.

```json
{
  "generated_at": "2026-12-07T06:30:00.000Z",
  "today": "2026-12-07",
  "projects": [
    "…"
  ],
  "clients": [
    "…"
  ],
  "people": [
    "…"
  ],
  "tasks": [
    "…"
  ],
  "milestones": [
    "…"
  ],
  "deliverables": [
    "…"
  ],
  "files": [
    "…"
  ]
}
```

## Errors

Every error is JSON with one plain sentence: `{ "error": "…" }`.

| Code | Body | When |
|---|---|---|
| 400 | `{ "error": "That filter is not right: <which>." }` | A filter has a value the desk does not know (a status, a time). |
| 401 | `{ "error": "This key is not valid." }` | No key, a wrong or malformed one, or one that is switched off. |
| 404 | `{ "error": "Not found." }` | No such address, project or file (always after the key is checked). |
| 405 | `{ "error": "Only GET is accepted here." }` | Anything but GET: the desk cannot be changed from here. |
| 429 | `{ "error": "Too many requests. Try again in a few minutes." }` | Over 600 requests from one key in 10 minutes, or too many wrong keys from one place. Retry-After says how many seconds to wait. |
| 500 | `{ "error": "Something went wrong on the desk." }` | A fault inside the desk. Try again later. |
| 501 | `{ "error": "File links are available on the hosted desk only." }` | A file link asked of a desk that keeps files on its own disk. |

A refused key always gets the same answer (401, `WWW-Authenticate: Bearer`) whatever was wrong with it, and an unknown
address answers 404 only after the key has been checked.

## Limits

- Each key may make 600 requests in any 10 minutes. Over that the answer is 429 with `Retry-After` (seconds).
- One place (one network address) may present 30 refused keys in any 10 minutes; after that every request from it is
  answered 429 until the 10 minutes have passed, so keys cannot be guessed at speed.
- `/api/v1/everything` reads the whole desk at once: ask for it when the app starts or is refreshed by hand, not every
  few seconds.
- A file link works for 6 hours. Files themselves are not in any answer; ask for a link when one is needed. Where the
  desk keeps files on its own disk (not the hosted desk) there are no links: 501.

## Keeping the key safe in a phone app

- Store the key in the phone's secure storage (Keychain on iPhone, Keystore or EncryptedSharedPreferences on Android),
  typed in, or scanned once from the connect QR code in Settings. Never put it in the app's code, its settings files or a public repository:
  anything shipped inside an app can be read out of it.
- One key per phone or per app, named so you can tell them apart ("Ishaan's iPhone"). If a phone is lost or an app
  retired, switch that key off in Settings; the others keep working.
- Put a key only in an app used by you or your managers. A key reads everything, money included: never give an app
  holding one to employees or clients.
- Only ever send it to the desk's own address over https.
