const path = require("path");
const express = require("express");
const fs = require("fs");
const initSqlJs = require("sql.js");

const app = express();
const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

app.use(express.json({ limit: "1mb" }));

const dbPath = path.join(__dirname, "data.sqlite");

function loadDbFile() {
  try {
    if (!fs.existsSync(dbPath)) return null;
    const buf = fs.readFileSync(dbPath);
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

function persistDb(db) {
  const data = db.export();
  fs.writeFileSync(dbPath, Buffer.from(data));
}

function dbExec(db, sql, params) {
  const stmt = db.prepare(sql);
  try {
    if (params) stmt.bind(params);
    stmt.step();
  } finally {
    stmt.free();
  }
}

function dbGet(db, sql, params) {
  const stmt = db.prepare(sql);
  try {
    if (params) stmt.bind(params);
    if (!stmt.step()) return null;
    return stmt.getAsObject();
  } finally {
    stmt.free();
  }
}

function dbAll(db, sql, params) {
  const stmt = db.prepare(sql);
  try {
    if (params) stmt.bind(params);
    const rows = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject());
    }
    return rows;
  } finally {
    stmt.free();
  }
}

function normalizeGroupCode(code) {
  return String(code || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

function generateGroupCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

function getOrCreateGroupByCode(db, code) {
  const normalized = normalizeGroupCode(code);
  if (!normalized) return null;

  const found = dbGet(db, "SELECT id, code FROM groups WHERE code = ?", [normalized]);
  if (found) return found;

  const now = Date.now();
  dbExec(db, "INSERT INTO groups (code, created_at) VALUES (?, ?)", [normalized, now]);
  const created = dbGet(db, "SELECT id, code FROM groups WHERE code = ?", [normalized]);
  return created || { id: null, code: normalized };
}

function getGroupByCode(db, code) {
  const normalized = normalizeGroupCode(code);
  if (!normalized) return null;
  return dbGet(db, "SELECT id, code FROM groups WHERE code = ?", [normalized]) || null;
}

async function main() {
  const SQL = await initSqlJs();
  const fileData = loadDbFile();
  const db = new SQL.Database(fileData || undefined);

  db.run(`
    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY,
      group_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      availability_json TEXT NOT NULL,
      window_meta TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_students_group_id ON students(group_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_students_group_name ON students(group_id, name);
  `);
  persistDb(db);

  app.post("/api/groups", (req, res) => {
    for (let attempt = 0; attempt < 10; attempt++) {
      const code = generateGroupCode();
      try {
        const group = getOrCreateGroupByCode(db, code);
        if (!group) continue;
        persistDb(db);
        return res.json({ code: group.code });
      } catch {
      }
    }
    return res.status(500).json({ error: "Failed to create group" });
  });

  app.get("/api/groups/:code", (req, res) => {
    const group = getGroupByCode(db, req.params.code);
    if (!group) return res.status(404).json({ error: "Group not found" });
    return res.json({ code: group.code });
  });

  app.get("/api/groups/:code/students", (req, res) => {
    const group = getGroupByCode(db, req.params.code);
    if (!group) return res.status(404).json({ error: "Group not found" });

    const rows = dbAll(
      db,
      "SELECT id, name, availability_json AS availabilityJson, window_meta AS windowMeta, updated_at AS updatedAt FROM students WHERE group_id = ? ORDER BY name ASC",
      [group.id]
    );

    const students = rows.map((r) => ({
      id: Number(r.id),
      name: r.name,
      availability: safeJsonParse(r.availabilityJson),
      windowMeta: r.windowMeta,
      updatedAt: Number(r.updatedAt),
    }));

    return res.json({ students });
  });

  app.put("/api/groups/:code/students/:name", (req, res) => {
    const group = getOrCreateGroupByCode(db, req.params.code);
    if (!group?.id) return res.status(400).json({ error: "Invalid group code" });

    const name = String(req.params.name || "").trim();
    if (!name) return res.status(400).json({ error: "Invalid student name" });

    const availability = req.body?.availability;
    const windowMeta = String(req.body?.windowMeta || "").trim();
    const updatedAt = Date.now();

    if (!windowMeta) return res.status(400).json({ error: "windowMeta is required" });
    if (availability === undefined) return res.status(400).json({ error: "availability is required" });

    const availabilityJson = JSON.stringify(availability);

    const existing = dbGet(
      db,
      "SELECT id FROM students WHERE group_id = ? AND name = ?",
      [group.id, name]
    );

    if (existing?.id) {
      dbExec(
        db,
        "UPDATE students SET availability_json = ?, window_meta = ?, updated_at = ? WHERE id = ?",
        [availabilityJson, windowMeta, updatedAt, existing.id]
      );
      persistDb(db);
      return res.json({ id: Number(existing.id), name, updatedAt });
    }

    dbExec(
      db,
      "INSERT INTO students (group_id, name, availability_json, window_meta, updated_at) VALUES (?, ?, ?, ?, ?)",
      [group.id, name, availabilityJson, windowMeta, updatedAt]
    );

    const created = dbGet(
      db,
      "SELECT id FROM students WHERE group_id = ? AND name = ?",
      [group.id, name]
    );
    persistDb(db);
    return res.json({ id: Number(created?.id), name, updatedAt });
  });

  app.delete("/api/groups/:code/students/:id", (req, res) => {
    const group = getGroupByCode(db, req.params.code);
    if (!group) return res.status(404).json({ error: "Group not found" });

    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid id" });

    const exists = dbGet(db, "SELECT id FROM students WHERE id = ? AND group_id = ?", [id, group.id]);
    if (!exists) return res.json({ deleted: 0 });

    dbExec(db, "DELETE FROM students WHERE id = ? AND group_id = ?", [id, group.id]);
    persistDb(db);
    return res.json({ deleted: 1 });
  });

  app.use(express.static(__dirname));

  app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
  });

  app.listen(PORT, () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

function safeJsonParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
