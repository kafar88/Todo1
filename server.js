"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const initSqlJs = require("sql.js");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DB_PATH = path.join(DATA_DIR, "todos.sqlite");
const MAX_JSON_BYTES = 1 * 1024 * 1024;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

let db;

function getRevision() {
  const rows = all("SELECT value FROM sync_meta WHERE key = 'revision'");
  return rows.length ? Number(rows[0].value) : 0;
}

function addTombstone(id, kind) {
  run("INSERT OR REPLACE INTO sync_tombstones (id, kind, deleted_at) VALUES (?, ?, ?)", [id, kind, Date.now()]);
}

function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  run("INSERT INTO sync_meta (key, value) VALUES ('revision', 1) " +
      "ON CONFLICT(key) DO UPDATE SET value = value + 1");
  const tmp = DB_PATH + ".tmp";
  fs.writeFileSync(tmp, Buffer.from(db.export()));
  fs.renameSync(tmp, DB_PATH);
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function run(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    stmt.step();
  } finally {
    stmt.free();
  }
}

function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function validateDate(value, field = "dueDate") {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw badRequest(field + " must be YYYY-MM-DD");
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw badRequest(field + " is not a valid calendar date");
  }
  return value;
}

function validateText(value, field = "text", max = 300) {
  if (typeof value !== "string") throw badRequest(field + " is required");
  const text = value.trim();
  if (!text || text.length > max) throw badRequest(field + " must be 1 to " + max + " characters");
  return text;
}

function validateOptional(value, field, max) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") throw badRequest(field + " must be a string");
  const text = value.trim();
  if (text.length > max) throw badRequest(field + " must be at most " + max + " characters");
  return text;
}

function validateUrl(value) {
  const url = validateOptional(value, "url", 500);
  if (!url) return "";
  let parsed;
  try { parsed = new URL(url); } catch (err) { throw badRequest("url must be a valid http(s) URL"); }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw badRequest("url must start with http:// or https://");
  }
  return url;
}

function validateSubtasks(value) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) throw badRequest("subtasks must be an array");
  if (value.length > 100) throw badRequest("subtasks must have at most 100 items");
  return value.map((s, i) => {
    if (!s || typeof s !== "object" || Array.isArray(s)) throw badRequest("subtask " + i + " must be an object");
    const text = validateText(s.text, "subtask text", 200);
    return {
      id: typeof s.id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(s.id) ? s.id : crypto.randomUUID(),
      text,
      done: Boolean(s.done),
    };
  });
}

function registerNames(category, account) {
  if (category) run("INSERT OR IGNORE INTO categories (id, name, created_at) VALUES (?, ?, ?)", [crypto.randomUUID(), category, Date.now()]);
  if (account) run("INSERT OR IGNORE INTO accounts (id, name, created_at) VALUES (?, ?, ?)", [crypto.randomUUID(), account, Date.now()]);
}

function subtasksFor(ids) {
  if (!ids.length) return new Map();
  const placeholders = ids.map(() => "?").join(",");
  const rows = all(
    "SELECT id, todo_id, text, done FROM subtasks WHERE todo_id IN (" + placeholders + ") ORDER BY position ASC, rowid ASC",
    ids
  );
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.todo_id)) map.set(r.todo_id, []);
    map.get(r.todo_id).push({ id: r.id, text: r.text, done: Boolean(r.done) });
  }
  return map;
}

function mapRows(rows) {
  const subs = subtasksFor(rows.map((r) => r.id));
  return rows.map((row) => ({
    id: row.id,
    text: row.text,
    done: Boolean(row.done),
    archived: Boolean(row.archived),
    dueDate: row.due_date || null,
    subtasks: subs.get(row.id) || [],
    category: row.category || "",
    account: row.account || "",
    url: row.url || "",
    notes: row.notes || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  }));
}

function getTodo(id) {
  const rows = all("SELECT * FROM todos WHERE id = ?", [id]);
  return rows.length ? mapRows(rows)[0] : null;
}

