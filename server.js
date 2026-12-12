const express = require("express");
const multer = require("multer");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash, timingSafeEqual } = require("node:crypto");
const { openDatabase } = require("./db");
const cloud = Boolean(process.env.VERCEL || process.env.BLOB_READ_WRITE_TOKEN);
const storage = cloud ? require("./cloud-storage") : null;
const local = cloud ? null : openDatabase(path.resolve(process.env.DATA_DIR || __dirname));
const database = () => local?.db || storage.current().db;
const uploads = local?.uploads;
const rules = require("./public/file-rules.json");
const app = express();
app.disable("x-powered-by");
const ownerDigest = Buffer.from(process.env.OWNER_KEY_SHA256 || "", "hex");
app.use("/api", (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) && req.path !== "/owner") return next();
  const key = req.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  const digest = createHash("sha256").update(key || "").digest();
  res.set("Cache-Control", "no-store");
  if (!key || ownerDigest.length !== digest.length || !timingSafeEqual(ownerDigest, digest))
    return res.status(403).json({ error: "Owner access required." });
  next();
});
app.get("/api/owner", (_req, res) => res.json({ owner: true }));
app.use(express.json({ limit: "16kb" }));
const fail = (status, message) => Object.assign(new Error(message), { status });
const clean = (value) => (typeof value === "string" ? value.trim() : "");
const get = (sql, ...args) => database().prepare(sql).get(...args);
const all = (sql, ...args) => database().prepare(sql).all(...args);
const run = (sql, ...args) => database().prepare(sql).run(...args);
function item(table, id) {
  const row = get("SELECT * FROM " + table + " WHERE id=?", id);
  if (!row) throw fail(404, "This item no longer exists.");
  return row;
}
const upload = !cloud && multer({
  storage: multer.diskStorage({
    destination: uploads,
    filename: (_req, _file, cb) => cb(null, randomUUID()),
  }),
  defParamCharset: "utf8",
  limits: {
    fileSize: rules.maxBytes + 1,
    files: 1,
    fields: 2,
    fieldSize: 8192,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).slice(1).toLowerCase();
    if (!rules.extensions.includes(ext))
      return cb(fail(400, "Choose a supported file type."));
    cb(null, true);
  },
});
if (cloud) app.use("/api", storage.session);
app.get("/api/storage", (_req, res) => res.json({ direct: cloud }));
if (cloud) {
  app.post("/api/semesters/:id/upload", async (req, res) => {
    item("semesters", req.params.id);
    res.json(await storage.startUpload(req.params.id, req.body.filename));
  });
  app.post("/api/semesters/:id/finish", async (req, res) => {
    item("semesters", req.params.id);
    const { pathname, filename, title, subject } = req.body;
    if (!clean(title)) throw fail(400, "Enter a note title.");
    const file = await storage.checkUpload(req.params.id, pathname, filename);
    const id = run("INSERT INTO notes(semester_id,title,subject,filename,stored_name,size,mime) VALUES (?,?,?,?,?,?,?)",
      req.params.id, clean(title), clean(subject), filename, pathname, file.size, file.contentType).lastInsertRowid;
    await storage.save();
    res.status(201).json({ id: Number(id) });
  });
}
const notesJoin =
  " FROM notes n JOIN semesters s ON s.id=n.semester_id JOIN years y ON y.id=s.year_id";
