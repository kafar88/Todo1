# Just-Do-It

A full-featured, colorful, responsive todo app backed by a **shared SQLite database** on Node.js. Works on PC and phone; both devices see the same list.

## Features

- **Task fields:** task, subtasks, category, account, URL, notes, due date, done, archived
- **Quick add** with an **Add subtask** input directly below **Add task** (queue multiple subtasks), plus a **More fields** dialog where **Notes** sits directly below **Subtasks**
- **Voice input (中文 / English):** microphone buttons for task, subtask and notes fields; switch language in the header (uses the browser's Web Speech API — Chrome/Edge/Safari on HTTPS or localhost)
- **Upcoming by Category:** upcoming tasks grouped by colored category on the Tasks screen
- **Account Query:** filter by account between two dates (due date or created date, optionally include undated), summary stats, per-account table, matching cards and CSV export
- **Weekly / Monthly Summary:** Weekly Summary and Monthly Summary buttons with Previous / **Next Week** / **Next Month** navigation, stats, category and account breakdowns
- **Manage Accounts & Categories:** add, rename (updates all tasks) and delete; **deleting an account also permanently deletes all of its tasks**, while deleting a category only clears the tag
- **Archive or delete completed tasks:** archive from completed cards or "Archive done"; archived tasks can be restored or deleted permanently in the **Archived** tab
- Search, category/account filters, sorting, live counts, progress bar, PWA home-screen install, light/dark theme

## Run locally

```bash
npm install
npm start
# open http://localhost:3000
```

Database: `data/todos.sqlite` (override folder with `DATA_DIR`, port with `PORT`). Legacy databases are migrated automatically, including removal of the old `photo` column.

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/todos` / `/api/todos?archived=1` | List active or archived todos with subtasks |
| POST | `/api/todos` | Create todo (`text`, `dueDate`, `subtasks`, `category`, `account`, `url`, `notes`) |
| PATCH | `/api/todos/:id` | Update any field, including `done` and `archived` |
| DELETE | `/api/todos/:id` | Delete todo and its subtasks |
| GET | `/api/query/accounts?from=&to=&account=&dateField=&includeUndated=` | Account date-range query with totals and breakdown |
| GET | `/api/summary?from=&to=` | Period summary with totals, by-category and by-account breakdown |
| GET | `/api/meta` | Accounts, categories (with counts) and archived count |
| GET / POST | `/api/accounts`, `/api/categories` | List / create named labels |
| PATCH / DELETE | `/api/accounts/:id`, `/api/categories/:id` | Rename (updates todos) / delete (account delete cascades to its todos) |
| GET | `/api/health` | Health check |

SQLite is provided by `sql.js` (SQLite compiled to WASM), writing a real SQLite database file with atomic saves and no native build tools.

## Automatic bidirectional sync (hosted HTTPS ↔ local PC)

`sync.js` keeps the hosted HTTPS instance (master) and this PC's local SQLite replica identical:

- `npm run sync` — one sync cycle
- `npm run sync:daemon` — sync every 20 seconds (interrupt with Ctrl+C)
- On Windows, `start-sync.cmd` plus the Startup entry **Just-Do-It Sync** starts the local server (if not already running) and the sync daemon automatically on login.

Sync protocol: `GET /api/sync` returns all todos, accounts, categories, tombstones and a `revision`; `POST /api/sync/apply` applies a merged snapshot when `expectedRevision` matches (otherwise returns 409 and retries next cycle). Conflicts use **last write wins** by `updatedAt` (ties go to the HTTPS master); deletions are propagated via tombstones so they never resurrect.

**If the PC is shut down:** the phone/HTTPS app keeps working normally and accumulates changes on the master. When the PC powers on and you log in, the Startup entry launches the sync daemon, which immediately reads the master and catches up both sides automatically — no manual action needed.

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/sync` | Full snapshot (revision, todos, accounts, categories, tombstones) |
| POST | `/api/sync/apply` | Apply merged snapshot with `expectedRevision` check |

## Auto-deploy

GitHub Actions (`.github/workflows/deploy.yml`) verifies the server, API, summary and account management on every push to `main`, then POSTs to your host's deploy hook.

Because SQLite needs a persistent server (GitHub Pages only hosts static files), connect a Node host with a persistent disk once:

1. Create a web service on a Node host (Render, Railway, Fly.io, or your own VPS).
   - Start command: `npm start`
   - Mount a persistent volume at `/app/data` and set `DATA_DIR=/app/data` so the SQLite file survives deploys/restarts.
2. Save the host's **Deploy Hook URL** as the GitHub repository secret `DEPLOY_HOOK_URL`.
3. From then on, `git push origin main` verifies and deploys automatically.
