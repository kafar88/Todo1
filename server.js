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

function mapRow(row) {
  return {
    id: row.id,
    text: row.text,
    done: Boolean(row.done),
    dueDate: row.due_date || null,
    createdAt: row.created_at,
  };
}

function getTodo(id) {
  const rows = all("SELECT * FROM todos WHERE id = ?", [id]);
  return rows.length ? mapRow(rows[0]) : null;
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
      if (size > 65536) {
        reject(Object.assign(new Error("Payload too large"), { status: 413 }));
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

function validateText(value) {
  if (typeof value !== "string") throw Object.assign(new Error("text is required"), { status: 400 });
  const text = value.trim();
  if (!text || text.length > 300) {
    throw Object.assign(new Error("text must be 1 to 300 characters"), { status: 400 });
  }
  return text;
}

function validateDueDate(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw Object.assign(new Error("dueDate must be YYYY-MM-DD or null"), { status: 400 });
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw Object.assign(new Error("dueDate is not a valid calendar date"), { status: 400 });
  }
  return value;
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

async function handleApi(req, res, pathname) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return res.end();
  }

  if (pathname === "/api/health" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, database: "sqlite" });
  }

  if (pathname === "/api/todos" && req.method === "GET") {
    const rows = all("SELECT * FROM todos ORDER BY created_at DESC");
    return sendJson(res, 200, { todos: rows.map(mapRow) });
  }

  if (pathname === "/api/todos" && req.method === "POST") {
    const body = await readJson(req);
    const text = validateText(body.text);
    const dueDate = validateDueDate(body.dueDate);
    const todo = {
      id: crypto.randomUUID(),
      text,
      done: false,
      dueDate,
      createdAt: Date.now(),
    };
    db.run(
      "INSERT INTO todos (id, text, done, due_date, created_at) VALUES (?, ?, ?, ?, ?)",
      [todo.id, todo.text, 0, todo.dueDate, todo.createdAt]
    );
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
      const text = body.text !== undefined ? validateText(body.text) : existing.text;
      const dueDate = body.dueDate !== undefined ? validateDueDate(body.dueDate) : existing.dueDate;
      let done = existing.done;
      if (body.done !== undefined) {
        if (typeof body.done !== "boolean") {
          throw Object.assign(new Error("done must be a boolean"), { status: 400 });
        }
        done = body.done;
      }
      db.run(
        "UPDATE todos SET text = ?, done = ?, due_date = ? WHERE id = ?",
        [text, done ? 1 : 0, dueDate, id]
      );
      persist();
      return sendJson(res, 200, { todo: getTodo(id) });
    }
    if (req.method === "DELETE") {
      const existing = getTodo(id);
      if (!existing) return sendJson(res, 404, { error: "Todo not found" });
      db.run("DELETE FROM todos WHERE id = ?", [id]);
      persist();
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url.pathname);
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

initSqlJs().then((SQL) => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(fs.readFileSync(DB_PATH));
  } else {
    db = new SQL.Database();
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS todos (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      created_at INTEGER NOT NULL
    )
  `);
  persist();
  server.listen(PORT, HOST, () => {
    console.log(`Todo server listening on http://${HOST}:${PORT} (SQLite: ${DB_PATH})`);
  });
}).catch((err) => {
  console.error("Failed to initialize SQLite:", err);
  process.exit(1);
});
