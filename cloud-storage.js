const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { AsyncLocalStorage } = require("node:async_hooks");
const { randomUUID } = require("node:crypto");
const blob = require("@vercel/blob");
const { openDatabase } = require("./db");
const rules = require("./public/file-rules.json");

const sessions = new AsyncLocalStorage();
const indexPath = "library/notes.sqlite";
const access = "private";
const current = () => sessions.getStore();
const invalid = message => Object.assign(new Error(message), { status: 400 });

async function session(req, res, next) {
  const snapshot = await blob.get(indexPath, { access, useCache: false });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noteshub-"));
  let db;
  const dispose = () => {
    db?.close();
    fs.rmSync(root, { recursive: true, force: true });
  };
  try {
    const filename = path.join(root, "notes.sqlite");
    if (snapshot) fs.writeFileSync(filename, Buffer.from(await new Response(snapshot.stream).arrayBuffer()));
    db = openDatabase(root).db;
    res.once("close", dispose);
    const etag = snapshot?.blob.etag.replace(/^W\//, "");
    sessions.run({ db, filename, etag }, next);
  } catch (error) {
    dispose();
    throw error;
  }
}

async function save() {
  const { db, filename, etag } = current();
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  try {
    await blob.put(indexPath, fs.readFileSync(filename), { access, allowOverwrite: Boolean(etag), ifMatch: etag });
  } catch (error) {
    if (error instanceof blob.BlobPreconditionFailedError || /already exists/i.test(error.message))
      throw Object.assign(new Error("Another visitor updated the library. Please retry."), { status: 409 });
    throw error;
  }
}

function validateName(name) {
  if (typeof name !== "string" || !name || /[/\\\x00-\x1f]/.test(name) ||
      !rules.extensions.includes(path.extname(name).slice(1).toLowerCase()))
    throw invalid("Choose a supported filename.");
}

async function signed(pathname, operation) {
  const options = { pathname, operations: [operation], validUntil: Date.now() + 15 * 60_000 };
  if (operation === "put") options.maximumSizeInBytes = rules.maxBytes;
  const token = await blob.issueSignedToken(options);
  return (await blob.presignUrl(token, { pathname, operation, access,
    ...(operation === "put" ? { maximumSizeInBytes: rules.maxBytes } : {}) })).presignedUrl;
}

async function startUpload(semester, filename) {
  validateName(filename);
  const pathname = "files/" + Number(semester) + "/" + randomUUID() + "/" + filename;
  return { pathname, url: await signed(pathname, "put") };
}

async function checkUpload(semester, pathname, filename) {
  validateName(filename);
  const parts = typeof pathname === "string" ? pathname.split("/") : [];
  if (parts.length !== 4 || parts[0] !== "files" || parts[1] !== String(Number(semester)) ||
      !/^[a-f0-9-]{36}$/.test(parts[2]) || parts[3] !== filename) throw invalid("Invalid upload.");
  const file = await blob.head(pathname);
  if (file.size > rules.maxBytes) throw invalid("File exceeds 50 MB.");
  return file;
}
module.exports = { session, save, current, startUpload, checkUpload,
  download: async pathname => blob.getDownloadUrl(await signed(pathname, "get")),
  remove: async paths => { if (paths.length) await blob.del(paths); }
};
