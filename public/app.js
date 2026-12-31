"use strict";
const $ = (selector) => document.querySelector(selector);
const create = (tag, cls, content) => {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (content !== undefined) element.textContent = content;
  return element;
};
function icon(name) {
  const el = create("i");
  el.dataset.lucide = name;
  el.setAttribute("aria-hidden", "true");
  return el;
}
function icons() {
  window.lucide?.createIcons({ attrs: { "aria-hidden": "true" } });
}
window.addEventListener("icons-ready", icons);
function button(label, cls, symbol, action) {
  const b = create("button", cls);
  b.type = "button";
  if (symbol) b.append(icon(symbol));
  b.append(document.createTextNode(label));
  b.onclick = action;
  return b;
}
function link(label, href, cls) {
  const a = create("a", cls, label);
  a.href = href;
  return a;
}
let ownerKey = "";
async function api(url, options = {}) {
  if (ownerKey) options = { ...options, headers: { ...options.headers, Authorization: "Bearer " + ownerKey } };
  const res = await fetch("/api/" + url, options);
  if (res.status === 204) return;
  const body = await res.json();
  if (!res.ok) throw Error(body.error);
  return body;
}
const rules = fetch("/file-rules.json").then((r) => r.json());
const dialog = $("#dialog");
const search = $("#query");
const items = $("#items");
let state = {};
let version = 0;
let timer;
let menuTrigger;
let busy = false;
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
function theme(dark) {
  $('meta[name="theme-color"]').content = getComputedStyle(document.documentElement)
    .getPropertyValue("--bg").trim();
  $("#theme").replaceChildren(icon(dark ? "sun" : "moon"));
  $("#theme").setAttribute(
    "aria-label",
    "Switch to " + (dark ? "light" : "dark") + " mode",
  );
  icons();
}
const isDark = () =>
  (document.documentElement.dataset.theme ||
    (systemTheme.matches ? "dark" : "light")) === "dark";
$("#theme").onclick = () => {
  const mode = isDark() ? "light" : "dark";
  document.documentElement.dataset.theme = mode;
  try {
    localStorage.setItem("theme", mode);
  } catch {}
  theme(isDark());
};
systemTheme.onchange = () => theme(isDark());
theme(isDark());
function toast(message) {
  const t = create("div", "toast", message);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 3000);
}
const labelCount = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");
const date = (value) =>
  new Date(value.replace(" ", "T") + "Z").toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
const size = (bytes) =>
  bytes < 1024
    ? bytes + " B"
    : bytes < 1024 ** 2
      ? (bytes / 1024).toFixed(1) + " KB"
      : (bytes / 1024 ** 2).toFixed(1) + " MB";
