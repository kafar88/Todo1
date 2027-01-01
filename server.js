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
const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
const MAX_JSON_BYTES = 8 * 1024 * 1024;
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

let db;

function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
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

function subtasksFor(ids) {
  if (!ids.length) return new Map();
  const placeholders = ids.map(() => "?").join(",");
  const rows = all(
    "SELECT id, todo_id, text, done, position FROM subtasks WHERE todo_id IN (" + placeholders + ") ORDER BY position ASC, rowid ASC",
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
    dueDate: row.due_date || null,
    subtasks: subs.get(row.id) || [],
    category: row.category || "",
    account: row.account || "",
    url: row.url || "",
    photo: row.photo || "",
    notes: row.notes || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  }));
}

function getTodo(id) {
  const rows = all("SELECT * FROM todos WHERE id = ?", [id]);
  return rows.length ? mapRows(rows)[0] : null;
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
        reject(Object.assign(new Error("Payload too large (max 8 MB)"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Invalid JSON object");
        }
        resolve(parsed);
      } catch (err) {
        reject(Object.assign(new Error("Invalid JSON body"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function badRequest(message, status = 400) {
  return Object.assign(new Error(message), { status });
}

function validateText(value) {
  if (typeof value !== "string") throw badRequest("text is required");
  const text = value.trim();
  if (!text || text.length > 300) throw badRequest("text must be 1 to 300 characters");
  return text;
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

function validateShort(value, field, max) {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string") throw badRequest(field + " must be a string");
  const trimmed = value.trim();
  if (trimmed.length > max) throw badRequest(field + " must be at most " + max + " characters");
  return trimmed;
}

function validateUrl(value) {
  const url = validateShort(value, "url", 500);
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
    const text = validateText(s.text);
    if (text.length > 200) throw badRequest("subtask text must be at most 200 characters");
    return {
      id: typeof s.id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(s.id) ? s.id : crypto.randomUUID(),
      text,
      done: Boolean(s.done),
    };
  });
}

function replaceSubtasks(todoId, subtasks) {
  run("DELETE FROM subtasks WHERE todo_id = ?", [todoId]);
  subtasks.forEach((s, idx) => {
    run(
      "INSERT INTO subtasks (id, todo_id, text, done, position) VALUES (?, ?, ?, ?, ?)",
      [s.id, todoId, s.text, s.done ? 1 : 0, idx]
    );
  });
}

function savePhoto(value) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw badRequest("photo must be an image data URL or filename");
  if (value.startsWith("data:")) {
    const m = value.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw badRequest("photo must be a PNG, JPEG, WebP or GIF image");
    const buf = Buffer.from(m[2], "base64");
    if (!buf.length) throw badRequest("photo is empty");
    if (buf.length > MAX_PHOTO_BYTES) throw badRequest("photo is too large (max 4 MB)", 413);
    const ext = m[1] === "jpeg" ? "jpg" : m[1];
    const name = crypto.randomUUID() + "." + ext;
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOADS_DIR, name), buf);
    return name;
  }
  if (/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/.test(value)) return value;
  throw badRequest("photo must be an image data URL or a valid filename");
}

function removePhotoIfUnused(filename) {
  if (!filename) return;
  const rows = all("SELECT 1 FROM todos WHERE photo = ? LIMIT 1", [filename]);
  if (rows.length) return;
  const target = path.resolve(UPLOADS_DIR, path.basename(filename));
  if (target.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(target)) {
    try { fs.unlinkSync(target); } catch (err) { /* best effort */ }
  }
}

function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch (err) {
    res.writeHead(400);
    return res.end("Bad request");
  }
  if (rel === "/" || rel === "") rel = "/index.html";
  const baseDir = rel.startsWith("/uploads/") ? UPLOADS_DIR : PUBLIC_DIR;
  const stripped = rel.startsWith("/uploads/") ? "." + rel.slice("/uploads".length) : "." + rel;
  const filePath = path.resolve(baseDir, stripped);
  if (filePath !== baseDir && !filePath.startsWith(baseDir + path.sep)) {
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
      "Cache-Control": rel.startsWith("/uploads/")
        ? "public, max-age=31536000, immutable"
        : (ext === ".png" || ext === ".svg" ? "public, max-age=3600" : "no-cache"),
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

function todayIso() {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

function accountStats(todos) {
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
  return {
    tasks: todos.length,
    done,
    active: todos.length - done,
    overdue,
    subtasksTotal,
    subtasksDone,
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

  const where = [];
  const params = [];
  if (dateField === "createdAt") {
    const start = Date.UTC(...from.split("-").map(Number).map((v, i) => (i === 1 ? v - 1 : v)));
    const end = start + 86400000 - 1;
    where.push("created_at BETWEEN ? AND ?");
    params.push(start, end);
  } else {
    where.push(includeUndated
      ? "(due_date BETWEEN ? AND ? OR due_date IS NULL)"
      : "due_date BETWEEN ? AND ?");
    params.push(from, to);
  }
  if (account && account !== "__all__") {
    where.push("LOWER(account) = LOWER(?)");
    params.push(account);
  }

  const sql = "SELECT * FROM todos WHERE " + where.join(" AND ") +
    " ORDER BY (due_date IS NULL), due_date ASC, created_at DESC";
  const todos = mapRows(all(sql, params));

  const groups = new Map();
  for (const t of todos) {
    const key = t.account || "(Unassigned)";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const byAccount = Array.from(groups.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([name, list]) => Object.assign({ account: name }, accountStats(list)));

  return {
    from,
    to,
    account: account && account !== "__all__" ? account : "",
    dateField,
    includeUndated,
    totals: accountStats(todos),
    byAccount,
    todos,
  };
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
    return sendJson(res, 200, { ok: true, database: "sqlite", version: 3 });
  }

  if (pathname === "/api/query/accounts" && req.method === "GET") {
    return sendJson(res, 200, handleAccountQuery(url));
  }

  if (pathname === "/api/meta" && req.method === "GET") {
    const rows = all("SELECT DISTINCT category, account FROM todos");
    const categories = Array.from(new Set(rows.map((r) => r.category).filter(Boolean))).sort();
    const accounts = Array.from(new Set(rows.map((r) => r.account).filter(Boolean))).sort();
    return sendJson(res, 200, { categories, accounts });
  }

  if (pathname === "/api/todos" && req.method === "GET") {
    const rows = all("SELECT * FROM todos ORDER BY created_at DESC");
    return sendJson(res, 200, { todos: mapRows(rows) });
  }

  if (pathname === "/api/todos" && req.method === "POST") {
    const body = await readJson(req);
    const todo = {
      id: crypto.randomUUID(),
      text: validateText(body.text),
      done: false,
      dueDate: validateDate(body.dueDate),
      subtasks: validateSubtasks(body.subtasks) || [],
      category: validateShort(body.category, "category", 80),
      account: validateShort(body.account, "account", 120),
      url: validateUrl(body.url),
      photo: savePhoto(body.photo),
      notes: validateShort(body.notes, "notes", 5000),
      createdAt: Date.now(),
    };
    todo.updatedAt = todo.createdAt;
    db.run("BEGIN TRANSACTION");
    try {
      run(
        "INSERT INTO todos (id, text, done, due_date, subtasks, category, account, url, photo, notes, created_at, updated_at) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [todo.id, todo.text, 0, todo.dueDate, "[]", todo.category, todo.account, todo.url,
         todo.photo, todo.notes, todo.createdAt, todo.updatedAt]
      );
      replaceSubtasks(todo.id, todo.subtasks);
      db.run("COMMIT");
    } catch (err) {
      db.run("ROLLBACK");
      removePhotoIfUnused(todo.photo);
      throw err;
    }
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
      if (body.subtasks !== undefined) {
        const subs = validateSubtasks(body.subtasks);
        if (subs !== null) next.subtasks = subs;
      }
      if (body.category !== undefined) next.category = validateShort(body.category, "category", 80);
      if (body.account !== undefined) next.account = validateShort(body.account, "account", 120);
      if (body.url !== undefined) next.url = validateUrl(body.url);
      if (body.photo !== undefined) next.photo = savePhoto(body.photo);
      if (body.notes !== undefined) next.notes = validateShort(body.notes, "notes", 5000);
      next.updatedAt = Date.now();

      db.run("BEGIN TRANSACTION");
      try {
        run(
          "UPDATE todos SET text = ?, done = ?, due_date = ?, category = ?, account = ?, url = ?, " +
          "photo = ?, notes = ?, updated_at = ? WHERE id = ?",
          [next.text, next.done ? 1 : 0, next.dueDate, next.category, next.account, next.url,
           next.photo, next.notes, next.updatedAt, id]
        );
        if (body.subtasks !== undefined) replaceSubtasks(id, next.subtasks);
        db.run("COMMIT");
      } catch (err) {
        db.run("ROLLBACK");
        if (next.photo !== existing.photo) removePhotoIfUnused(next.photo);
        throw err;
      }
      persist();
      if (existing.photo && existing.photo !== next.photo) removePhotoIfUnused(existing.photo);
      return sendJson(res, 200, { todo: getTodo(id) });
    }
    if (req.method === "DELETE") {
      const existing = getTodo(id);
      if (!existing) return sendJson(res, 404, { error: "Todo not found" });
      db.run("BEGIN TRANSACTION");
      try {
        run("DELETE FROM subtasks WHERE todo_id = ?", [id]);
        run("DELETE FROM todos WHERE id = ?", [id]);
        db.run("COMMIT");
      } catch (err) {
        db.run("ROLLBACK");
        throw err;
      }
      persist();
      removePhotoIfUnused(existing.photo);
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url.pathname, url);
    } else if (req.method === "GET" || req.method === "HEAD") {
      serveStatic(req, res, url.pathname);
    } else {
      res.writeHead(405);
      res.end("Method not allowed");
    }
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
    subtasks: "TEXT NOT NULL DEFAULT '[]'",
    category: "TEXT NOT NULL DEFAULT ''",
    account: "TEXT NOT NULL DEFAULT ''",
    url: "TEXT NOT NULL DEFAULT ''",
    photo: "TEXT NOT NULL DEFAULT ''",
    notes: "TEXT NOT NULL DEFAULT ''",
    updated_at: "INTEGER NOT NULL DEFAULT 0",
  };
  for (const [name, definition] of Object.entries(additions)) {
    if (!columns.has(name)) db.run("ALTER TABLE todos ADD COLUMN " + name + " " + definition);
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS subtasks (
      id TEXT PRIMARY KEY,
      todo_id TEXT NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0
    )
  `);
  db.run("CREATE INDEX IF NOT EXISTS idx_todos_due_date ON todos(due_date)");
  db.run("CREATE INDEX IF NOT EXISTS idx_todos_account ON todos(account)");
  db.run("CREATE INDEX IF NOT EXISTS idx_subtasks_todo ON subtasks(todo_id)");
}

initSqlJs().then((SQL) => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  db = fs.existsSync(DB_PATH)
    ? new SQL.Database(fs.readFileSync(DB_PATH))
    : new SQL.Database();
  migrate();
  persist();
  server.listen(PORT, HOST, () => {
    console.log(`Todo server listening on http://${HOST}:${PORT} (SQLite: ${DB_PATH})`);
  });
}).catch((err) => {
  console.error("Failed to initialize SQLite:", err);
  process.exit(1);
});
