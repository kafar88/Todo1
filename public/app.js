(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const listEl = $("todo-list");
  const queryListEl = $("query-list");
  const formEl = $("composer");
  const inputEl = $("new-todo");
  const dueInputEl = $("new-due");
  const newAccountEl = $("new-account");
  const newCategoryEl = $("new-category");
  const bannerEl = $("status-banner");
  const emptyEl = $("empty-state");
  const emptyTitleEl = $("empty-title");
  const emptySubEl = $("empty-sub");
  const footerEl = $("footer");
  const footerSummaryEl = $("footer-summary");
  const clearBtn = $("clear-completed");
  const progressFill = $("progress-fill");
  const progressBadge = $("progress-badge");
  const searchEl = $("search-input");
  const filterCategoryEl = $("filter-category");
  const filterAccountEl = $("filter-account");
  const sortEl = $("sort-select");
  const counts = {
    all: $("count-all"),
    active: $("count-active"),
    completed: $("count-completed"),
  };
  const filterBtns = Array.from(document.querySelectorAll(".filter-btn"));
  const tabBtns = Array.from(document.querySelectorAll(".tab-btn"));
  const dialog = $("editor-dialog");
  const editorForm = $("editor-form");
  const ed = {
    text: $("ed-text"), due: $("ed-due"), done: $("ed-done"),
    category: $("ed-category"), account: $("ed-account"), url: $("ed-url"),
    notes: $("ed-notes"), subtasks: $("ed-subtasks"), newSubtask: $("ed-new-subtask"),
    photoFile: $("ed-photo-file"), photoPreview: $("ed-photo-preview"),
    photoImg: $("ed-photo-img"), removePhoto: $("ed-remove-photo"),
    save: $("ed-save"), cancel: $("ed-cancel"), close: $("editor-close"), delete: $("ed-delete"),
    title: $("editor-title"),
  };

  const API_QUERY = location.search || "";
  let todos = [];
  let loaded = false;
  let pending = 0;
  let filter = "all";
  let search = "";
  let filterCategory = "";
  let filterAccount = "";
  let sortBy = "created";
  let currentView = "tasks";
  let expandedSubtasks = new Set();
  let queryResult = null;
  let queryParams = null;
  let editingId = null;
  let editorSubtasks = [];
  let editorPhotoName = "";
  let editorPhotoData = "";
  let editorPhotoCleared = false;

  function showError(message) {
    bannerEl.textContent = message;
    bannerEl.hidden = false;
  }
  function clearError() {
    bannerEl.hidden = true;
    bannerEl.textContent = "";
  }

  async function api(path, options) {
    pending += 1;
    try {
      const sep = path.includes("?") ? "&" : "?";
      const url = "/api" + path + (API_QUERY ? sep + API_QUERY.slice(1) : "");
      const res = await fetch(url, Object.assign({
        headers: { "Content-Type": "application/json" },
      }, options || {}));
      let data = {};
      try { data = await res.json(); } catch (err) { /* non-JSON response */ }
      if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ")");
      clearError();
      return data;
    } catch (err) {
      showError("Could not reach the SQLite server: " + err.message + ". Changes may not be saved.");
      throw err;
    } finally {
      pending -= 1;
    }
  }

  function uploadUrl(filename) {
    return "./uploads/" + encodeURIComponent(filename) + API_QUERY;
  }

  function isoDate(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  }
  function todayIso() { return isoDate(new Date()); }
  function monthBounds(offset) {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth() + offset, 1);
  }

  function dueInfo(iso, done) {
    if (!iso) return null;
    const today = todayIso();
    const [ty, tm, td] = today.split("-").map(Number);
    const [y, m, d] = iso.split("-").map(Number);
    const diff = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86400000);
    const short = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" })
      .format(new Date(Date.UTC(y, m - 1, d)));
    if (!done && diff < 0) return { text: "Overdue · " + short, cls: "overdue" };
    if (!done && diff === 0) return { text: "Due today", cls: "today" };
    if (!done && diff === 1) return { text: "Due tomorrow", cls: "" };
    return { text: "Due " + short, cls: "" };
  }

  function svgIcon(paths, size) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size || 18));
    svg.setAttribute("height", String(size || 18));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    paths.forEach((d) => {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    });
    return svg;
  }

  function chip(text, cls) {
    const el = document.createElement("span");
    el.className = "chip" + (cls ? " " + cls : "");
    el.textContent = text;
    return el;
  }

  function createTodoCard(todo) {
    const li = document.createElement("li");
    li.className = "todo-item" + (todo.done ? " done" : "");
    li.dataset.id = todo.id;

    const check = document.createElement("button");
    check.type = "button";
    check.className = "check-btn";
    check.dataset.action = "toggle";
    check.setAttribute("aria-label", (todo.done ? "Mark active: " : "Complete: ") + todo.text);
    check.setAttribute("aria-pressed", String(todo.done));
    check.appendChild(svgIcon(["M5 13l4 4L19 7"], 16));

    const body = document.createElement("div");
    body.className = "todo-body";

    const text = document.createElement("span");
    text.className = "todo-text";
    text.textContent = todo.text;
    text.title = "Click to edit details";
    text.dataset.action = "edit";
    body.appendChild(text);

    const row = document.createElement("div");
    row.className = "badge-row";
    const info = dueInfo(todo.dueDate, todo.done);
    if (info) row.appendChild(chip(info.text, "due-badge " + info.cls));
    if (todo.category) row.appendChild(chip("◈ " + todo.category, "category"));
    if (todo.account) row.appendChild(chip("◎ " + todo.account, "account"));
    if (todo.subtasks && todo.subtasks.length) {
      const doneSubs = todo.subtasks.filter((s) => s.done).length;
      const subBtn = document.createElement("button");
      subBtn.type = "button";
      subBtn.className = "subtask-summary";
      subBtn.dataset.action = "toggle-subtasks";
      subBtn.textContent = "☑ " + doneSubs + "/" + todo.subtasks.length + " subtasks";
      row.appendChild(subBtn);
    }
    if (row.childNodes.length) body.appendChild(row);

    if (todo.subtasks && todo.subtasks.length && expandedSubtasks.has(todo.id)) {
      const ul = document.createElement("ul");
      ul.className = "subtask-checklist";
      todo.subtasks.forEach((s) => {
        const sli = document.createElement("li");
        if (s.done) sli.className = "done";
        const label = document.createElement("label");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = Boolean(s.done);
        cb.dataset.action = "subtask-toggle";
        cb.dataset.subid = s.id;
        const span = document.createElement("span");
        span.textContent = s.text;
        label.append(cb, span);
        sli.appendChild(label);
        ul.appendChild(sli);
      });
      body.appendChild(ul);
    }

    if (todo.url) {
      const link = document.createElement("a");
      link.className = "meta-link";
      link.href = todo.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "↗ " + todo.url.replace(/^https?:\/\//, "");
      body.appendChild(link);
    }

    if (todo.photo) {
      const wrap = document.createElement("div");
      wrap.className = "todo-photo";
      const img = document.createElement("img");
      img.src = uploadUrl(todo.photo);
      img.alt = "Photo for " + todo.text;
      img.loading = "lazy";
      wrap.appendChild(img);
      body.appendChild(wrap);
    }

    if (todo.notes) {
      const notes = document.createElement("p");
      notes.className = "notes-preview";
      notes.textContent = todo.notes;
      body.appendChild(notes);
    }

    const actions = document.createElement("div");
    actions.className = "todo-actions";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "icon-btn";
    editBtn.dataset.action = "edit";
    editBtn.setAttribute("aria-label", "Edit: " + todo.text);
    editBtn.appendChild(svgIcon(["M12 20h9", "M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"], 16));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "icon-btn delete";
    delBtn.dataset.action = "delete";
    delBtn.setAttribute("aria-label", "Delete: " + todo.text);
    delBtn.appendChild(svgIcon(["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"], 16));
    actions.append(editBtn, delBtn);

    li.append(check, body, actions);
    return li;
  }

  function renderMetaOptions() {
    const categories = Array.from(new Set(todos.map((t) => t.category).filter(Boolean))).sort();
    const accounts = Array.from(new Set(todos.map((t) => t.account).filter(Boolean))).sort();
    const catList = $("category-options");
    const accList = $("account-options");
    catList.replaceChildren(...categories.map((v) => new Option(v, v)));
    accList.replaceChildren(...accounts.map((v) => new Option(v, v)));

    const selCat = filterCategoryEl.value;
    const selAcc = filterAccountEl.value;
    filterCategoryEl.replaceChildren(new Option("All categories", ""), ...categories.map((v) => new Option(v, v)));
    filterCategoryEl.value = categories.includes(selCat) ? selCat : "";
    filterCategory = filterCategoryEl.value;

    filterAccountEl.replaceChildren(new Option("All accounts", ""), ...accounts.map((v) => new Option(v, v)));
    filterAccountEl.value = accounts.includes(selAcc) ? selAcc : "";
    filterAccount = filterAccountEl.value;

    const qAcc = $("q-account");
    const qSel = qAcc.value;
    const queryAccounts = accounts.slice();
    if (qSel && qSel !== "__all__" && !queryAccounts.includes(qSel)) queryAccounts.push(qSel);
    qAcc.replaceChildren(new Option("All accounts", "__all__"), ...queryAccounts.map((v) => new Option(v, v)));
    qAcc.value = qSel && queryAccounts.includes(qSel) ? qSel : "__all__";
  }

  function matchesScope(t) {
    if (filterCategory && t.category !== filterCategory) return false;
    if (filterAccount && t.account !== filterAccount) return false;
    if (search) {
      const hay = [t.text, t.category, t.account, t.url, t.notes]
        .concat((t.subtasks || []).map((s) => s.text)).join(" ").toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  }

  function sortTodos(list) {
    const copy = list.slice();
    if (sortBy === "due") {
      copy.sort((a, b) => (a.dueDate || "9999-99-99").localeCompare(b.dueDate || "9999-99-99") || b.createdAt - a.createdAt);
    } else if (sortBy === "account") {
      copy.sort((a, b) => (a.account || "").localeCompare(b.account || "") || b.createdAt - a.createdAt);
    } else if (sortBy === "text") {
      copy.sort((a, b) => a.text.localeCompare(b.text));
    } else {
      copy.sort((a, b) => b.createdAt - a.createdAt);
    }
    return copy;
  }

  function render() {
    const scoped = todos.filter(matchesScope);
    const doneCount = scoped.filter((t) => t.done).length;
    const activeCount = scoped.length - doneCount;
    const visible = sortTodos(scoped.filter((t) =>
      filter === "active" ? !t.done : filter === "completed" ? t.done : true
    ));

    counts.all.textContent = String(scoped.length);
    counts.active.textContent = String(activeCount);
    counts.completed.textContent = String(doneCount);
    const allDone = todos.filter((t) => t.done).length;
    progressBadge.textContent = allDone + " / " + todos.length;
    progressFill.style.width = todos.length ? (allDone / todos.length) * 100 + "%" : "0%";

    filterBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.filter === filter);
      btn.setAttribute("aria-pressed", String(btn.dataset.filter === filter));
    });

    listEl.replaceChildren(...visible.map(createTodoCard));
    emptyEl.hidden = visible.length > 0;
    if (visible.length === 0) {
      if (!loaded) {
        emptyTitleEl.textContent = "Loading...";
        emptySubEl.textContent = "Reading your todos from SQLite.";
      } else if (todos.length === 0) {
        emptyTitleEl.textContent = "Nothing here yet";
        emptySubEl.textContent = "Add your first task above, or use Details for all fields.";
      } else {
        emptyTitleEl.textContent = "No matching tasks";
        emptySubEl.textContent = "Try changing the status filter, search, category or account.";
      }
    }
    footerEl.hidden = todos.length === 0;
    footerSummaryEl.textContent = activeCount + (activeCount === 1 ? " task left" : " tasks left");
    clearBtn.hidden = doneCount === 0;
  }

  function renderQueryResults() {
    const resultsEl = $("query-results");
    if (!queryResult) { resultsEl.hidden = true; return; }
    resultsEl.hidden = false;
    const t = queryResult.totals;
    const stats = [
      { value: t.tasks, label: "Tasks", cls: "" },
      { value: t.done, label: "Done", cls: "done" },
      { value: t.active, label: "Active", cls: "" },
      { value: t.overdue, label: "Overdue", cls: "overdue" },
      { value: t.subtasksDone + "/" + t.subtasksTotal, label: "Subtasks", cls: "" },
    ];
    const grid = $("stat-grid");
    grid.replaceChildren(...stats.map((s) => {
      const card = document.createElement("div");
      card.className = "stat-card " + s.cls;
      const v = document.createElement("span"); v.className = "stat-value"; v.textContent = String(s.value);
      const l = document.createElement("span"); l.className = "stat-label"; l.textContent = s.label;
      card.append(v, l);
      return card;
    }));

    const tbody = $("report-table").querySelector("tbody");
    tbody.replaceChildren();
    queryResult.byAccount.forEach((row) => {
      const tr = document.createElement("tr");
      [row.account, row.tasks, row.done, row.active, row.overdue, row.subtasksDone + "/" + row.subtasksTotal]
        .forEach((val) => { const td = document.createElement("td"); td.textContent = String(val); tr.appendChild(td); });
      tbody.appendChild(tr);
    });
    if (!queryResult.byAccount.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.textContent = "No accounts in this range";
      td.style.color = "var(--muted)";
      tr.appendChild(td);
      tbody.appendChild(tr);
    }

    $("query-count").textContent = "(" + queryResult.todos.length + ")";
    queryListEl.replaceChildren(...queryResult.todos.map(createTodoCard));
    $("query-empty").hidden = queryResult.todos.length > 0;
  }

  async function runQuery() {
    const f = $("q-from").value;
    const to = $("q-to").value;
    if (!f || !to) return;
    if (f > to) { showError("From date must be on or before To date."); return; }
    const params = new URLSearchParams();
    params.set("from", f);
    params.set("to", to);
    params.set("account", $("q-account").value || "__all__");
    params.set("dateField", $("q-date-field").value);
    params.set("includeUndated", $("q-undated").checked ? "1" : "0");
    queryParams = params.toString();
    try {
      queryResult = await api("/query/accounts?" + queryParams);
      renderQueryResults();
    } catch (err) {
      /* error banner shown */
    }
  }

  function csvCell(v) {
    const s = String(v == null ? "" : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function exportCsv() {
    if (!queryResult) return;
    const headers = ["Task", "Due date", "Done", "Category", "Account", "URL", "Subtasks", "Notes", "Created", "Photo"];
    const rows = queryResult.todos.map((t) => [
      t.text, t.dueDate || "", t.done ? "yes" : "no", t.category, t.account, t.url,
      (t.subtasks || []).map((s) => (s.done ? "[x] " : "[ ] ") + s.text).join(" | "),
      t.notes, new Date(t.createdAt).toISOString(), t.photo,
    ]);
    const csv = "\uFEFF" + [headers].concat(rows).map((r) => r.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "todo-account-query-" + queryResult.from + "-to-" + queryResult.to + ".csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- Editor dialog ----------
  function renderEditorSubtasks() {
    ed.subtasks.replaceChildren();
    editorSubtasks.forEach((s, idx) => {
      const li = document.createElement("li");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(s.done);
      cb.dataset.index = String(idx);
      cb.addEventListener("change", () => { editorSubtasks[idx].done = cb.checked; });
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "text-input";
      inp.maxLength = 200;
      inp.value = s.text;
      inp.placeholder = "Subtask description";
      inp.addEventListener("input", () => { editorSubtasks[idx].text = inp.value; });
      const del = document.createElement("button");
      del.type = "button";
      del.className = "icon-btn delete";
      del.setAttribute("aria-label", "Remove subtask");
      del.appendChild(svgIcon(["M18 6L6 18", "M6 6l12 12"], 15));
      del.addEventListener("click", () => { editorSubtasks.splice(idx, 1); renderEditorSubtasks(); });
      li.append(cb, inp, del);
      ed.subtasks.appendChild(li);
    });
  }

  function updatePhotoPreview() {
    const src = editorPhotoData || (editorPhotoName ? uploadUrl(editorPhotoName) : "");
    if (!src) {
      ed.photoPreview.hidden = true;
      ed.photoImg.removeAttribute("src");
      return;
    }
    ed.photoImg.src = src;
    ed.photoPreview.hidden = false;
  }

  function addEditorSubtask() {
    const text = ed.newSubtask.value.trim();
    if (!text) return;
    if (editorSubtasks.length >= 100) return;
    editorSubtasks.push({ id: crypto.randomUUID ? crypto.randomUUID() : "s" + Date.now() + Math.random(), text, done: false });
    ed.newSubtask.value = "";
    renderEditorSubtasks();
    ed.newSubtask.focus();
  }

  function openEditor(todo) {
    editingId = todo ? todo.id : null;
    ed.title.textContent = todo ? "Edit task" : "Add task with details";
    ed.text.value = todo ? todo.text : inputEl.value.trim();
    ed.due.value = todo ? (todo.dueDate || "") : dueInputEl.value;
    ed.done.checked = todo ? Boolean(todo.done) : false;
    ed.category.value = todo ? (todo.category || "") : newCategoryEl.value.trim();
    ed.account.value = todo ? (todo.account || "") : newAccountEl.value.trim();
    ed.url.value = todo ? (todo.url || "") : "";
    ed.notes.value = todo ? (todo.notes || "") : "";
    editorSubtasks = todo ? (todo.subtasks || []).map((s) => Object.assign({}, s)) : [];
    editorPhotoName = todo ? (todo.photo || "") : "";
    editorPhotoData = "";
    editorPhotoCleared = false;
    ed.photoFile.value = "";
    ed.newSubtask.value = "";
    ed.delete.hidden = !todo;
    renderEditorSubtasks();
    updatePhotoPreview();
    dialog.showModal();
    ed.text.focus();
  }

  function closeEditor() {
    if (dialog.open) dialog.close();
    editingId = null;
  }

  async function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Could not read image"));
      reader.readAsDataURL(file);
    });
  }

  async function preparePhoto(file) {
    if (!file || !file.type.startsWith("image/")) throw new Error("Please choose an image file");
    const raw = await fileToDataUrl(file);
    if ((file.type === "image/gif" || file.type === "image/png") && file.size <= 1024 * 1024) return raw;
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image"));
      el.src = raw;
    });
    const maxDim = 1200;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL("image/jpeg", 0.82);
    if (out.length > 5.2 * 1024 * 1024) throw new Error("Image is too large after compression");
    return out;
  }

  async function saveEditor() {
    const text = ed.text.value.trim();
    if (!text) { ed.text.focus(); return; }
    ed.save.disabled = true;
    const payload = {
      text,
      dueDate: ed.due.value || null,
      done: ed.done.checked,
      category: ed.category.value.trim(),
      account: ed.account.value.trim(),
      url: ed.url.value.trim() || null,
      notes: ed.notes.value.trim(),
      subtasks: editorSubtasks.map((s) => ({ id: s.id, text: s.text.trim(), done: Boolean(s.done) })).filter((s) => s.text),
    };
    if (editorPhotoData) payload.photo = editorPhotoData;
    else if (editorPhotoCleared) payload.photo = "";
    try {
      let data;
      if (editingId) {
        data = await api("/todos/" + encodeURIComponent(editingId), {
          method: "PATCH", body: JSON.stringify(payload),
        });
      } else {
        data = await api("/todos", { method: "POST", body: JSON.stringify(payload) });
      }
      replaceTodo(data.todo);
      if (!editingId) {
        inputEl.value = "";
        dueInputEl.value = "";
        newAccountEl.value = "";
        newCategoryEl.value = "";
        if (filter === "completed") filter = "all";
      }
      closeEditor();
      renderMetaOptions();
      render();
      if (queryResult) await runQuery();
    } catch (err) {
      showError("Save failed: " + err.message);
    } finally {
      ed.save.disabled = false;
    }
  }

  // ---------- Data sync & mutations ----------
  async function refresh() {
    try {
      const data = await api("/todos");
      todos = Array.isArray(data.todos) ? data.todos : [];
      loaded = true;
      renderMetaOptions();
      render();
      if (queryResult) await runQuery();
    } catch (err) {
      loaded = true;
      render();
    }
  }

  function replaceTodo(todo) {
    const idx = todos.findIndex((t) => t.id === todo.id);
    if (idx >= 0) todos[idx] = todo;
    else todos.unshift(todo);
    render();
  }

  async function patchTodo(id, payload) {
    const data = await api("/todos/" + encodeURIComponent(id), {
      method: "PATCH", body: JSON.stringify(payload),
    });
    replaceTodo(data.todo);
    renderMetaOptions();
    if (queryResult) await runQuery();
  }

  formEl.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = inputEl.value.trim();
    if (!text) return;
    const btn = formEl.querySelector(".add-btn");
    btn.disabled = true;
    try {
      const data = await api("/todos", {
        method: "POST",
        body: JSON.stringify({
          text,
          dueDate: dueInputEl.value || null,
          category: newCategoryEl.value.trim(),
          account: newAccountEl.value.trim(),
        }),
      });
      replaceTodo(data.todo);
      inputEl.value = "";
      dueInputEl.value = "";
      newAccountEl.value = "";
      newCategoryEl.value = "";
      if (filter === "completed") filter = "all";
      renderMetaOptions();
      if (queryResult) await runQuery();
      inputEl.focus();
    } catch (err) { /* handled */ } finally { btn.disabled = false; }
  });

  function handleCardAction(e) {
    const list = e.target.closest(".todo-list");
    if (!list) return null;
    const item = e.target.closest(".todo-item");
    if (!item) return null;
    const actionEl = e.target.closest("[data-action]");
    const action = actionEl && actionEl.dataset.action;
    const id = item.dataset.id;
    const todo = todos.find((t) => t.id === id);
    return { actionEl, action, id, todo };
  }

  async function onListClick(e) {
    const ctx = handleCardAction(e);
    if (!ctx || !ctx.todo) return;
    const { actionEl, action, id, todo } = ctx;
    if (!action) return;

    if (action === "toggle") {
      try { await patchTodo(id, { done: !todo.done }); } catch (err) { /* handled */ }
    } else if (action === "toggle-subtasks") {
      if (expandedSubtasks.has(id)) expandedSubtasks.delete(id);
      else expandedSubtasks.add(id);
      render();
      if (queryResult) renderQueryResults();
    } else if (action === "edit") {
      openEditor(todo);
    } else if (action === "delete") {
      if (!window.confirm("Delete \"" + todo.text + "\"?")) return;
      try {
        await api("/todos/" + encodeURIComponent(id), { method: "DELETE" });
        todos = todos.filter((t) => t.id !== id);
        expandedSubtasks.delete(id);
        renderMetaOptions();
        render();
        if (queryResult) await runQuery();
      } catch (err) { /* handled */ }
    }
  }

  async function onListChange(e) {
    const ctx = handleCardAction(e);
    if (!ctx || !ctx.todo || ctx.action !== "subtask-toggle") return;
    const subId = ctx.actionEl.dataset.subid;
    const next = (ctx.todo.subtasks || []).map((s) =>
      s.id === subId ? Object.assign({}, s, { done: !s.done }) : s
    );
    try { await patchTodo(ctx.id, { subtasks: next }); } catch (err) { /* handled */ }
  }

  listEl.addEventListener("click", onListClick);
  queryListEl.addEventListener("click", onListClick);
  listEl.addEventListener("change", onListChange);
  queryListEl.addEventListener("change", onListChange);

  // ---------- Filters & tabs ----------
  filterBtns.forEach((btn) => btn.addEventListener("click", () => { filter = btn.dataset.filter; render(); }));
  searchEl.addEventListener("input", () => { search = searchEl.value.trim().toLowerCase(); render(); });
  filterCategoryEl.addEventListener("change", () => { filterCategory = filterCategoryEl.value; render(); });
  filterAccountEl.addEventListener("change", () => { filterAccount = filterAccountEl.value; render(); });
  sortEl.addEventListener("change", () => { sortBy = sortEl.value; render(); });

  clearBtn.addEventListener("click", async () => {
    const done = todos.filter((t) => t.done);
    if (!done.length) return;
    if (!window.confirm("Delete " + done.length + " completed task(s)?")) return;
    for (const todo of done) {
      try { await api("/todos/" + encodeURIComponent(todo.id), { method: "DELETE" }); }
      catch (err) { return; }
    }
    await refresh();
  });

  tabBtns.forEach((btn) => btn.addEventListener("click", () => {
    currentView = btn.dataset.view;
    tabBtns.forEach((b) => {
      const active = b.dataset.view === currentView;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    $("view-tasks").hidden = currentView !== "tasks";
    $("view-query").hidden = currentView !== "query";
    if (currentView === "query" && !queryResult) runQuery();
  }));

  // ---------- Query form ----------
  $("query-form").addEventListener("submit", (e) => { e.preventDefault(); runQuery(); });
  ["q-account", "q-date-field", "q-undated", "q-from", "q-to"].forEach((id) => {
    $(id).addEventListener("change", () => { if ($("q-from").value && $("q-to").value) runQuery(); });
  });
  $("q-reset").addEventListener("click", () => {
    const start = monthBounds(0);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    $("q-from").value = isoDate(start);
    $("q-to").value = isoDate(end);
    $("q-account").value = "__all__";
    $("q-date-field").value = "dueDate";
    $("q-undated").checked = false;
    runQuery();
  });
  $("export-csv").addEventListener("click", exportCsv);

  // ---------- Editor events ----------
  $("open-full-add").addEventListener("click", () => openEditor(null));
  ed.close.addEventListener("click", closeEditor);
  ed.cancel.addEventListener("click", closeEditor);
  ed.save.addEventListener("click", saveEditor);
  ed.delete.addEventListener("click", async () => {
    const todo = todos.find((t) => t.id === editingId);
    if (!todo || !window.confirm("Delete \"" + todo.text + "\"?")) return;
    try {
      await api("/todos/" + encodeURIComponent(todo.id), { method: "DELETE" });
      todos = todos.filter((t) => t.id !== todo.id);
      closeEditor();
      renderMetaOptions();
      render();
      if (queryResult) await runQuery();
    } catch (err) { /* handled */ }
  });
  editorForm.addEventListener("submit", (e) => { e.preventDefault(); saveEditor(); });
  $("ed-add-subtask").addEventListener("click", addEditorSubtask);
  ed.newSubtask.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addEditorSubtask(); }
  });
  ed.removePhoto.addEventListener("click", () => {
    editorPhotoData = "";
    editorPhotoName = "";
    editorPhotoCleared = true;
    ed.photoFile.value = "";
    updatePhotoPreview();
  });
  ed.photoFile.addEventListener("change", async () => {
    const file = ed.photoFile.files && ed.photoFile.files[0];
    if (!file) return;
    try {
      editorPhotoData = await preparePhoto(file);
      editorPhotoName = "";
      editorPhotoCleared = false;
      updatePhotoPreview();
      clearError();
    } catch (err) {
      showError("Photo error: " + err.message);
      ed.photoFile.value = "";
    }
  });

  // ---------- Init & polling ----------
  const start = monthBounds(0);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
  $("q-from").value = isoDate(start);
  $("q-to").value = isoDate(end);
  $("today").textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "long", month: "long", day: "numeric",
  }).format(new Date());
  ["new-due", "ed-due", "q-from", "q-to"].forEach((id) => {
    $(id).min = "2000-01-01";
    $(id).max = "2099-12-31";
  });

  render();
  refresh();

  setInterval(() => {
    if (document.visibilityState === "visible" && !dialog.open && pending === 0) refresh();
  }, 15000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !dialog.open && pending === 0) refresh();
  });
  window.addEventListener("online", () => { if (!dialog.open && pending === 0) refresh(); });

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
})();
