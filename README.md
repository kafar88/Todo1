# My Todo

A responsive todo app with **due dates** and a **shared SQLite database** on a Node.js server. Works on PC and phone; both devices see the same list.

## Features

- Add, edit, complete and delete tasks
- Optional due date on every task, with Today / Tomorrow / Overdue indicators and editable due dates
- All / Active / Done filters, live counts, progress bar, clear completed
- Shared SQLite database (`data/todos.sqlite`) via a small REST API; the browser auto-refreshes so PC and phone stay in sync
- Installable PWA layout for phone home screen

## Run locally

```bash
npm install
npm start
# open http://localhost:3000
```

The SQLite database is created automatically at `data/todos.sqlite` (override the folder with the `DATA_DIR` env var; `PORT` sets the HTTP port).

## API

| Method | Path | Body | Description |
| --- | --- | --- | --- |
| GET | `/api/todos` | – | List all todos |
| POST | `/api/todos` | `{ "text": "...", "dueDate": "YYYY-MM-DD" }` | Create todo (`dueDate` optional) |
| PATCH | `/api/todos/:id` | `{ "text", "done", "dueDate" }` | Update any fields |
| DELETE | `/api/todos/:id` | – | Delete todo |
| GET | `/api/health` | – | Health check |

SQLite is provided by `sql.js` (SQLite compiled to WASM), which writes a real SQLite database file to disk with atomic saves and needs no native build tools.

## Auto-deploy

GitHub Actions (`.github/workflows/deploy.yml`) runs on every push to `main`: installs dependencies, smoke-tests the server and API, then POSTs to your host's deploy hook.

Because SQLite needs a persistent server (GitHub Pages only hosts static files), connect a Node host once:

1. Create a web service on a Node host that supports a **persistent disk** (Render, Railway, Fly.io, or your own VPS).
   - Start command: `npm start`
   - Mount a persistent volume at `/app/data` and set `DATA_DIR=/app/data` so the SQLite file survives deploys/restarts.
2. Copy the host's **Deploy Hook URL** and save it as a GitHub repository secret named `DEPLOY_HOOK_URL` (Settings → Secrets and variables → Actions).
3. From then on, `git push origin main` verifies and deploys automatically.
