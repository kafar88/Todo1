# My Todo

A full-featured, responsive todo app with a **shared SQLite database** on a Node.js server. Works on PC and phone; both devices see the same list.

## Features

- **Task fields:** task text, due date, subtasks (with individual checkboxes and progress), category, account, URL, photo upload, notes, and completed flag
- **Quick add** (task + due date + category + account) and a **Details** dialog for all fields
- **Search & filters:** free-text search across tasks/notes/accounts/subtasks, category filter, account filter, All / Active / Done status, sorting by newest / due date / account / A–Z
- **Account Query view:** pick **From** and **To** dates plus an account (or all accounts), choose due date or creation date as the date basis, optionally include undated tasks; see summary stats, a per-account breakdown table, matching task cards, and **Export CSV**
- Shared SQLite database (`data/todos.sqlite` + `data/uploads/` for photos) via REST API; the browser auto-refreshes every 15 seconds so PC and phone stay in sync
- Installable PWA layout for phone home screen, responsive light/dark UI

## Run locally

```bash
npm install
npm start
# open http://localhost:3000
```

The SQLite database is created automatically at `data/todos.sqlite` (photos in `data/uploads/`). Override the folder with the `DATA_DIR` env var; `PORT` sets the HTTP port. Older SQLite databases are migrated automatically on startup.

## API

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/todos` | List all todos with subtasks |
| POST | `/api/todos` | Create todo; accepts `text`, `dueDate`, `subtasks`, `category`, `account`, `url`, `photo`, `notes` |
| PATCH | `/api/todos/:id` | Update any field (including `done` and `subtasks`) |
| DELETE | `/api/todos/:id` | Delete todo, its subtasks and unused photo |
| GET | `/api/query/accounts?from=YYYY-MM-DD&to=YYYY-MM-DD&account=...&dateField=dueDate\|createdAt&includeUndated=0\|1` | Query tasks in a date range; returns `totals`, `byAccount` breakdown and `todos` |
| GET | `/api/meta` | Distinct categories and accounts |
| GET | `/api/health` | Health check |
| GET | `/uploads/:filename` | Serve uploaded photos |

`photo` accepts an image data URL (`data:image/png|jpeg|webp|gif;base64,...`, max 4 MB) on POST/PATCH, or an existing filename. SQLite is provided by `sql.js` (SQLite compiled to WASM), which writes a real SQLite database file to disk with atomic saves and needs no native build tools.

## Auto-deploy

GitHub Actions (`.github/workflows/deploy.yml`) runs on every push to `main`: installs dependencies, smoke-tests the server, API and account query, then POSTs to your host's deploy hook.

Because SQLite needs a persistent server (GitHub Pages only hosts static files), connect a Node host once:

1. Create a web service on a Node host that supports a **persistent disk** (Render, Railway, Fly.io, or your own VPS).
   - Start command: `npm start`
   - Mount a persistent volume at `/app/data` and set `DATA_DIR=/app/data` so the SQLite file and uploaded photos survive deploys/restarts.
2. Copy the host's **Deploy Hook URL** and save it as a GitHub repository secret named `DEPLOY_HOOK_URL` (Settings → Secrets and variables → Actions).
3. From then on, `git push origin main` verifies and deploys automatically.