app.get("/api/years", (_req, res) =>
  res.json(
    all(`
  SELECT y.*, (SELECT COUNT(*) FROM semesters WHERE year_id=y.id) AS count,
  (SELECT COUNT(*) FROM notes n JOIN semesters s ON s.id=n.semester_id WHERE s.year_id=y.id) AS note_count
  FROM years y ORDER BY y.id`),
  ),
);
app.get("/api/years/:id/semesters", (req, res) => {
  const year = item("years", req.params.id);
  res.json({
    year,
    semesters: all(
      `SELECT s.*, COUNT(n.id) AS count FROM semesters s
    LEFT JOIN notes n ON n.semester_id=s.id WHERE s.year_id=? GROUP BY s.id ORDER BY s.id`,
      year.id,
    ),
  });
});
app.get("/api/semesters/:id", (req, res) =>
  res.json(item("semesters", req.params.id)),
);
app.get("/api/notes", (req, res) => {
  const q = clean(req.query.q);
  const where = [
    "(instr(lower(n.title),lower(?)) OR instr(lower(n.subject),lower(?)) OR ?='')",
  ];
  const args = [q, q, q];
  for (const [key, column] of [
    ["year", "y.id"],
    ["semester", "s.id"],
  ]) {
    if (req.query[key]) {
      where.push(column + "=?");
      args.push(String(req.query[key]));
    }
  }
  const sorts = {
    newest: "n.created_at DESC,n.id DESC",
    oldest: "n.created_at,n.id",
    az: "n.title COLLATE NOCASE,n.id",
  };
  const order = Object.hasOwn(sorts, req.query.sort)
    ? sorts[req.query.sort]
    : sorts.newest;
  res.json(
    all(
      "SELECT n.id,n.title,n.subject,n.filename,n.size,n.created_at,n.semester_id,y.id AS year_id,y.name AS year_name,s.name AS semester_name" +
        notesJoin +
        " WHERE " +
        where.join(" AND ") +
        " ORDER BY " +
        order,
      ...args,
    ),
  );
});
function folderName(req) {
  const name = clean(req.body?.name);
  if (!name) throw fail(400, "Enter a folder name.");
  return name;
}
app.post("/api/years", async (req, res) => {
  const id = run(
    "INSERT INTO years(name) VALUES (?)",
    folderName(req),
  ).lastInsertRowid;
  if (cloud) await storage.save();
  res.status(201).json(item("years", id));
});
app.post("/api/years/:id/semesters", async (req, res) => {
  const parent = item("years", req.params.id);
  const id = run(
    "INSERT INTO semesters(year_id,name) VALUES (?,?)",
    parent.id,
    folderName(req),
  ).lastInsertRowid;
  if (cloud) await storage.save();
  res.status(201).json(item("semesters", id));
});
for (const table of ["years", "semesters"]) {
  app.patch("/api/" + table + "/:id", async (req, res) => {
    const row = item(table, req.params.id);
    run(
      "UPDATE " + table + " SET name=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
      folderName(req),
      row.id,
    );
    if (cloud) await storage.save();
    res.json(item(table, row.id));
  });
}
app.post(
  "/api/semesters/:id/notes",
  (req, res, next) => {
    item("semesters", req.params.id);
    if (cloud) throw fail(400, "Use direct upload.");
    upload.single("file")(req, res, next);
  },
  (req, res) => {
    try {
      if (!req.file) throw fail(400, "Choose a file.");
      if (req.file.size > rules.maxBytes)
        throw fail(413, "Files must be 50 MB or smaller.");
      const title = clean(req.body.title);
      if (!title) throw fail(400, "Enter a note title.");
      item("semesters", req.params.id);
      const f = req.file;
      const id = run(
        "INSERT INTO notes(semester_id,title,subject,filename,stored_name,size,mime) VALUES (?,?,?,?,?,?,?)",
        req.params.id,
        title,
        clean(req.body.subject),
        f.originalname,
        f.filename,
        f.size,
        f.mimetype,
      ).lastInsertRowid;
      res.status(201).json({ id: Number(id) });
    } catch (err) {
      if (req.file) fs.rmSync(req.file.path, { force: true });
      throw err;
    }
  },
);
app.get("/api/notes/:id/download", async (req, res) => {
  const note = item("notes", req.params.id);
  res.set("X-Content-Type-Options", "nosniff");
  if (cloud) return res.redirect(await storage.download(note.stored_name));
  res.download(path.join(uploads, note.stored_name), note.filename);
});
for (const [table, column] of [
  ["years", "y.id"],
  ["semesters", "s.id"],
  ["notes", "n.id"],
]) {
  app.delete("/api/" + table + "/:id", async (req, res) => {
    const row = item(table, req.params.id);
    const files = all(
      "SELECT n.stored_name" + notesJoin + " WHERE " + column + "=?",
      row.id,
    );
    run("DELETE FROM " + table + " WHERE id=?", row.id);
    if (cloud) {
      await storage.save();
      await storage.remove(files.map(f => f.stored_name));
    } else for (const f of files)
      fs.rmSync(path.join(uploads, f.stored_name), { force: true });
    res.sendStatus(204);
  });
}
app.use("/api", (_req, res) =>
  res.status(404).json({ error: "Unknown endpoint." }),
);
app.get("/vendor/lucide.js", (_req, res) =>
  res.sendFile(
    path.join(__dirname, "node_modules/lucide/dist/umd/lucide.min.js"),
  ),
);
app.use(express.static(path.join(__dirname, "public")));
app.use((err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.message.includes("UNIQUE constraint"))
    return res
      .status(409)
      .json({ error: "A folder with that name already exists here." });
  if (err instanceof multer.MulterError)
    return res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
      error:
        err.code === "LIMIT_FILE_SIZE"
          ? "Files must be 50 MB or smaller."
          : "Check the upload fields and choose one file.",
    });
  if (!err.status || err.status >= 500) console.error(err);
  res
    .status(err.status || 500)
    .json({
      error:
        err.status < 500 ? err.message : "Could not complete this request.",
    });
});
const port = process.env.PORT || 3000;
module.exports = app;
if (require.main === module) app.listen(port, (err) => {
  if (err) {
    console.error("Could not start Notes Hub:", err.message);
    process.exitCode = 1;
    return;
  }
  console.log("Notes Hub listening on port " + port);
});
