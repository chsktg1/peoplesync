# PeopleSync

An HR employee data synchronization service. It ingests employee record
snapshots, validates them, computes a change data capture (CDC) diff against
the previous snapshot, applies the diff to a file-backed store, and keeps a
sync history with per-run counts.

Built for the ADP Application Developers posting (JD 282391) themes: RESTful
APIs with JSON payloads, object-oriented service design, relational-style
data modelling (employees keyed by id, a sync-runs history table), and
automated unit/integration testing in the JUnit/Jest spirit — here using
Node's built-in `node:test` runner.

## Stack

- Plain JavaScript (ES modules) on Node.js v24
- Node.js standard library only — no npm dependencies
  (`node:http`, `node:fs`, `node:crypto`, `node:test`)
- File-backed JSON store (see honest limits below)

## Employee record shape

```json
{
  "employeeId": "E2",
  "name": "Alex Example",
  "email": "alex.example@example.com",
  "department": "Engineering",
  "jobTitle": "Software Engineer",
  "managerId": "E1",
  "status": "active",
  "salaryBand": "B3"
}
```

`status` is one of `active`, `terminated`, `on_leave`. `managerId` may be
`null` for a top-level employee; otherwise it must reference an `employeeId`
present in the same snapshot. `salaryBand` is a band code only — no actual
salary figures.

## How a sync works

1. **Validate** (`src/validate.js`) — required fields, email format, allowed
   status, no duplicate `employeeId`s, manager must exist. Invalid records
   go to a rejects list with every reason that applied; they are never
   stored.
2. **Diff** (`src/diff.js`) — CDC against the current store state, one
   category per employee: `hires`, `terminations`, `transfers` (department
   change), `titleChanges`, `managerChanges`, `otherChanges`. A transfer is
   a department change, never a hire + termination pair. An employee who
   disappears from a snapshot while not already terminated is recorded as a
   termination.
3. **Apply** (`src/sync.js`) — hires and changed records are upserted;
   terminations keep the record with `status: "terminated"`.
4. **Record** — every run appends a history entry with input / valid /
   reject counts and per-category change counts.

**Idempotency:** re-running the same snapshot produces an empty diff,
changes no employee records, and appends only a single no-op run record
(all counts zero, `noop: true`).

## REST API

| Method | Path            | Description                                   |
| ------ | --------------- | --------------------------------------------- |
| POST   | `/sync`         | Body: JSON array, or `{ "employees": [...] }`. Returns the run record, the diff, and rejects. |
| GET    | `/employees`    | All employees currently in the store.         |
| GET    | `/employees/:id`| One employee, or 404.                         |
| GET    | `/sync/runs`    | Sync history with per-run counts.             |
| GET    | `/health`       | `{ "status": "ok" }`                          |

## Run it

```bash
npm start          # PORT env (default 3000), data file ./data/peoplesync.json
                   # override the data file with PEOPLESYNC_DATA=/path/file.json
npm test           # node --test
```

Example:

```bash
curl -X POST localhost:3000/sync -H 'content-type: application/json' \
  -d '[{"employeeId":"E1","name":"Mina Manager","email":"mina@example.com","department":"Engineering","jobTitle":"Engineering Manager","managerId":null,"status":"active","salaryBand":"B5"}]'
curl localhost:3000/employees
curl localhost:3000/sync/runs
```

## Layout

- `src/validate.js` — snapshot validation and rejects with reasons
- `src/diff.js` — CDC diff and change counts
- `src/store.js` — file-backed JSON store (temp-file + rename writes)
- `src/sync.js` — `SyncService`: validate → diff → apply → record run
- `src/server.js` — `node:http` REST API
- `test/peoplesync.test.js` — validation, diff, idempotency, termination,
  transfer, history-count, persistence, and end-to-end HTTP tests

## Honest limits

- **Synthetic data only.** All fixtures and examples use invented employees
  at `example.com`-style addresses. No real personal data, and no real ADP
  system is contacted.
- **The store is not Oracle SQL (or SQLite).** It is an in-memory map
  persisted to a single JSON file, shaped like two tables (`employees`,
  `sync_runs`). There is no query language, no transactions, no concurrent
  writer safety beyond temp-file + rename, and no indexing.
- **Plain JavaScript, not TypeScript.** This project is TypeScript-stack
  adjacent (Node, JSON REST APIs, Jest-style testing) but ships as plain JS
  with no build step and no type checking. The target JD also lists Java /
  Spring — this project does not use them.
- **No auth.** The API has no authentication or authorization; anyone who
  can reach the port can sync or read employee records. Not suitable for
  real HR data as-is.
- **Validation is intentionally basic.** Email checking is a simple regex,
  not RFC-complete deliverability checking. Manager existence is checked
  within the submitted snapshot only, not against the existing store, and
  manager cycles (A manages B, B manages A) are not detected.
- **One change category per employee per run.** If an employee changes
  department and title in the same snapshot, only the highest-priority
  category (transfer) is reported, though the full new record is stored.
- **No pagination or filtering** on `GET /employees` or `GET /sync/runs`,
  and sync history grows unboundedly in the JSON file.
