const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(process.env.DATA_DIR || __dirname);
const uploads = path.join(root, "uploads");
fs.mkdirSync(uploads, { recursive: true });
const db = new DatabaseSync(path.join(root, "notes.sqlite"));
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS years (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS semesters (
    id INTEGER PRIMARY KEY AUTOINCREMENT, year_id INTEGER NOT NULL REFERENCES years ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(year_id, name)
  );
  CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, semester_id INTEGER NOT NULL REFERENCES semesters ON DELETE CASCADE,
    title TEXT NOT NULL, subject TEXT NOT NULL, filename TEXT NOT NULL, stored_name TEXT NOT NULL UNIQUE,
    size INTEGER NOT NULL, mime TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS notes_semester ON notes(semester_id);
  CREATE TRIGGER IF NOT EXISTS semester_insert AFTER INSERT ON semesters BEGIN
    UPDATE years SET updated_at=CURRENT_TIMESTAMP WHERE id=NEW.year_id;
  END;
  CREATE TRIGGER IF NOT EXISTS semester_update AFTER UPDATE ON semesters BEGIN
    UPDATE years SET updated_at=CURRENT_TIMESTAMP WHERE id=NEW.year_id;
  END;
  CREATE TRIGGER IF NOT EXISTS semester_delete AFTER DELETE ON semesters BEGIN
    UPDATE years SET updated_at=CURRENT_TIMESTAMP WHERE id=OLD.year_id;
  END;
  CREATE TRIGGER IF NOT EXISTS note_insert AFTER INSERT ON notes BEGIN
    UPDATE semesters SET updated_at=CURRENT_TIMESTAMP WHERE id=NEW.semester_id;
  END;
  CREATE TRIGGER IF NOT EXISTS note_delete AFTER DELETE ON notes BEGIN
    UPDATE semesters SET updated_at=CURRENT_TIMESTAMP WHERE id=OLD.semester_id;
  END;
`);
// A crash between a disk write and a database commit can leave an unreferenced file.
const stored = new Set(
  db
    .prepare("SELECT stored_name FROM notes")
    .all()
    .map((row) => row.stored_name),
);
for (const name of fs.readdirSync(uploads)) {
  if (/^[a-f0-9-]{36}$/.test(name) && !stored.has(name))
    fs.unlinkSync(path.join(uploads, name));
}
module.exports = { db, uploads };
