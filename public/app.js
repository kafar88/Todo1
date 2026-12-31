(function () {
  "use strict";

  const listEl = document.getElementById("todo-list");
  const formEl = document.getElementById("composer");
  const inputEl = document.getElementById("new-todo");
  const dueInputEl = document.getElementById("new-due");
  const bannerEl = document.getElementById("status-banner");
  const emptyEl = document.getElementById("empty-state");
  const emptyTitleEl = document.getElementById("empty-title");
  const emptySubEl = document.getElementById("empty-sub");
  const footerEl = document.getElementById("footer");
  const footerSummaryEl = document.getElementById("footer-summary");
  const clearBtn = document.getElementById("clear-completed");
  const progressFill = document.getElementById("progress-fill");
  const progressBadge = document.getElementById("progress-badge");
  const counts = {
    all: document.getElementById("count-all"),
    active: document.getElementById("count-active"),
    completed: document.getElementById("count-completed"),
  };
  const filterBtns = Array.from(document.querySelectorAll(".filter-btn"));

  let filter = "all";
  let editingId = null;
  let todos = [];
  let loaded = false;
  let pending = 0;

  function showError(message) {
    bannerEl.textContent = message;
    bannerEl.hidden = false;
  }

  function clearError() {
    bannerEl.hidden = true;
    bannerEl.textContent = "";
  }

  // Preserve the host's access query string (e.g. sharecode) on API calls.
  const API_QUERY = location.search || "";

  async function api(path, options) {
    pending += 1;
    try {
      const res = await fetch("/api" + path + API_QUERY, Object.assign({
        headers: { "Content-Type": "application/json" },
      }, options || {}));
      let data = {};
      try { data = await res.json(); } catch (err) { /* non-JSON response */ }
      if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ")");
      clearError();
      return data;
    } catch (err) {
      showError("Could not reach the SQLite server: " + err.message + ". Changes are not saved.");
      throw err;
    } finally {
      pending -= 1;
    }
  }

  function isoDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + d;
  }

  function todayIso() { return isoDate(new Date()); }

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
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    });
    return svg;
  }

  function render() {
    const visible = todos.filter((t) =>
      filter === "active" ? !t.done : filter === "completed" ? t.done : true
    );
    const doneCount = todos.filter((t) => t.done).length;
    const activeCount = todos.length - doneCount;

    counts.all.textContent = String(todos.length);
    counts.active.textContent = String(activeCount);
    counts.completed.textContent = String(doneCount);
    progressBadge.textContent = doneCount + " / " + todos.length;
    progressFill.style.width = todos.length ? (doneCount / todos.length) * 100 + "%" : "0%";

    filterBtns.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.filter === filter);
      btn.setAttribute("aria-pressed", String(btn.dataset.filter === filter));
    });

    listEl.replaceChildren();
    visible.forEach((todo) => {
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

      if (editingId === todo.id) {
        const row = document.createElement("div");
        row.className = "edit-row";

        const editInput = document.createElement("input");
        editInput.type = "text";
        editInput.className = "edit-input";
        editInput.value = todo.text;
        editInput.maxLength = 300;
        editInput.dataset.action = "edit-input";
        editInput.setAttribute("aria-label", "Edit task text");

        const editDate = document.createElement("input");
        editDate.type = "date";
        editDate.className = "date-input edit-date";
        editDate.value = todo.dueDate || "";
        editDate.dataset.action = "edit-date";
        editDate.setAttribute("aria-label", "Edit due date");

        row.append(editInput, editDate);

        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "icon-btn save";
        saveBtn.dataset.action = "save";
        saveBtn.setAttribute("aria-label", "Save changes");
        saveBtn.appendChild(svgIcon(["M5 13l4 4L19 7"], 18));

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "icon-btn cancel";
        cancelBtn.dataset.action = "cancel";
        cancelBtn.setAttribute("aria-label", "Cancel editing");
        cancelBtn.appendChild(svgIcon(["M18 6L6 18", "M6 6l12 12"], 18));

        li.append(check, row, saveBtn, cancelBtn);
        listEl.appendChild(li);
        editInput.focus();
        editInput.select();
        return;
      }

      const body = document.createElement("div");
      body.className = "todo-body";

      const text = document.createElement("span");
      text.className = "todo-text";
      text.textContent = todo.text;
      text.title = "Click to edit";
      text.dataset.action = "edit";
      body.appendChild(text);

      const info = dueInfo(todo.dueDate, todo.done);
      if (info) {
        const badge = document.createElement("span");
        badge.className = "due-badge" + (info.cls ? " " + info.cls : "");
        badge.textContent = info.text;
        body.appendChild(badge);
      }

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

      li.append(check, body, editBtn, delBtn);
      listEl.appendChild(li);
    });

    emptyEl.hidden = visible.length > 0;
    if (visible.length === 0) {
      if (!loaded) {
        emptyTitleEl.textContent = "Loading...";
        emptySubEl.textContent = "Reading your todos from SQLite.";
      } else if (todos.length === 0) {
        emptyTitleEl.textContent = "Nothing here yet";
        emptySubEl.textContent = "Add your first task above to get started.";
      } else if (filter === "active") {
        emptyTitleEl.textContent = "All caught up!";
        emptySubEl.textContent = "No active tasks left.";
      } else {
        emptyTitleEl.textContent = "No completed tasks";
        emptySubEl.textContent = "Check off a task to see it here.";
      }
    }

    footerEl.hidden = todos.length === 0;
    footerSummaryEl.textContent = activeCount + (activeCount === 1 ? " task left" : " tasks left");
    clearBtn.hidden = doneCount === 0;
  }

  async function refresh() {
    try {
      const data = await api("/todos");
      todos = Array.isArray(data.todos) ? data.todos : [];
      loaded = true;
      render();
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

  formEl.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = inputEl.value.trim();
    if (!text) return;
    const dueDate = dueInputEl.value || null;
    const btn = formEl.querySelector(".add-btn");
    btn.disabled = true;
    try {
      const data = await api("/todos", {
        method: "POST",
        body: JSON.stringify({ text, dueDate }),
      });
      replaceTodo(data.todo);
      inputEl.value = "";
      dueInputEl.value = "";
      if (filter === "completed") filter = "all";
      inputEl.focus();
    } catch (err) {
      // error banner already shown
    } finally {
      btn.disabled = false;
    }
  });

  listEl.addEventListener("click", async (e) => {
    const item = e.target.closest(".todo-item");
    if (!item) return;
    const actionEl = e.target.closest("[data-action]");
    const action = actionEl && actionEl.dataset.action;
    const id = item.dataset.id;
    const todo = todos.find((t) => t.id === id);
    if (!todo) return;

    if (action === "toggle") {
      try {
        const data = await api("/todos/" + encodeURIComponent(id), {
          method: "PATCH",
          body: JSON.stringify({ done: !todo.done }),
        });
        replaceTodo(data.todo);
      } catch (err) { /* handled */ }
    } else if (action === "edit") {
      editingId = id;
      render();
    } else if (action === "cancel") {
      editingId = null;
      render();
    } else if (action === "save") {
      const textInput = item.querySelector(".edit-input");
      const dateInput = item.querySelector(".edit-date");
      const text = textInput ? textInput.value.trim() : "";
      const dueDate = dateInput ? (dateInput.value || null) : todo.dueDate;
      if (!text) { textInput.focus(); return; }
      try {
        const data = await api("/todos/" + encodeURIComponent(id), {
          method: "PATCH",
          body: JSON.stringify({ text, dueDate }),
        });
        editingId = null;
        replaceTodo(data.todo);
      } catch (err) { /* handled */ }
    } else if (action === "delete") {
      try {
        await api("/todos/" + encodeURIComponent(id), { method: "DELETE" });
        todos = todos.filter((t) => t.id !== id);
        if (editingId === id) editingId = null;
        render();
      } catch (err) { /* handled */ }
    }
  });

  listEl.addEventListener("keydown", (e) => {
    const item = e.target.closest(".todo-item");
    if (!item) return;
    if (e.key === "Enter" && e.target.classList.contains("edit-input")) {
      e.preventDefault();
      const saveBtn = item.querySelector('[data-action="save"]');
      if (saveBtn) saveBtn.click();
    } else if (e.key === "Escape" && (e.target.classList.contains("edit-input") || e.target.classList.contains("edit-date"))) {
      e.preventDefault();
      editingId = null;
      render();
    }
  });

  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => { filter = btn.dataset.filter; render(); });
  });

  clearBtn.addEventListener("click", async () => {
    const done = todos.filter((t) => t.done);
    for (const todo of done) {
      try {
        await api("/todos/" + encodeURIComponent(todo.id), { method: "DELETE" });
      } catch (err) { return; }
    }
    await refresh();
  });

  document.getElementById("today").textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "long", month: "long", day: "numeric",
  }).format(new Date());

  // Keep PC and phone in sync with the shared SQLite database.
  setInterval(() => {
    if (document.visibilityState === "visible" && !editingId && pending === 0) refresh();
  }, 15000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && !editingId && pending === 0) refresh();
  });
  window.addEventListener("online", () => { if (!editingId && pending === 0) refresh(); });

  dueInputEl.min = "2000-01-01";
  dueInputEl.max = "2099-12-31";
  render();
  refresh();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
})();
