# My Todo

A simple, responsive todo app that works on desktop and phone. Tasks are saved in your browser's `localStorage` (no account or backend needed), and the app can be installed to your home screen as a PWA for offline use.

## Run locally

Open `index.html` directly in a browser, or serve the folder:

```bash
python -m http.server 8000
# then visit http://localhost:8000
```

## Features

- Add, edit, complete and delete tasks
- Filter by All / Active / Done, with live counts and progress bar
- Clear completed tasks
- Automatic local persistence
- Mobile-friendly layout, installable PWA with offline support

## Auto-deploy

`.github/workflows/deploy.yml` publishes the site to **GitHub Pages** on every push to `main`:

```bash
git add .
git commit -m "Add a new feature"
git push origin main
```

Within ~1 minute the live site updates automatically at `https://kafar88.github.io/Todo1/`.

To change the repository name or Pages URL, update the `start_url`/`scope` in `manifest.json` if needed (relative `./` paths already work for any repo name).
