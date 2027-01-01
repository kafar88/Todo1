(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const API_QUERY = location.search || "";
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  const listEl = $("todo-list");
  const queryListEl = $("query-list");
  const summaryListEl = $("summary-list");
  const archivedListEl = $("archived-list");
  const upcomingBody = $("upcoming-body");
  const bannerEl = $("status-banner");
  const formEl = $("composer");
  const inputEl = $("new-todo");
  const subtaskInputEl = $("new-subtask");
  const pendingEl = $("pending-subtasks");
  const dueInputEl = $("new-due");
  const newAccountEl = $("new-account");
  const newCategoryEl = $("new-category");
  const searchEl = $("search-input");
  const filterCategoryEl = $("filter-category");
  const filterAccountEl = $("filter-account");
  const sortEl = $("sort-select");
  const emptyEl = $("empty-state");
  const emptyTitleEl = $("empty-title");
  const emptySubEl = $("empty-sub");
  const footerEl = $("footer");
  const footerSummaryEl = $("footer-summary");
  const clearBtn = $("clear-completed");
  const progressFill = $("progress-fill");
  const progressBadge = $("progress-badge");
  const counts = { all: $("count-all"), active: $("count-active"), completed: $("count-completed") };
  const filterBtns = Array.from(document.querySelectorAll(".filter-btn"));
  const tabBtns = Array.from(document.querySelectorAll(".tab-btn"));
  const modeBtns = Array.from(document.querySelectorAll(".mode-btn"));
  const dialog = $("editor-dialog");
  const ed = {
    text: $("ed-text"), due: $("ed-due"), done: $("ed-done"),
    category: $("ed-category"), account: $("ed-account"), url: $("ed-url"),
    notes: $("ed-notes"), subtasks: $("ed-subtasks"), newSubtask: $("ed-new-subtask"),
    save: $("ed-save"), cancel: $("ed-cancel"), close: $("editor-close"), delete: $("ed-delete"),
    title: $("editor-title"),
  };

  let todos = [];
  let archivedTodos = [];
  let meta = { categories: [], accounts: [], categoryItems: [], accountItems: [], archivedCount: 0, activeCount: 0 };
  let loaded = false;
  let pending = 0;
  let filter = "all";
  let search = "";
  let filterCategory = "";
  let filterAccount = "";
  let sortBy = "created";
  let currentView = "tasks";
  let expandedSubtasks = new Set();
  let pendingSubtasks = [];
  let queryResult = null;
  let summaryData = null;
  let summaryMode = "week";
  let summaryOffset = 0;
  let editingId = null;
  let editorSubtasks = [];
  let voiceLang = localStorage.getItem("just-do-it-voice-lang") || "en-US";
  let activeRecognition = null;
  let activeMicBtn = null;

  function showError(message) {
    bannerEl.textContent = message;
    bannerEl.hidden = false;
  }
  function clearError() {
    bannerEl.hidden = true;
    bannerEl.textContent = "";
  }
  function toast(message) {
    showError(message);
    setTimeout(() => { if (bannerEl.textContent === message) clearError(); }, 4000);
  }

  async function api(path, options) {
    pending += 1;
    try {
      const sep = path.includes("?") ? "&" : "?";
      const url = "/api" + path + (API_QUERY ? sep + API_QUERY.slice(1) : "");
      const res = await fetch(url, Object.assign({ headers: { "Content-Type": "application/json" } }, options || {}));
      let data = {};
      try { data = await res.json(); } catch (err) { /* non-JSON */ }
      if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ")");
      clearError();
      return data;
    } catch (err) {
      showError("Server error: " + err.message + ". Changes may not be saved.");
      throw err;
    } finally {
      pending -= 1;
    }
  }

  function isoDate(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
  }
  function todayIso() { return isoDate(new Date()); }

  function weekBounds(offset) {
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + offset * 7);
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    return { from: isoDate(monday), to: isoDate(sunday) };
  }
  function monthBounds(offset) {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    return { from: isoDate(start), to: isoDate(end) };
  }
  function periodBounds() { return summaryMode === "week" ? weekBounds(summaryOffset) : monthBounds(summaryOffset); }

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

  function categoryIndex(name) {
    let h = 0;
    const s = name || "Uncategorized";
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 8;
  }
  function colorVars(name) {
    const idx = categoryIndex(name);
    return { color: "var(--cat-" + idx + ")", bg: "var(--cat-" + idx + "-bg)" };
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

  function chip(text, cls, extraVars) {
    const el = document.createElement("span");
    el.className = "chip" + (cls ? " " + cls : "");
    el.textContent = text;
    if (extraVars) {
      el.style.setProperty("--chip-color", extraVars.color);
      el.style.setProperty("--chip-bg", extraVars.bg);
    }
    return el;
  }

  function iconButton(action, label, paths, extraClass) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "icon-btn" + (extraClass ? " " + extraClass : "");
    btn.dataset.action = action;
    btn.setAttribute("aria-label", label);
    btn.appendChild(svgIcon(paths, 16));
    return btn;
  }

  function createTodoCard(todo, archivedView) {
    const li = document.createElement("li");
    li.className = "todo-item" + (todo.done ? " done" : "");
    li.dataset.id = todo.id;
    const cv = colorVars(todo.category);
    li.style.setProperty("--card-color", cv.color);

    const check = document.createElement("button");
    check.type = "button";
    check.className = "check-btn";
    check.dataset.action = archivedView ? "restore" : "toggle";
    check.setAttribute("aria-label", (archivedView ? "Restore: " : (todo.done ? "Mark active: " : "Complete: ")) + todo.text);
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
    if (todo.category) row.appendChild(chip("◈ " + todo.category, "category", cv));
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
    if (todo.notes) {
      const notes = document.createElement("p");
      notes.className = "notes-preview";
      notes.textContent = todo.notes;
      body.appendChild(notes);
    }

    const actions = document.createElement("div");
    actions.className = "todo-actions";
    if (archivedView) {
      actions.appendChild(iconButton("restore", "Restore: " + todo.text, ["M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8", "M3 3v5h5"], "restore"));
    } else if (todo.done) {
      actions.appendChild(iconButton("archive", "Archive: " + todo.text, ["M21 8v13H3V8", "M1 3h22v5H1z", "M10 12h4"], "archive"));
    }
    actions.appendChild(iconButton("edit", "Edit: " + todo.text, ["M12 20h9", "M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"]));
    actions.appendChild(iconButton("delete", (archivedView ? "Delete permanently: " : "Delete: ") + todo.text, ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"], "delete"));

    li.append(check, body, actions);
    return li;
  }

  function renderUpcoming() {
    const today = todayIso();
    const upcoming = todos.filter((t) => !t.done && t.dueDate && t.dueDate >= today);
    upcoming.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.text.localeCompare(b.text));
    $("upcoming-count").textContent = "(" + upcoming.length + ")";

    const groups = new Map();
    for (const t of upcoming) {
      const key = t.category || "Uncategorized";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }
    const frag = document.createDocumentFragment();
    if (!groups.size) {
      const p = document.createElement("p");
      p.className = "upcoming-none";
      p.textContent = "No upcoming tasks with a due date from today onward.";
      frag.appendChild(p);
    }
    Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0])).forEach(([cat, items]) => {
      const cv = colorVars(cat);
      const box = document.createElement("div");
      box.className = "upcoming-group";
      box.style.setProperty("--group-color", cv.color);
      box.style.setProperty("--group-bg", cv.bg);
      const head = document.createElement("div");
      head.className = "upcoming-group-head";
      const title = document.createElement("span");
      title.textContent = "◈ " + cat;
      const count = document.createElement("span");
      count.textContent = items.length + (items.length === 1 ? " task" : " tasks");
      head.append(title, count);
      const ul = document.createElement("ul");
      ul.className = "upcoming-group-items";
      items.forEach((t) => {
        const liEl = document.createElement("li");
        const mk = document.createElement("button");
        mk.type = "button";
        mk.className = "mini-check";
        mk.dataset.action = "toggle";
        mk.dataset.id = t.id;
        mk.setAttribute("aria-label", "Complete: " + t.text);
        const name = document.createElement("span");
        name.className = "up-title";
        name.dataset.action = "edit";
        name.dataset.id = t.id;
        name.textContent = t.text;
        const due = document.createElement("span");
        due.className = "due-badge" + (dueInfo(t.dueDate, false).cls ? " " + dueInfo(t.dueDate, false).cls : "");
        due.textContent = dueInfo(t.dueDate, false).text;
        liEl.append(mk, name, due);
        ul.appendChild(liEl);
      });
      box.append(head, ul);
      frag.appendChild(box);
    });
    upcomingBody.replaceChildren(frag);
  }

  function renderMetaOptions() {
    const categoryList = $("category-options");
    const accountList = $("account-options");
    categoryList.replaceChildren(...meta.categories.map((v) => new Option(v, v)));
    accountList.replaceChildren(...meta.accounts.map((v) => new Option(v, v)));

    const selCat = filterCategoryEl.value;
    const selAcc = filterAccountEl.value;
    filterCategoryEl.replaceChildren(new Option("All categories", ""), ...meta.categories.map((v) => new Option(v, v)));
    filterCategoryEl.value = meta.categories.includes(selCat) ? selCat : "";
    filterCategory = filterCategoryEl.value;
    filterAccountEl.replaceChildren(new Option("All accounts", ""), ...meta.accounts.map((v) => new Option(v, v)));
    filterAccountEl.value = meta.accounts.includes(selAcc) ? selAcc : "";
    filterAccount = filterAccountEl.value;

    const qAcc = $("q-account");
    const qSel = qAcc.value;
    const qAccounts = meta.accounts.slice();
    if (qSel && qSel !== "__all__" && !qAccounts.includes(qSel)) qAccounts.push(qSel);
    qAcc.replaceChildren(new Option("All accounts", "__all__"), ...qAccounts.map((v) => new Option(v, v)));
    qAcc.value = qSel && qAccounts.includes(qSel) ? qSel : "__all__";
    $("tab-archived-count").textContent = String(meta.archivedCount);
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
    if (sortBy === "due") copy.sort((a, b) => (a.dueDate || "9999-99-99").localeCompare(b.dueDate || "9999-99-99") || b.createdAt - a.createdAt);
    else if (sortBy === "account") copy.sort((a, b) => (a.account || "").localeCompare(b.account || "") || b.createdAt - a.createdAt);
    else if (sortBy === "text") copy.sort((a, b) => a.text.localeCompare(b.text));
    else copy.sort((a, b) => b.createdAt - a.createdAt);
    return copy;
  }

  function renderStats(grid, totals) {
    const stats = [
      { value: totals.tasks, label: "Tasks", cls: "" },
      { value: totals.done, label: "Done", cls: "done" },
      { value: totals.active, label: "Active", cls: "" },
      { value: totals.overdue, label: "Overdue", cls: "overdue" },
      { value: totals.subtasksDone + "/" + totals.subtasksTotal, label: "Subtasks", cls: "" },
    ];
    grid.replaceChildren(...stats.map((s) => {
      const card = document.createElement("div");
      card.className = "stat-card " + s.cls;
      const v = document.createElement("span"); v.className = "stat-value"; v.textContent = String(s.value);
      const l = document.createElement("span"); l.className = "stat-label"; l.textContent = s.label;
      card.append(v, l);
      return card;
    }));
  }

  function renderBreakdown(container, rows, key) {
    const max = Math.max(1, ...rows.map((r) => r.tasks));
    container.replaceChildren(...rows.map((r) => {
      const cv = colorVars(r[key]);
      const wrap = document.createElement("div");
      wrap.className = "breakdown-row";
      const top = document.createElement("div");
      top.className = "breakdown-top";
      const name = document.createElement("span");
      name.textContent = r[key];
      name.style.color = cv.color;
      const detail = document.createElement("span");
      detail.textContent = r.done + "/" + r.tasks + " done" + (r.overdue ? " · " + r.overdue + " overdue" : "");
      top.append(name, detail);
      const track = document.createElement("div");
      track.className = "breakdown-track";
      const bar = document.createElement("div");
      bar.className = "breakdown-bar";
      bar.style.width = (r.tasks / max) * 100 + "%";
      bar.style.background = "linear-gradient(90deg," + cv.color + ", var(--success))";
      track.appendChild(bar);
      wrap.append(top, track);
      return wrap;
    }));
    if (!rows.length) {
      const p = document.createElement("p");
      p.className = "no-results";
      p.textContent = "No data in this period";
      container.replaceChildren(p);
    }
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

    listEl.replaceChildren(...visible.map((t) => createTodoCard(t, false)));
    emptyEl.hidden = visible.length > 0;
    if (visible.length === 0) {
      if (!loaded) { emptyTitleEl.textContent = "Loading..."; emptySubEl.textContent = "Reading your tasks from SQLite."; }
      else if (todos.length === 0) { emptyTitleEl.textContent = "Nothing here yet"; emptySubEl.textContent = "Add your first task above to get started."; }
      else { emptyTitleEl.textContent = "No matching tasks"; emptySubEl.textContent = "Try changing the status filter, search, category or account."; }
    }
    footerEl.hidden = todos.length === 0;
    footerSummaryEl.textContent = activeCount + (activeCount === 1 ? " task left" : " tasks left");
    $("archive-completed").hidden = doneCount === 0;
    clearBtn.hidden = doneCount === 0;
    renderUpcoming();
  }

  function renderArchived() {
    $("archived-count").textContent = "(" + archivedTodos.length + ")";
    $("empty-archive").hidden = archivedTodos.length === 0;
    archivedListEl.replaceChildren(...archivedTodos.map((t) => createTodoCard(t, true)));
    $("archived-empty").hidden = archivedTodos.length > 0;
  }

  function renderManage() {
    $("account-total").textContent = "(" + meta.accountItems.length + ")";
    $("category-total").textContent = "(" + meta.categoryItems.length + ")";
    const build = (listElTarget, items, kind) => {
      listElTarget.replaceChildren(...items.map((item) => {
        const li = document.createElement("li");
        li.className = "manage-row";
        li.dataset.kind = kind;
        li.dataset.id = item.id;
        const name = document.createElement("span");
        name.className = "manage-name";
        name.textContent = item.name;
        const count = document.createElement("span");
        count.className = "muted-count";
        count.textContent = item.count + " tasks";
        const editBtn = iconButton("edit-item", "Rename " + item.name, ["M12 20h9", "M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"]);
        const delBtn = iconButton("delete-item", "Delete " + item.name, ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"], "delete");
        li.append(name, count, editBtn, delBtn);
        return li;
      }));
    };
    build($("account-list"), meta.accountItems, "accounts");
    build($("category-list"), meta.categoryItems, "categories");
  }

  function renderQueryResults() {
    const resultsEl = $("query-results");
    if (!queryResult) { resultsEl.hidden = true; return; }
    resultsEl.hidden = false;
    renderStats($("stat-grid"), queryResult.totals);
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
      td.colSpan = 6; td.textContent = "No accounts in this range"; td.style.color = "var(--muted)";
      tr.appendChild(td); tbody.appendChild(tr);
    }
    $("query-count").textContent = "(" + queryResult.todos.length + ")";
    queryListEl.replaceChildren(...queryResult.todos.map((t) => createTodoCard(t, false)));
    $("query-empty").hidden = queryResult.todos.length > 0;
  }

  function renderSummary() {
    if (!summaryData) return;
    const b = periodBounds();
    const fmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
    $("period-label").textContent = fmt.format(new Date(b.from + "T12:00:00")) + " – " +
      fmt.format(new Date(b.to + "T12:00:00")) + ", " + b.to.slice(0, 4);
    $("period-next").textContent = summaryMode === "week" ? "Next Week →" : "Next Month →";
    renderStats($("summary-stats"), summaryData.totals);
    renderBreakdown($("summary-categories"), summaryData.byCategory, "category");
    renderBreakdown($("summary-accounts"), summaryData.byAccount, "account");
    $("summary-task-count").textContent = "(" + summaryData.todos.length + ")";
    summaryListEl.replaceChildren(...summaryData.todos.map((t) => createTodoCard(t, false)));
    $("summary-empty").hidden = summaryData.todos.length > 0;
    $("summary-overall").textContent = "All active tasks: " + summaryData.overall.tasks + " · " +
      summaryData.overall.done + " done · " + summaryData.overall.active + " active";
  }

  // ---------- Voice input ----------
  function setVoiceLang(lang) {
    voiceLang = lang;
    localStorage.setItem("just-do-it-voice-lang", lang);
    document.querySelectorAll(".lang-btn").forEach((b) => b.classList.toggle("active", b.dataset.lang === lang));
    if (activeRecognition) stopVoice();
  }
  function stopVoice() {
    if (activeRecognition) { try { activeRecognition.stop(); } catch (err) { /* ignore */ } }
  }
  function initVoice() {
    document.querySelectorAll(".lang-btn").forEach((b) =>
      b.addEventListener("click", () => setVoiceLang(b.dataset.lang)));
    setVoiceLang(voiceLang);
    document.querySelectorAll(".mic-btn[data-target]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (activeMicBtn === btn) { stopVoice(); return; }
        if (!SpeechRecognition) {
          showError("Voice input is not available in this browser. Use Chrome, Edge or Safari on HTTPS or localhost.");
          return;
        }
        stopVoice();
        const rec = new SpeechRecognition();
        rec.lang = voiceLang;
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        activeRecognition = rec;
        activeMicBtn = btn;
        btn.classList.add("listening");
        btn.title = "Listening... click to stop";
        rec.onresult = (event) => {
          const transcript = (event.results[0][0].transcript || "").trim();
          if (!transcript) return;
          const target = $(btn.dataset.target);
          if (!target) return;
          const existing = (target.value || "").trim();
          target.value = existing ? existing + " " + transcript : transcript;
          target.dispatchEvent(new Event("input", { bubbles: true }));
          target.focus();
        };
        rec.onerror = (event) => {
          if (event.error !== "no-speech" && event.error !== "aborted") {
            showError("Voice input error: " + event.error + ". Check microphone permission.");
          }
        };
        rec.onend = () => {
          btn.classList.remove("listening");
          btn.title = "Voice input";
          if (activeRecognition === rec) { activeRecognition = null; activeMicBtn = null; }
        };
        try { rec.start(); } catch (err) { showError("Could not start voice input: " + err.message); }
      });
    });
  }

  // ---------- Pending subtasks in composer ----------
  function renderPendingSubtasks() {
    pendingEl.hidden = pendingSubtasks.length === 0;
    pendingEl.replaceChildren(...pendingSubtasks.map((text, idx) => {
      const li = document.createElement("li");
      li.append(document.createTextNode(text));
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "×";
      rm.setAttribute("aria-label", "Remove subtask " + text);
      rm.addEventListener("click", () => { pendingSubtasks.splice(idx, 1); renderPendingSubtasks(); });
      li.appendChild(rm);
      return li;
    }));
  }
  function addPendingSubtask() {
    const text = subtaskInputEl.value.trim();
    if (!text) return;
    if (pendingSubtasks.length >= 100) return;
    pendingSubtasks.push(text);
    subtaskInputEl.value = "";
    renderPendingSubtasks();
    subtaskInputEl.focus();
  }
  function takePendingSubtasks() {
    const typed = subtaskInputEl.value.trim();
    if (typed) pendingSubtasks.push(typed);
    const out = pendingSubtasks.map((text) => ({ text, done: false }));
    pendingSubtasks = [];
    subtaskInputEl.value = "";
    renderPendingSubtasks();
    return out;
  }
  function clearComposer() {
    inputEl.value = "";
    dueInputEl.value = "";
    newAccountEl.value = "";
    newCategoryEl.value = "";
    subtaskInputEl.value = "";
    pendingSubtasks = [];
    renderPendingSubtasks();
  }

  // ---------- Editor dialog ----------
  function renderEditorSubtasks() {
    ed.subtasks.replaceChildren();
    editorSubtasks.forEach((s, idx) => {
      const li = document.createElement("li");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(s.done);
      cb.addEventListener("change", () => { editorSubtasks[idx].done = cb.checked; });
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "text-input";
      inp.maxLength = 200;
      inp.value = s.text;
      inp.placeholder = "Subtask description";
      inp.addEventListener("input", () => { editorSubtasks[idx].text = inp.value; });
      const del = iconButton("remove", "Remove subtask", ["M18 6L6 18", "M6 6l12 12"], "delete");
      del.addEventListener("click", () => { editorSubtasks.splice(idx, 1); renderEditorSubtasks(); });
      li.append(cb, inp, del);
      ed.subtasks.appendChild(li);
    });
  }
  function addEditorSubtask() {
    const text = ed.newSubtask.value.trim();
    if (!text || editorSubtasks.length >= 100) return;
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
    editorSubtasks = todo
      ? (todo.subtasks || []).map((s) => Object.assign({}, s))
      : takePendingSubtasks();
    ed.newSubtask.value = "";
    ed.delete.hidden = !todo;
    renderEditorSubtasks();
    dialog.showModal();
    ed.text.focus();
  }
  function closeEditor() {
    if (dialog.open) dialog.close();
    editingId = null;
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
    const wasEditing = Boolean(editingId);
    try {
      const data = wasEditing
        ? await api("/todos/" + encodeURIComponent(editingId), { method: "PATCH", body: JSON.stringify(payload) })
        : await api("/todos", { method: "POST", body: JSON.stringify(payload) });
      replaceTodo(data.todo);
      closeEditor();
      if (!wasEditing) { clearComposer(); if (filter === "completed") filter = "all"; }
      await refreshSideData();
      render();
      if (queryResult) await runQuery();
      if (summaryData) await loadSummary();
    } catch (err) {
      showError("Save failed: " + err.message);
    } finally {
      ed.save.disabled = false;
    }
  }

  // ---------- Data sync ----------
  async function refreshSideData() {
    meta = await api("/meta");
    archivedTodos = (await api("/todos?archived=1")).todos || [];
    renderMetaOptions();
    renderArchived();
    renderManage();
  }
  async function refreshAll() {
    try {
      const data = await api("/todos");
      todos = Array.isArray(data.todos) ? data.todos : [];
      await refreshSideData();
      loaded = true;
      render();
      if (queryResult) await runQuery();
      if (summaryData) await loadSummary();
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
    const data = await api("/todos/" + encodeURIComponent(id), { method: "PATCH", body: JSON.stringify(payload) });
    replaceTodo(data.todo);
    await refreshSideData();
    if (queryResult) await runQuery();
    if (summaryData) await loadSummary();
  }
  async function deleteTodo(id) {
    await api("/todos/" + encodeURIComponent(id), { method: "DELETE" });
    todos = todos.filter((t) => t.id !== id);
    archivedTodos = archivedTodos.filter((t) => t.id !== id);
    expandedSubtasks.delete(id);
    await refreshSideData();
    render();
    if (queryResult) await runQuery();
    if (summaryData) await loadSummary();
  }

  formEl.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = inputEl.value.trim();
    if (!text) return;
    const btn = formEl.querySelector(".add-btn");
    btn.disabled = true;
    try {
      const subtasks = takePendingSubtasks();
      const data = await api("/todos", {
        method: "POST",
        body: JSON.stringify({
          text,
          dueDate: dueInputEl.value || null,
          category: newCategoryEl.value.trim(),
          account: newAccountEl.value.trim(),
          subtasks,
        }),
      });
      replaceTodo(data.todo);
      clearComposer();
      if (filter === "completed") filter = "all";
      await refreshSideData();
      if (queryResult) await runQuery();
      if (summaryData) await loadSummary();
      inputEl.focus();
    } catch (err) {
      // error banner shown
    } finally { btn.disabled = false; }
  });
  $("add-pending-subtask").addEventListener("click", addPendingSubtask);
  subtaskInputEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addPendingSubtask(); }
  });
  $("open-full-add").addEventListener("click", () => openEditor(null));

  function findTodo(id) {
    return todos.find((t) => t.id === id) || archivedTodos.find((t) => t.id === id);
  }
  function onListClick(e) {
    const list = e.target.closest(".todo-list");
    const item = e.target.closest(".todo-item");
    if (!list || !item) return;
    const actionEl = e.target.closest("[data-action]");
    const action = actionEl && actionEl.dataset.action;
    const id = item.dataset.id || actionEl.dataset.id;
    const todo = findTodo(id);
    if (!action || !todo) return;
    handleTodoAction(action, todo, actionEl);
  }
  function onListChange(e) {
    const item = e.target.closest(".todo-item");
    if (!item || e.target.dataset.action !== "subtask-toggle") return;
    const todo = findTodo(item.dataset.id);
    if (!todo) return;
    const subId = e.target.dataset.subid;
    const next = (todo.subtasks || []).map((s) => s.id === subId ? Object.assign({}, s, { done: !s.done }) : s);
    patchTodo(todo.id, { subtasks: next }).catch(() => {});
  }
  async function handleTodoAction(action, todo, actionEl) {
    try {
      if (action === "toggle") await patchTodo(todo.id, { done: !todo.done });
      else if (action === "archive") await patchTodo(todo.id, { archived: true });
      else if (action === "restore") await patchTodo(todo.id, { archived: false });
      else if (action === "toggle-subtasks") {
        if (expandedSubtasks.has(todo.id)) expandedSubtasks.delete(todo.id);
        else expandedSubtasks.add(todo.id);
        render(); renderQueryResults(); renderSummary(); renderArchived();
      } else if (action === "edit") openEditor(todo);
      else if (action === "delete") {
        const msg = todo.archived ? "Delete permanently \"" + todo.text + "\"?" : "Delete \"" + todo.text + "\"?";
        if (!window.confirm(msg)) return;
        await deleteTodo(todo.id);
      }
    } catch (err) { /* banner shown */ }
  }
  [listEl, queryListEl, summaryListEl, archivedListEl].forEach((el) => {
    el.addEventListener("click", onListClick);
    el.addEventListener("change", onListChange);
  });
  upcomingBody.addEventListener("click", (e) => {
    const el = e.target.closest("[data-action]");
    if (!el) return;
    const todo = findTodo(el.dataset.id);
    if (todo) handleTodoAction(el.dataset.action, todo, el);
  });

  // ---------- Filters, tabs, bulk actions ----------
  filterBtns.forEach((btn) => btn.addEventListener("click", () => { filter = btn.dataset.filter; render(); }));
  searchEl.addEventListener("input", () => { search = searchEl.value.trim().toLowerCase(); render(); });
  filterCategoryEl.addEventListener("change", () => { filterCategory = filterCategoryEl.value; render(); });
  filterAccountEl.addEventListener("change", () => { filterAccount = filterAccountEl.value; render(); });
  sortEl.addEventListener("change", () => { sortBy = sortEl.value; render(); });
  $("upcoming-toggle").addEventListener("click", () => {
    const body = $("upcoming-body");
    body.hidden = !body.hidden;
    $("upcoming-toggle").textContent = body.hidden ? "Show" : "Hide";
    $("upcoming-toggle").setAttribute("aria-expanded", String(!body.hidden));
  });
  $("archive-completed").addEventListener("click", async () => {
    const done = todos.filter((t) => t.done);
    if (!done.length || !window.confirm("Archive " + done.length + " completed task(s)?")) return;
    for (const todo of done) {
      try { await patchTodo(todo.id, { archived: true }); } catch (err) { return; }
    }
  });
  clearBtn.addEventListener("click", async () => {
    const done = todos.filter((t) => t.done);
    if (!done.length || !window.confirm("Permanently delete " + done.length + " completed task(s)?")) return;
    for (const todo of done) {
      try { await deleteTodo(todo.id); } catch (err) { return; }
    }
  });
  $("empty-archive").addEventListener("click", async () => {
    if (!archivedTodos.length || !window.confirm("Permanently delete all " + archivedTodos.length + " archived task(s)?")) return;
    for (const todo of archivedTodos.slice()) {
      try { await deleteTodo(todo.id); } catch (err) { return; }
    }
  });

  tabBtns.forEach((btn) => btn.addEventListener("click", () => {
    currentView = btn.dataset.view;
    tabBtns.forEach((b) => {
      const active = b.dataset.view === currentView;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    ["tasks", "query", "summary", "manage", "archived"].forEach((v) => { $("view-" + v).hidden = v !== currentView; });
    if (currentView === "query" && !queryResult) runQuery();
    if (currentView === "summary" && !summaryData) loadSummary();
  }));

  // ---------- Account query ----------
  async function runQuery() {
    const f = $("q-from").value;
    const to = $("q-to").value;
    if (!f || !to) return;
    if (f > to) { showError("From date must be on or before To date."); return; }
    const params = new URLSearchParams();
    params.set("from", f); params.set("to", to);
    params.set("account", $("q-account").value || "__all__");
    params.set("dateField", $("q-date-field").value);
    params.set("includeUndated", $("q-undated").checked ? "1" : "0");
    try {
      queryResult = await api("/query/accounts?" + params.toString());
      renderQueryResults();
    } catch (err) { /* banner shown */ }
  }
  function csvCell(v) {
    const s = String(v == null ? "" : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  $("export-csv").addEventListener("click", () => {
    if (!queryResult) return;
    const headers = ["Task", "Due date", "Done", "Category", "Account", "URL", "Subtasks", "Notes", "Created"];
    const rows = queryResult.todos.map((t) => [
      t.text, t.dueDate || "", t.done ? "yes" : "no", t.category, t.account, t.url,
      (t.subtasks || []).map((s) => (s.done ? "[x] " : "[ ] ") + s.text).join(" | "),
      t.notes, new Date(t.createdAt).toISOString(),
    ]);
    const csv = "\uFEFF" + [headers].concat(rows).map((r) => r.map(csvCell).join(",")).join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "just-do-it-query-" + queryResult.from + "-to-" + queryResult.to + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  $("query-form").addEventListener("submit", (e) => { e.preventDefault(); runQuery(); });
  ["q-account", "q-date-field", "q-undated", "q-from", "q-to"].forEach((id) =>
    $(id).addEventListener("change", () => { if ($("q-from").value && $("q-to").value) runQuery(); }));
  $("q-reset").addEventListener("click", () => {
    const b = monthBounds(0);
    $("q-from").value = b.from; $("q-to").value = b.to;
    $("q-account").value = "__all__"; $("q-date-field").value = "dueDate"; $("q-undated").checked = false;
    runQuery();
  });

  // ---------- Weekly / monthly summary ----------
  async function loadSummary() {
    const b = periodBounds();
    try {
      summaryData = await api("/summary?from=" + b.from + "&to=" + b.to);
      renderSummary();
    } catch (err) { /* banner shown */ }
  }
  modeBtns.forEach((btn) => btn.addEventListener("click", () => {
    summaryMode = btn.dataset.mode;
    summaryOffset = 0;
    modeBtns.forEach((b) => b.classList.toggle("active", b === btn));
    loadSummary();
  }));
  $("period-next").addEventListener("click", () => { summaryOffset += 1; loadSummary(); });
  $("period-prev").addEventListener("click", () => { summaryOffset -= 1; loadSummary(); });

  // ---------- Manage accounts & categories ----------
  async function createNamed(kind, nameInput) {
    const name = nameInput.value.trim();
    if (!name) return;
    try {
      await api("/" + kind, { method: "POST", body: JSON.stringify({ name }) });
      nameInput.value = "";
      await refreshSideData();
      toast("Added " + name);
    } catch (err) { /* banner shown */ }
  }
  $("add-account-btn").addEventListener("click", () => createNamed("accounts", $("new-account-name")));
  $("add-category-btn").addEventListener("click", () => createNamed("categories", $("new-category-name")));
  [$("new-account-name"), $("new-category-name")].forEach((inp) =>
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); createNamed(inp === $("new-account-name") ? "accounts" : "categories", inp); }
    }));
  function startInlineEdit(row, kind) {
    const nameEl = row.querySelector(".manage-name");
    const oldName = nameEl.textContent;
    const input = document.createElement("input");
    input.type = "text"; input.className = "text-input"; input.value = oldName;
    input.maxLength = kind === "accounts" ? 120 : 80;
    const save = iconButton("save-item", "Save", ["M5 13l4 4L19 7"]);
    save.style.color = "var(--success)";
    const cancel = iconButton("cancel-item", "Cancel", ["M18 6L6 18", "M6 6l12 12"]);
    nameEl.replaceWith(input);
    row.querySelector('[data-action="edit-item"]').replaceWith(save);
    row.querySelector('[data-action="delete-item"]').replaceWith(cancel);
    input.focus(); input.select();
    const finish = async (doSave) => {
      const name = input.value.trim();
      if (doSave && name && name !== oldName) {
        try {
          await api("/" + kind + "/" + encodeURIComponent(row.dataset.id), {
            method: "PATCH", body: JSON.stringify({ name }),
          });
          await refreshAll();
          toast("Renamed \"" + oldName + "\" to \"" + name + "\".");
          return;
        } catch (err) { return; }
      }
      await refreshSideData();
    };
    save.addEventListener("click", () => finish(true));
    cancel.addEventListener("click", () => finish(false));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); finish(false); }
    });
  }
  function onManageClick(e) {
    const row = e.target.closest(".manage-row");
    if (!row) return;
    const action = e.target.closest("[data-action]");
    if (!action) return;
    const kind = row.dataset.kind;
    const id = row.dataset.id;
    const item = (kind === "accounts" ? meta.accountItems : meta.categoryItems).find((i) => i.id === id);
    if (!item) return;
    if (action.dataset.action === "edit-item") startInlineEdit(row, kind);
    else if (action.dataset.action === "delete-item") {
      if (kind === "accounts") {
        const related = todos.concat(archivedTodos).filter((t) => t.account.toLowerCase() === item.name.toLowerCase()).length;
        if (!window.confirm("Delete account \"" + item.name + "\"? This will PERMANENTLY DELETE all " + related + " task(s) in this account.")) return;
      } else {
        if (!window.confirm("Delete category \"" + item.name + "\"? The tag will be cleared from " + item.count + " task(s); tasks will be kept.")) return;
      }
      api("/" + kind + "/" + encodeURIComponent(id), { method: "DELETE" })
        .then(async (res) => { await refreshAll(); toast(kind === "accounts" ? "Deleted account and " + res.deletedTodos + " task(s)." : "Deleted category."); })
        .catch(() => {});
    }
  }
  $("account-list").addEventListener("click", onManageClick);
  $("category-list").addEventListener("click", onManageClick);

  // ---------- Editor events ----------
  ed.close.addEventListener("click", closeEditor);
  ed.cancel.addEventListener("click", closeEditor);
  ed.save.addEventListener("click", saveEditor);
  ed.delete.addEventListener("click", async () => {
    const todo = findTodo(editingId);
    if (!todo || !window.confirm("Delete \"" + todo.text + "\"?")) return;
    try { await deleteTodo(todo.id); closeEditor(); } catch (err) { /* banner shown */ }
  });
  $("editor-form").addEventListener("submit", (e) => { e.preventDefault(); saveEditor(); });
  $("ed-add-subtask").addEventListener("click", addEditorSubtask);
  ed.newSubtask.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addEditorSubtask(); }
  });

  // ---------- Init & polling ----------
  const b = monthBounds(0);
  $("q-from").value = b.from; $("q-to").value = b.to;
  $("today").textContent = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(new Date());
  ["new-due", "ed-due", "q-from", "q-to"].forEach((id) => { $(id).min = "2000-01-01"; $(id).max = "2099-12-31"; });
  initVoice();
  render();
  refreshAll();

  setInterval(() => {
    if (document.visibilityState === "visible" && !dialog.open && pending === 0) refreshAll();
  }, 15000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !dialog.open && pending === 0) refreshAll();
  });
  window.addEventListener("online", () => { if (!dialog.open && pending === 0) refreshAll(); });

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }
})();
