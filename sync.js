"use strict";

// Bidirectional sync between the hosted HTTPS master and the local PC SQLite replica.
// Run `node sync.js --once` for one cycle, or `node sync.js --daemon` to keep syncing.
// Conflict rule: last write wins by updatedAt (ties go to the HTTPS master);
// deletions are tracked with tombstones so they propagate reliably.

const MASTER = process.env.SYNC_MASTER || "https://my-todo-app-36972.app.workbuddy.host/?sharecode=TVJQFZQLQO";
const LOCAL = process.env.SYNC_LOCAL || "http://127.0.0.1:3000";
const INTERVAL = Number(process.env.SYNC_INTERVAL_MS) || 20000;
const TIMEOUT = 15000;

function urlFor(base, path) {
  const i = base.indexOf("?");
  if (i < 0) return base + path;
  return base.slice(0, i).replace(/\/$/, "") + path + (path.includes("?") ? "&" : "?") + base.slice(i + 1);
}

async function request(base, path, method, body) {
  const res = await fetch(urlFor(base, path), {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const text = await res.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch (_) { /* non-JSON error */ }
  if (!res.ok) {
    const err = new Error((base.includes("workbuddy.host") ? "master" : "local") +
      " " + method + " " + path + " -> HTTP " + res.status + " " + text.slice(0, 200));
    err.status = res.status;
    err.revision = data.revision;
    throw err;
  }
  return data;
}

function getState(base) {
  return request(base, "/api/sync", "GET");
}

function versionOf(t) {
  return Number(t.updatedAt) || Number(t.createdAt) || 0;
}

function canonical(state) {
  return JSON.stringify({
    todos: state.todos.slice().sort((a, b) => a.id.localeCompare(b.id)),
    accounts: state.accounts.slice().sort((a, b) => a.name.localeCompare(b.name)),
    categories: state.categories.slice().sort((a, b) => a.name.localeCompare(b.name)),
    tombstones: state.tombstones.slice().sort((a, b) => a.id.localeCompare(b.id)),
  });
}

function mergeStates(master, local) {
  // Tombstones: max deletion timestamp per id
  const tombs = new Map();
  for (const tb of [...(master.tombstones || []), ...(local.tombstones || [])]) {
    const id = String(tb.id);
    const at = Number(tb.deleted_at) || 0;
    const prev = tombs.get(id);
    if (!prev || at > prev.deleted_at) tombs.set(id, { id, kind: tb.kind, deleted_at: at });
  }

  // Todos: union by id, last write wins on updatedAt, master wins ties
  const byId = new Map();
  for (const t of master.todos || []) byId.set(t.id, { t, from: "master" });
  for (const t of local.todos || []) {
    const prev = byId.get(t.id);
    if (!prev || versionOf(t) > versionOf(prev.t)) byId.set(t.id, { t, from: "local" });
  }
  const todos = [];
  for (const [id, { t }] of byId) {
    const tomb = tombs.get(id);
    if (tomb && tomb.deleted_at >= versionOf(t)) continue; // deletion wins
    todos.push(t);
  }

  // Named labels are referenced by name in todos; merge by case-insensitive name (master preferred)
  function mergeNamed(mList, lList, kind) {
    const map = new Map();
    const consider = (x) => {
      if (!x) return;
      const id = String(x.id);
      const tomb = tombs.get(id);
      if (tomb && tomb.kind === kind) return; // deletion wins
      const k = x.name.toLowerCase();
      if (!map.has(k)) map.set(k, { id, name: x.name });
    };
    for (const x of mList || []) consider(x);
    for (const x of lList || []) consider(x);
    return Array.from(map.values());
  }

  const tombstones = Array.from(tombs.values())
    .sort((a, b) => b.deleted_at - a.deleted_at)
    .slice(0, 2000);

  return {
    todos: todos.sort((a, b) => a.id.localeCompare(b.id)),
    accounts: mergeNamed(master.accounts, local.accounts, "account").sort((a, b) => a.name.localeCompare(b.name)),
    categories: mergeNamed(master.categories, local.categories, "category").sort((a, b) => a.name.localeCompare(b.name)),
    tombstones,
  };
}

async function syncOnce() {
  const [master, local] = await Promise.all([getState(MASTER), getState(LOCAL)]);
  const merged = mergeStates(master, local);
  const mergedJson = canonical(merged);
  const changed = [];

  if (mergedJson !== canonical(master)) {
    await request(MASTER, "/api/sync/apply", "POST", { expectedRevision: master.revision, ...merged });
    changed.push("master");
  }
  if (mergedJson !== canonical(local)) {
    await request(LOCAL, "/api/sync/apply", "POST", { expectedRevision: local.revision, ...merged });
    changed.push("local");
  }
  return {
    changed,
    active: merged.todos.filter((t) => !t.archived).length,
    archived: merged.todos.filter((t) => t.archived).length,
    tombstones: merged.tombstones.length,
  };
}

const daemon = process.argv.includes("--daemon");
const stamp = () => new Date().toISOString();

async function tick() {
  try {
    const r = await syncOnce();
    console.log(stamp(), r.changed.length ? "synced -> " + r.changed.join(" + ") : "already in sync",
      `(active ${r.active}, archived ${r.archived}, tombstones ${r.tombstones})`);
  } catch (err) {
    if (err.status === 409) {
      console.log(stamp(), "concurrent edit detected, will retry next cycle");
    } else {
      console.error(stamp(), "sync error:", err.message);
    }
  }
}

(async () => {
  await tick();
  if (!daemon) return;
  console.log(stamp(), "sync daemon running every", INTERVAL / 1000, "s");
  setInterval(tick, INTERVAL);
})();