function closeMenu(restore = false) {
  const menu = $(".menu");
  if (!menu) return;
  menu.remove();
  menuTrigger.setAttribute("aria-expanded", "false");
  if (restore) menuTrigger.focus();
}
document.addEventListener("click", (e) => {
  if (!e.target.closest(".menu,.more")) closeMenu();
});
document.addEventListener("focusin", (e) => {
  if (!e.target.closest(".menu,.more")) closeMenu();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $(".menu")) closeMenu(true);
  if (
    e.key === "/" &&
    !dialog.open &&
    !e.target.matches("input,textarea,select")
  ) {
    e.preventDefault();
    search.focus();
  }
});
const tints = [
  ["#e9e4ff", "#6651b2"],
  ["#d9f4e8", "#256a50"],
  ["#ffedc6", "#875912"],
  ["#ffe2e8", "#9d4660"],
  ["#dcedff", "#366c9d"],
  ["#efe0ff", "#7950a5"],
];
function tile(symbol, colors) {
  const el = create("span", "tile");
  el.style.setProperty("--tint", colors[0]);
  el.style.setProperty("--ink", colors[1]);
  el.append(icon(symbol));
  return el;
}
function folderCard(folder, year) {
  const card = create("article", "card");
  const colors = tints[(folder.id - 1) % tints.length];
  card.style.setProperty("--tint", colors[0]);
  const path = year
    ? "#/year/" + folder.id
    : "#/year/" + state.year.id + "/sem/" + folder.id;
  const a = link("", path);
  const meta = create(
    "p",
    "meta",
    labelCount(folder.count, year ? "semester" : "note") +
      " · Updated " +
      date(folder.updated_at),
  );
  a.append(tile("folder", colors), create("h3", "", folder.name), meta);
  const more = button("", "icon more", "ellipsis", () => {
    const already = card.querySelector(".menu");
    closeMenu();
    if (already) return;
    menuTrigger = more;
    more.setAttribute("aria-expanded", "true");
    const menu = create("div", "menu");
    menu.setAttribute("role", "menu");
    for (const action of ["Rename", "Delete"]) {
      const b = button(
        action,
        action === "Delete" ? "danger" : "",
        action === "Delete" ? "trash-2" : "pencil",
        () => {
          closeMenu(true);
          edit(action, folder, year ? "years" : "semesters");
        },
      );
      b.setAttribute("role", "menuitem");
      menu.append(b);
    }
    menu.onkeydown = (e) => {
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
        e.preventDefault();
        const choices = [...menu.children];
        const next =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? 1
              : 1 - choices.indexOf(document.activeElement);
        choices[next].focus();
      }
    };
    card.append(menu);
    menu.firstChild.focus();
    icons();
  });
  more.setAttribute("aria-label", "Options for " + folder.name);
  more.setAttribute("aria-haspopup", "menu");
  more.setAttribute("aria-expanded", "false");
  card.append(a);
  if (ownerKey) card.append(more);
  return card;
}
function noteRow(note, showPath) {
  const row = create("article", "note");
  const ext = note.filename.split(".").pop().toLowerCase();
  const types = {
    pdf: ["file-text", "#f6dfdf", "#a5394a"],
    ppt: ["presentation", "#ffedcf", "#97520b"],
    doc: ["file-text", "#daeaff", "#2c609f"],
    xls: ["sheet", "#dcf1e0", "#28623d"],
    zip: ["file-archive", "#e8e8eb", "#575967"],
    png: ["image", "#e9e3f8", "var(--violet)"],
  };
  const key = { pptx: "ppt", docx: "doc", xlsx: "xls", jpg: "png" }[ext] || ext;
  const [symbol, bg, ink] = types[key] || ["file", "#e6eaf5", "#4c5470"];
  const info = create("div", "note-info");
  const meta = create("div", "meta");
  if (note.subject) meta.append(create("span", "pill", note.subject));
  meta.append(
    create(
      "span",
      "",
      ext.toUpperCase() +
        " · " +
        date(note.created_at) +
        " · " +
        size(note.size),
    ),
  );
  info.append(create("h3", "", note.title), meta);
  if (showPath)
    info.append(
      link(
        note.year_name + " › " + note.semester_name,
        "#/year/" + note.year_id + "/sem/" + note.semester_id,
        "note-path",
      ),
    );
  const actions = create("div", "note-actions");
  const download = link("", "/api/notes/" + note.id + "/download", "primary");
  download.download = note.filename;
  download.append(icon("download"), document.createTextNode("Download"));
  const del = button("", "icon delete", "trash-2", () =>
    edit("Delete", note, "notes"),
  );
  del.setAttribute("aria-label", "Delete " + note.title);
  actions.append(download);
  if (ownerKey) actions.append(del);
  row.append(tile(symbol, [bg, ink]), info, actions);
  return row;
}
function empty(heading, subtitle, label, action, symbol = "plus") {
  const panel = create("div", "empty");
  const art = create("div", "folder-art");
  art.setAttribute("aria-hidden", "true");
  art.append(create("b"));
  panel.append(
    art,
    create("h3", "", heading),
    create("p", "", subtitle),

  );
  if (action !== newItem || ownerKey) panel.append(button(label, "secondary", symbol, action));
  return panel;
}
function newItem() {
  state.sem
    ? uploadDialog()
    : edit("Create", null, state.year ? "semesters" : "years");
}
function breadcrumb(year, sem) {
  const home = link("Home", "#/");
  home.prepend(icon("house"));
  const nav = $("#crumbs");
  nav.replaceChildren(home);
  if (year)
    nav.append(icon("chevron-right"), link(year.name, "#/year/" + year.id));
  if (sem)
    nav.append(
      icon("chevron-right"),
      link(sem.name, "#/year/" + year.id + "/sem/" + sem.id),
    );
  nav.lastChild.setAttribute("aria-current", "page");
}
async function render() {
  const token = ++version;
  const route = location.hash.slice(1) || "/";
  const match = /^\/year\/(\d+)(?:\/sem\/(\d+))?$/.exec(route);
  const [, yearId, semId] = match || [];
  const q = search.value.trim();
  const showNotes = Boolean(q || semId);
  const primary = $("#primary");
  primary.hidden = !ownerKey;
  primary.disabled = true;
  $("#hero").hidden = route !== "/" || Boolean(q);
  $("#sort-wrap").hidden = !showNotes;
  $("#section-title").textContent = q
    ? "Search results"
    : semId
      ? "Notes"
      : yearId
        ? "Semester folders"
        : "Year folders";
  $("#count").hidden = true;
  primary.replaceChildren(
    icon(semId ? "upload" : "plus"),
    document.createTextNode(
      semId ? "Upload Notes" : yearId ? "New Semester" : "New Year",
    ),
  );
  const skeleton = create("div", "skeleton");
  skeleton.setAttribute("aria-label", "Loading library");
  items.replaceChildren(skeleton);
  icons();
  try {
    if (route !== "/" && !match) throw Error("This folder link is invalid.");
    const params = new URLSearchParams({ q, sort: $("#sort").value });
    if (yearId) params.set("year", yearId);
    if (semId) params.set("semester", semId);
    const [folders, notes] = await Promise.all([
      yearId
        ? api("years/" + yearId + "/semesters")
        : showNotes
          ? null
          : api("years"),
      showNotes ? api("notes?" + params) : null,
    ]);
    if (token !== version) return;
    const year = folders?.year;
    const sem = semId && folders.semesters.find((s) => String(s.id) === semId);
    if (semId && !sem)
      throw Error("This semester no longer exists in this year.");
    state = { year, sem };
    breadcrumb(year, sem);
    document.title = (sem?.name || year?.name || "Library") + " · Notes Hub";
    primary.disabled = false;
    primary.onclick = newItem;
    const data = showNotes ? notes : year ? folders.semesters : folders;
    $("#count").textContent = data.length;
    $("#count").hidden = false;
    if (!data.length) {
      const noun = sem ? "notes" : year ? "semesters" : "years";
      const action = sem
        ? "Upload Notes"
        : year
          ? "Create semester folder"
          : "Create year folder";
      const desc = sem
        ? "Add lecture slides, readings, or handwritten notes."
        : year
          ? "Each semester holds notes for its subjects."
          : "Each year holds semester folders.";
      items.replaceChildren(
        q
          ? empty(
              "No matching notes",
              "Try another title or subject.",
              "Clear search",
              () => {
                search.value = "";
                render();
              },
              "x",
            )
          : empty(
              "No " + noun + " yet",
              ownerKey ? desc : "Published notes will appear here.",
              action,
              newItem,
              sem ? "upload" : "plus",
            ),
      );
    } else {
      const list = create("div", showNotes ? "notes" : "grid");
      list.append(
        ...data.map((item) =>
          showNotes ? noteRow(item, Boolean(q)) : folderCard(item, !year),
        ),
      );
      items.replaceChildren(list);
    }
  } catch (err) {
    if (token !== version) return;
    breadcrumb();
    items.replaceChildren(
      empty(
        "Library unavailable",
        err.message,
        route === "/" ? "Try again" : "Back to Home",
        () => {
          if (route === "/") render();
          else location.hash = "/";
        },
        "arrow-left",
      ),
    );
  }
  icons();
}
function input(label, name, value, required) {
  const el = create("label", "", label);
  const i = create("input");
  i.name = name;
  i.value = value || "";
  i.required = required;
  el.append(i);
  return el;
}
function modal(title, submit, fields, save, danger = false) {
  $("#dialog-title").textContent = title;
  $("#submit").textContent = submit;
  $("#submit").classList.toggle("destructive", danger);
  $("#fields").replaceChildren(...fields);
  $("#error").textContent = "";
  const opener = document.activeElement;
  dialog.onclose = () => {
    if (opener?.isConnected) opener.focus();
    else $("#primary").focus();
  };
  dialog.showModal();
  ($("#fields input") || $("#cancel")).focus();
  icons();
  $("#form").onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    $("#submit").disabled = true;
    $("#error").textContent = "";
    try {
      await save(new FormData($("#form")));
      dialog.close();
      await render();
      if (!document.activeElement || document.activeElement === document.body)
        $("#primary").focus();
    } catch (err) {
      $("#error").textContent = err.message;
    } finally {
      busy = false;
      $("#submit").disabled = false;
    }
  };
}
function edit(action, record, table) {
  const noun = { years: "year", semesters: "semester", notes: "note" }[table];
  if (action === "Delete") {
    const name = record.name || record.title;
    const counts =
      table === "years"
        ? labelCount(record.count, "semester") +
          " and " +
          labelCount(record.note_count, "note")
        : labelCount(record.count, "note");
    const description =
      "Delete “" +
      name +
      "”" +
      (table === "notes" ? "?" : " and its " + counts + "?") +
      " This cannot be undone.";
    modal(
      "Delete " + noun + "?",
      "Delete " + noun,
      [create("p", "", description)],
      async () => {
        await api(table + "/" + record.id, { method: "DELETE" });
        toast(table === "notes" ? "Note deleted" : "Folder deleted");
      },
      true,
    );
    return;
  }
  const rename = action === "Rename";
  modal(
    (rename ? "Rename " : "New ") + noun,
    rename ? "Save changes" : "Create folder",
    [
      input(
        (noun === "year" ? "Year" : "Semester") + " name",
        "name",
        record?.name,
        true,
      ),
    ],
    async (data) => {
      const endpoint = rename
        ? table + "/" + record.id
        : table === "years"
          ? "years"
          : "years/" + state.year.id + "/semesters";
      await api(endpoint, {
        method: rename ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: data.get("name") }),
      });
      toast(rename ? "Folder renamed" : "Folder created");
    },
  );
}
async function uploadDialog() {
  const semesterId = state.sem.id;
  let policy;
  try {
    policy = await rules;
  } catch {
    toast("Could not load upload settings. Reload to retry.");
    return;
  }
  const drop = create("label", "drop");
  const chooser = create("input");
  chooser.type = "file";
  chooser.accept = policy.extensions.map((x) => "." + x).join(",");
  chooser.setAttribute("aria-label", "Choose note file");
  const prompt = create(
    "span",
    "",
    "Drag & drop your file here or click to browse",
  );
  const hint = create(
    "small",
    "",
    "PDF, Office, TXT, ZIP, PNG or JPG · Up to 50 MB",
  );
  drop.append(icon("cloud-upload"), prompt, hint, chooser);
  const progress = create("progress");
  progress.max = 100;
  progress.hidden = true;
  progress.setAttribute("aria-label", "Upload progress");
  let file;
  function select(files) {
    if (busy) return;
    const f = files[0];
    if (!f) return;
    const valid =
      files.length === 1 &&
      policy.extensions.includes(f.name.split(".").pop().toLowerCase()) &&
      f.name.includes(".") &&
      f.size <= policy.maxBytes;
    file = valid ? f : null;
    $("#error").textContent = valid
      ? ""
      : "Choose one supported file, 50 MB or smaller.";
    prompt.textContent = valid
      ? f.name + " · " + size(f.size)
      : "Drag & drop your file here or click to browse";
  }
  chooser.onchange = () => select(chooser.files);
  drop.ondragover = (e) => {
    e.preventDefault();
    drop.classList.add("active");
  };
  drop.ondragleave = () => drop.classList.remove("active");
  drop.ondrop = (e) => {
    e.preventDefault();
    drop.classList.remove("active");
    select(e.dataTransfer.files);
  };
  modal(
    "Upload notes",
    "Upload note",
    [
      input("Title", "title", "", true),
      input("Subject (optional)", "subject", "", false),
      drop,
      progress,
    ],
    async (data) => {
      if (!file) throw Error("Choose a file to upload.");
      data.set("file", file);
      progress.hidden = false;
      progress.value = 0;
      try {
        const { direct } = await api("storage");
        const endpoint = "semesters/" + semesterId;
        const post = (route, body) => api(endpoint + route, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
        });
        const target = direct ? await post("/upload", { filename: file.name }) : null;
        await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open(direct ? "PUT" : "POST", target?.url || "/api/" + endpoint + "/notes");
          if (!direct) xhr.setRequestHeader("Authorization", "Bearer " + ownerKey);
          xhr.responseType = "json";
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) progress.value = (100 * e.loaded) / e.total;
          };
          xhr.onload = () =>
            xhr.status >= 200 && xhr.status < 300
              ? resolve()
              : reject(
                  Error(xhr.response?.error || "Upload failed. Try again."),
                );
          xhr.onerror = () =>
            reject(
              Error("Connection lost. Check your connection and try again."),
            );
          xhr.send(direct ? file : data);
        });
        if (direct) await post("/finish", {
          title: data.get("title"), subject: data.get("subject"), filename: file.name, pathname: target.pathname,
        });
      } finally {
        progress.hidden = true;
      }
      toast("Note uploaded");
    },
  );
}
const dismiss = () => {
  if (!busy) dialog.close();
};
$("#cancel").onclick = dismiss;
$("#close").onclick = dismiss;
dialog.oncancel = (e) => {
  if (busy) e.preventDefault();
};
dialog.onclick = (e) => {
  if (e.target !== dialog) return;
  const r = dialog.getBoundingClientRect();
  if (
    e.clientX < r.left ||
    e.clientX > r.right ||
    e.clientY < r.top ||
    e.clientY > r.bottom
  )
    dismiss();
};
search.oninput = () => {
  clearTimeout(timer);
  version++;
  timer = setTimeout(render, 140);
};
$("#sort").onchange = render;
window.onhashchange = () => {
  search.value = "";
  closeMenu();
  if (dialog.open) dialog.close();
  render();
};
render();

$("#owner").onclick = () => {
  if (ownerKey) {
    ownerKey = "";
    $("#owner").textContent = "Owner sign in";
    render();
    return;
  }
  const field = input("Owner key", "key", "", true);
  field.querySelector("input").type = "password";
  modal("Owner sign in", "Sign in", [field], async data => {
    const key = data.get("key").trim();
    await api("owner", { headers: { Authorization: "Bearer " + key } });
    ownerKey = key;
    $("#owner").textContent = "Sign out";
    await render();
  });
};