function replaceSubtasks(todoId, subtasks) {
  run("DELETE FROM subtasks WHERE todo_id = ?", [todoId]);
  subtasks.forEach((s, idx) => {
    run("INSERT INTO subtasks (id, todo_id, text, done, position) VALUES (?, ?, ?, ?, ?)",
      [s.id, todoId, s.text, s.done ? 1 : 0, idx]);
  });
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(payload);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_JSON_BYTES) {
        reject(badRequest("Payload too large", 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid object");
        resolve(parsed);
      } catch (err) {
        reject(badRequest("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel;
  try { rel = decodeURIComponent(pathname); } catch (err) { res.writeHead(400); return res.end("Bad request"); }
  if (rel === "/" || rel === "") rel = "/index.html";
  const filePath = path.resolve(PUBLIC_DIR, "." + rel);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Not found");
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": ext === ".png" || ext === ".svg" ? "public, max-age=3600" : "no-cache",
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

function todayIso() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function stats(todos) {
  const today = todayIso();
  let done = 0, overdue = 0, subtasksTotal = 0, subtasksDone = 0;
  for (const t of todos) {
    if (t.done) done += 1;
    else if (t.dueDate && t.dueDate < today) overdue += 1;
    for (const s of t.subtasks) {
      subtasksTotal += 1;
      if (s.done) subtasksDone += 1;
    }
  }
  return { tasks: todos.length, done, active: todos.length - done, overdue, subtasksTotal, subtasksDone };
}

function groupBy(todos, field, fallback) {
  const groups = new Map();
  for (const t of todos) {
    const key = t[field] || fallback;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, list]) => Object.assign({ [field === "account" ? "account" : "category"]: name }, stats(list)));
}

function buildSummary(url) {
  const from = validateDate(url.searchParams.get("from"), "from");
  const to = validateDate(url.searchParams.get("to"), "to");
  if (!from || !to) throw badRequest("Both from and to dates are required");
  if (from > to) throw badRequest("from date must be on or before to date");
  const order = "ORDER BY (due_date IS NULL), due_date ASC, created_at DESC";
  const rows = all("SELECT * FROM todos WHERE archived = 0 AND due_date BETWEEN ? AND ? " + order, [from, to]);
  const todos = mapRows(rows);
  const allActive = mapRows(all("SELECT * FROM todos WHERE archived = 0"));
  return {
    from, to,
    totals: stats(todos),
    byCategory: groupBy(todos, "category", "Uncategorized"),
    byAccount: groupBy(todos, "account", "(Unassigned)"),
    overall: stats(allActive),
    todos,
  };
}

function handleAccountQuery(url) {
  const from = validateDate(url.searchParams.get("from"), "from");
  const to = validateDate(url.searchParams.get("to"), "to");
  if (!from || !to) throw badRequest("Both from and to dates are required");
  if (from > to) throw badRequest("from date must be on or before to date");

  const account = (url.searchParams.get("account") || "").trim();
  const dateField = url.searchParams.get("dateField") === "createdAt" ? "createdAt" : "dueDate";
  const includeUndated = url.searchParams.get("includeUndated") === "1";

  const where = ["archived = 0"];
  const params = [];
  if (dateField === "createdAt") {
    const [y, m, d] = from.split("-").map(Number);
    const [y2, m2, d2] = to.split("-").map(Number);
    where.push("created_at BETWEEN ? AND ?");
    params.push(Date.UTC(y, m - 1, d), Date.UTC(y2, m2 - 1, d2) + 86400000 - 1);
  } else {
    where.push(includeUndated ? "(due_date BETWEEN ? AND ? OR due_date IS NULL)" : "due_date BETWEEN ? AND ?");
    params.push(from, to);
  }
  if (account && account !== "__all__") {
    where.push("LOWER(account) = LOWER(?)");
    params.push(account);
  }

  const todos = mapRows(all(
    "SELECT * FROM todos WHERE " + where.join(" AND ") + " ORDER BY (due_date IS NULL), due_date ASC, created_at DESC",
    params
  ));
  return {
    from, to,
    account: account && account !== "__all__" ? account : "",
    dateField, includeUndated,
    totals: stats(todos),
    byAccount: groupBy(todos, "account", "(Unassigned)"),
    byCategory: groupBy(todos, "category", "Uncategorized"),
    todos,
  };
}

function getMeta() {
  const catRows = all("SELECT id, name FROM categories ORDER BY name COLLATE NOCASE");
  const accRows = all("SELECT id, name FROM accounts ORDER BY name COLLATE NOCASE");
  const active = mapRows(all("SELECT id, category, account FROM todos WHERE archived = 0"));
  const catCounts = new Map(), accCounts = new Map();
  for (const t of active) {
    if (t.category) catCounts.set(t.category.toLowerCase(), (catCounts.get(t.category.toLowerCase()) || 0) + 1);
    if (t.account) accCounts.set(t.account.toLowerCase(), (accCounts.get(t.account.toLowerCase()) || 0) + 1);
  }
  const categoryItems = catRows.map((r) => ({ id: r.id, name: r.name, count: catCounts.get(r.name.toLowerCase()) || 0 }));
  const accountItems = accRows.map((r) => ({ id: r.id, name: r.name, count: accCounts.get(r.name.toLowerCase()) || 0 }));
  return {
    categories: categoryItems.map((c) => c.name),
    accounts: accountItems.map((a) => a.name),
    categoryItems,
    accountItems,
    archivedCount: all("SELECT COUNT(*) AS n FROM todos WHERE archived = 1")[0].n,
    activeCount: active.length,
  };
}

function getNamedItems(table) {
  return all("SELECT id, name FROM " + table + " ORDER BY name COLLATE NOCASE");
}

function handleNamedCollection(req, res, pathname, table, kind) {
  const max = kind === "account" ? 120 : 80;
  const label = kind === "account" ? "Account" : "Category";

  if (pathname === "/api/" + table && req.method === "GET") {
    return sendJson(res, 200, { items: getNamedItems(table) });
  }
  if (pathname === "/api/" + table && req.method === "POST") {
    return (async () => {
      const body = await readJson(req);
      const name = validateText(body.name, "name", max);
      const existing = all("SELECT id FROM " + table + " WHERE LOWER(name) = LOWER(?)", [name]);
      if (existing.length) throw badRequest(label + " already exists");
      const item = { id: crypto.randomUUID(), name };
      run("INSERT INTO " + table + " (id, name, created_at) VALUES (?, ?, ?)", [item.id, item.name, Date.now()]);
      persist();
      return sendJson(res, 201, { item });
    })();
  }
  const match = pathname.match(new RegExp("^/api/" + table + "/([^/]+)$"));
  if (match) {
    const id = decodeURIComponent(match[1]);
    const existing = all("SELECT * FROM " + table + " WHERE id = ?", [id]);
    if (!existing.length) return sendJson(res, 404, { error: label + " not found" });
    const oldName = existing[0].name;

    if (req.method === "PATCH") {
      return (async () => {
        const body = await readJson(req);
        const name = validateText(body.name, "name", max);
        const duplicate = all("SELECT id FROM " + table + " WHERE LOWER(name) = LOWER(?) AND id != ?", [name, id]);
        if (duplicate.length) throw badRequest(label + " already exists");
        db.run("BEGIN TRANSACTION");
        try {
          run("UPDATE " + table + " SET name = ? WHERE id = ?", [name, id]);
          run("UPDATE todos SET " + kind + " = ?, updated_at = ? WHERE LOWER(" + kind + ") = LOWER(?)",
            [name, Date.now(), oldName]);
          db.run("COMMIT");
        } catch (err) { db.run("ROLLBACK"); throw err; }
        persist();
        return sendJson(res, 200, { item: { id, name }, updatedTodos: all("SELECT COUNT(*) AS n FROM todos WHERE LOWER(" + kind + ") = LOWER(?)", [name])[0].n });
      })();
    }
    if (req.method === "DELETE") {
      db.run("BEGIN TRANSACTION");
      let deletedTodos = 0;
      try {
        if (kind === "account") {
          // Deleting an account also deletes all of its tasks (including archived ones).
          const ids = all("SELECT id FROM todos WHERE LOWER(account) = LOWER(?)", [oldName]).map((r) => r.id);
          deletedTodos = ids.length;
          for (const tid of ids) {
            run("DELETE FROM subtasks WHERE todo_id = ?", [tid]);
            addTombstone(tid, "todo");
          }
          run("DELETE FROM todos WHERE LOWER(account) = LOWER(?)", [oldName]);
        } else {
          // Deleting a category clears the tag from its tasks; tasks are kept.
          run("UPDATE todos SET category = '', updated_at = ? WHERE LOWER(category) = LOWER(?)", [Date.now(), oldName]);
        }
        run("DELETE FROM " + table + " WHERE id = ?", [id]);
        addTombstone(id, kind);
        db.run("COMMIT");
      } catch (err) { db.run("ROLLBACK"); throw err; }
      persist();
      return sendJson(res, 200, { ok: true, deletedTodos });
    }
  }
  return sendJson(res, 404, { error: "Not found" });
}

function getSyncState() {
  return {
    revision: getRevision(),
    now: Date.now(),
    todos: mapRows(all("SELECT * FROM todos")),
    accounts: getNamedItems("accounts"),
    categories: getNamedItems("categories"),
    tombstones: all("SELECT id, kind, deleted_at FROM sync_tombstones"),
  };
}

function applySyncSnapshot(body) {
  const expected = Number(body.expectedRevision);
  const current = getRevision();
  if (!Number.isFinite(expected) || expected !== current) {
    return { conflict: true, revision: current };
  }
  const todos = Array.isArray(body.todos) ? body.todos : [];
  const accounts = Array.isArray(body.accounts) ? body.accounts : [];
  const categories = Array.isArray(body.categories) ? body.categories : [];
  const tombstones = Array.isArray(body.tombstones) ? body.tombstones : [];

  db.run("BEGIN TRANSACTION");
  try {
    run("DELETE FROM subtasks");
    run("DELETE FROM todos");
    run("DELETE FROM accounts");
    run("DELETE FROM categories");
    run("DELETE FROM sync_tombstones");
    const now = Date.now();
    for (const a of accounts) {
      run("INSERT INTO accounts (id, name, created_at) VALUES (?, ?, ?)", [String(a.id), String(a.name), Number(a.created_at) || now]);
    }
    for (const c of categories) {
      run("INSERT INTO categories (id, name, created_at) VALUES (?, ?, ?)", [String(c.id), String(c.name), Number(c.created_at) || now]);
    }
    for (const t of todos) {
      const id = String(t.id);
      const created = Number(t.createdAt) || now;
      const updated = Number(t.updatedAt) || created;
      run(
        "INSERT INTO todos (id, text, done, archived, due_date, subtasks, category, account, url, notes, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?)",
        [id, String(t.text), t.done ? 1 : 0, t.archived ? 1 : 0, t.dueDate || null,
         t.category || "", t.account || "", t.url || "", t.notes || "", created, updated]
      );
      (Array.isArray(t.subtasks) ? t.subtasks : []).forEach((s, idx) => {
        run("INSERT INTO subtasks (id, todo_id, text, done, position) VALUES (?, ?, ?, ?, ?)",
          [String(s.id || crypto.randomUUID()), id, String(s.text), s.done ? 1 : 0, idx]);
      });
    }
    for (const tb of tombstones) {
      run("INSERT OR REPLACE INTO sync_tombstones (id, kind, deleted_at) VALUES (?, ?, ?)",
        [String(tb.id), String(tb.kind), Number(tb.deleted_at) || 0]);
    }
    db.run("COMMIT");
  } catch (err) { db.run("ROLLBACK"); throw err; }
  persist();
  return { conflict: false, revision: getRevision() };
}

async function handleApi(req, res, pathname, url) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return res.end();
  }

  if (pathname === "/api/health" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, database: "sqlite", version: 4 });
  }
  if (pathname === "/api/sync" && req.method === "GET") {
    return sendJson(res, 200, getSyncState());
  }
  if (pathname === "/api/sync/apply" && req.method === "POST") {
    return (async () => {
      const body = await readJson(req);
      const result = applySyncSnapshot(body);
      if (result.conflict) return sendJson(res, 409, { error: "Sync revision changed; retry", revision: result.revision });
      return sendJson(res, 200, { ok: true, revision: result.revision });
    })();
  }
  if (pathname === "/api/query/accounts" && req.method === "GET") {
    return sendJson(res, 200, handleAccountQuery(url));
  }
  if (pathname === "/api/summary" && req.method === "GET") {
    return sendJson(res, 200, buildSummary(url));
  }
  if (pathname === "/api/meta" && req.method === "GET") {
    return sendJson(res, 200, getMeta());
  }
  if (pathname === "/api/accounts" || pathname.startsWith("/api/accounts/")) {
    return handleNamedCollection(req, res, pathname, "accounts", "account");
  }
  if (pathname === "/api/categories" || pathname.startsWith("/api/categories/")) {
    return handleNamedCollection(req, res, pathname, "categories", "category");
  }

  if (pathname === "/api/todos" && req.method === "GET") {
    const archived = url.searchParams.get("archived") === "1";
    const rows = all("SELECT * FROM todos WHERE archived = ? ORDER BY created_at DESC", [archived ? 1 : 0]);
    return sendJson(res, 200, { todos: mapRows(rows) });
  }

  if (pathname === "/api/todos" && req.method === "POST") {
    const body = await readJson(req);
    const now = Date.now();
    const todo = {
      id: crypto.randomUUID(),
      text: validateText(body.text),
      done: Boolean(body.done),
      archived: false,
      dueDate: validateDate(body.dueDate),
      subtasks: validateSubtasks(body.subtasks) || [],
      category: validateOptional(body.category, "category", 80),
      account: validateOptional(body.account, "account", 120),
      url: validateUrl(body.url),
      notes: validateOptional(body.notes, "notes", 5000),
      createdAt: now,
      updatedAt: now,
    };
    db.run("BEGIN TRANSACTION");
    try {
      registerNames(todo.category, todo.account);
      run(
        "INSERT INTO todos (id, text, done, archived, due_date, category, account, url, notes, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [todo.id, todo.text, todo.done ? 1 : 0, 0, todo.dueDate, todo.category, todo.account, todo.url,
         todo.notes, todo.createdAt, todo.updatedAt]
      );
      replaceSubtasks(todo.id, todo.subtasks);
      db.run("COMMIT");
    } catch (err) { db.run("ROLLBACK"); throw err; }
    persist();
    return sendJson(res, 201, { todo });
  }

  const match = pathname.match(/^\/api\/todos\/([^/]+)$/);
  if (match) {
    const id = decodeURIComponent(match[1]);
    if (req.method === "PATCH") {
      const body = await readJson(req);
      const existing = getTodo(id);
      if (!existing) return sendJson(res, 404, { error: "Todo not found" });
      const next = Object.assign({}, existing);
      if (body.text !== undefined) next.text = validateText(body.text);
      if (body.dueDate !== undefined) next.dueDate = validateDate(body.dueDate);
      if (body.done !== undefined) {
        if (typeof body.done !== "boolean") throw badRequest("done must be a boolean");
        next.done = body.done;
      }
      if (body.archived !== undefined) {
        if (typeof body.archived !== "boolean") throw badRequest("archived must be a boolean");
        next.archived = body.archived;
      }
      if (body.subtasks !== undefined) {
        const subs = validateSubtasks(body.subtasks);
        if (subs !== null) next.subtasks = subs;
      }
      if (body.category !== undefined) next.category = validateOptional(body.category, "category", 80);
      if (body.account !== undefined) next.account = validateOptional(body.account, "account", 120);
      if (body.url !== undefined) next.url = validateUrl(body.url);
      if (body.notes !== undefined) next.notes = validateOptional(body.notes, "notes", 5000);
      next.updatedAt = Date.now();

      db.run("BEGIN TRANSACTION");
      try {
        registerNames(next.category, next.account);
        run(
          "UPDATE todos SET text = ?, done = ?, archived = ?, due_date = ?, category = ?, account = ?, " +
          "url = ?, notes = ?, updated_at = ? WHERE id = ?",
          [next.text, next.done ? 1 : 0, next.archived ? 1 : 0, next.dueDate, next.category, next.account,
           next.url, next.notes, next.updatedAt, id]
        );
        if (body.subtasks !== undefined) replaceSubtasks(id, next.subtasks);
        db.run("COMMIT");
      } catch (err) { db.run("ROLLBACK"); throw err; }
      persist();
      return sendJson(res, 200, { todo: getTodo(id) });
    }
    if (req.method === "DELETE") {
      const existing = getTodo(id);
      if (!existing) return sendJson(res, 404, { error: "Todo not found" });
      db.run("BEGIN TRANSACTION");
      try {
        run("DELETE FROM subtasks WHERE todo_id = ?", [id]);
        run("DELETE FROM todos WHERE id = ?", [id]);
        addTombstone(id, "todo");
        db.run("COMMIT");
      } catch (err) { db.run("ROLLBACK"); throw err; }
      persist();
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) await handleApi(req, res, url.pathname, url);
    else if (req.method === "GET" || req.method === "HEAD") serveStatic(req, res, url.pathname);
    else { res.writeHead(405); res.end("Method not allowed"); }
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error("Request error:", err);
    if (!res.headersSent) sendJson(res, status, { error: err.message || "Internal server error" });
  }
});

