(function () {
  "use strict";

  const STORAGE_KEY = "todo-app-v1";
  const listEl = document.getElementById("todo-list");
  const formEl = document.getElementById("composer");
  const inputEl = document.getElementById("new-todo");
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
  let todos = load();

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((t) => t && typeof t.text === "string")
        .map((t) => ({
          id: String(t.id || createId()),
          text: t.text,
          done: Boolean(t.done),
          createdAt: Number(t.createdAt) || Date.now(),
        }));
    } catch (err) {
      console.warn("Could not read saved todos:", err);
      return [];
    }
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(todos));
    } catch (err) {
      console.warn("Could not save todos:", err);
    }
  }

  function createId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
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
        const editInput = document.createElement("input");
        editInput.type = "text";
        editInput.className = "edit-input";
        editInput.value = todo.text;
        editInput.maxLength = 300;
        editInput.dataset.action = "edit-input";
        li.append(check, editInput);
        listEl.appendChild(li);
        editInput.focus();
        editInput.select();
        return;
      }

      const text = document.createElement("span");
      text.className = "todo-text";
      text.textContent = todo.text;
      text.title = "Click to edit";
      text.dataset.action = "edit";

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

      li.append(check, text, editBtn, delBtn);
      listEl.appendChild(li);
    });

    emptyEl.hidden = visible.length > 0;
    if (visible.length === 0) {
      if (todos.length === 0) {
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

  formEl.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = inputEl.value.trim();
    if (!text) return;
    todos.unshift({ id: createId(), text, done: false, createdAt: Date.now() });
    inputEl.value = "";
    if (filter === "completed") filter = "all";
    save();
    render();
    inputEl.focus();
  });

  listEl.addEventListener("click", (e) => {
    const item = e.target.closest(".todo-item");
    if (!item) return;
    const actionEl = e.target.closest("[data-action]");
    const action = actionEl && actionEl.dataset.action;
    const id = item.dataset.id;

    if (action === "toggle") {
      const todo = todos.find((t) => t.id === id);
      if (todo) { todo.done = !todo.done; save(); render(); }
    } else if (action === "edit") {
      editingId = id;
      render();
    } else if (action === "delete") {
      todos = todos.filter((t) => t.id !== id);
      if (editingId === id) editingId = null;
      save();
      render();
    }
  });

  listEl.addEventListener("keydown", (e) => {
    if (!e.target.classList.contains("edit-input")) return;
    const item = e.target.closest(".todo-item");
    const id = item && item.dataset.id;
    if (e.key === "Enter") {
      e.preventDefault();
      const value = e.target.value.trim();
      const todo = todos.find((t) => t.id === id);
      if (todo && value) todo.text = value;
      editingId = null;
      save();
      render();
    } else if (e.key === "Escape") {
      e.preventDefault();
      editingId = null;
      render();
    }
  });

  listEl.addEventListener("focusout", (e) => {
    if (!e.target.classList.contains("edit-input")) return;
    const item = e.target.closest(".todo-item");
    const id = item && item.dataset.id;
    const value = e.target.value.trim();
    const todo = todos.find((t) => t.id === id);
    if (todo && value && todo.text !== value) {
      todo.text = value;
      save();
    }
    if (editingId === id) { editingId = null; render(); }
  });

  filterBtns.forEach((btn) => {
    btn.addEventListener("click", () => { filter = btn.dataset.filter; render(); });
  });

  clearBtn.addEventListener("click", () => {
    todos = todos.filter((t) => !t.done);
    save();
    render();
  });

  document.getElementById("today").textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "long", month: "long", day: "numeric",
  }).format(new Date());

  render();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
})();