function migrate() {
  db.run("PRAGMA foreign_keys = ON");
  db.run(`
    CREATE TABLE IF NOT EXISTS todos (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      created_at INTEGER NOT NULL
    )
  `);
  const columns = new Set(all("PRAGMA table_info(todos)").map((c) => c.name));
  const additions = {
    archived: "INTEGER NOT NULL DEFAULT 0",
    subtasks: "TEXT NOT NULL DEFAULT '[]'",
    category: "TEXT NOT NULL DEFAULT ''",
    account: "TEXT NOT NULL DEFAULT ''",
    url: "TEXT NOT NULL DEFAULT ''",
    notes: "TEXT NOT NULL DEFAULT ''",
    updated_at: "INTEGER NOT NULL DEFAULT 0",
  };
  for (const [name, definition] of Object.entries(additions)) {
    if (!columns.has(name)) db.run("ALTER TABLE todos ADD COLUMN " + name + " " + definition);
  }
  if (columns.has("photo")) db.run("ALTER TABLE todos DROP COLUMN photo");
  db.run(`
    CREATE TABLE IF NOT EXISTS subtasks (
      id TEXT PRIMARY KEY,
      todo_id TEXT NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0
    )
  `);
  db.run("CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created_at INTEGER NOT NULL)");
  db.run("CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created_at INTEGER NOT NULL)");
  const now = Date.now();
  for (const r of all("SELECT DISTINCT account FROM todos WHERE account != ''")) {
    run("INSERT OR IGNORE INTO accounts (id, name, created_at) VALUES (?, ?, ?)", [crypto.randomUUID(), r.account, now]);
  }
  for (const r of all("SELECT DISTINCT category FROM todos WHERE category != ''")) {
    run("INSERT OR IGNORE INTO categories (id, name, created_at) VALUES (?, ?, ?)", [crypto.randomUUID(), r.category, now]);
  }
  db.run("CREATE TABLE IF NOT EXISTS sync_meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL)");
  db.run("CREATE TABLE IF NOT EXISTS sync_tombstones (id TEXT PRIMARY KEY, kind TEXT NOT NULL, deleted_at INTEGER NOT NULL)");
  db.run("CREATE INDEX IF NOT EXISTS idx_todos_due_date ON todos(due_date)");
  db.run("CREATE INDEX IF NOT EXISTS idx_todos_account ON todos(account)");
  db.run("CREATE INDEX IF NOT EXISTS idx_todos_archived ON todos(archived)");
  db.run("CREATE INDEX IF NOT EXISTS idx_subtasks_todo ON subtasks(todo_id)");
}

initSqlJs().then((SQL) => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = fs.existsSync(DB_PATH) ? new SQL.Database(fs.readFileSync(DB_PATH)) : new SQL.Database();
  migrate();
  persist();
  server.listen(PORT, HOST, () => {
    console.log(`Just-Do-It server listening on http://${HOST}:${PORT} (SQLite: ${DB_PATH})`);
  });
}).catch((err) => {
  console.error("Failed to initialize SQLite:", err);
  process.exit(1);
});
