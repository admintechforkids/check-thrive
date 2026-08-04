import { useCallback, useEffect, useState } from "react";
import "./App.css";

// Empty = same-origin (Vite proxies /api -> backend). Set VITE_API_URL to hit API directly.
const API_BASE = import.meta.env.VITE_API_URL ?? "/api";
const ADMIN_TOKEN = import.meta.env.VITE_ADMIN_TOKEN ?? "";

async function api(path, options = {}) {
  const headers = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(ADMIN_TOKEN ? { "X-Admin-Token": ADMIN_TOKEN } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const message = data?.error || `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data;
}

function sameTaskId(a, b) {
  return String(a) === String(b);
}

function App() {
  const [tasks, setTasks] = useState([]);
  const [newTitle, setNewTitle] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);

  const fetchTasks = useCallback(async () => {
    setError("");
    setLoading(true);
    try {
      const data = await api("/tasks");
      setTasks(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Failed to fetch tasks", err);
      setError(err.message || "Failed to load tasks");
      setTasks([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  async function updateTask(taskId, updates) {
    const normalizedTaskId = String(taskId);
    const previous = tasks.find((task) => sameTaskId(task.id, normalizedTaskId));

    setError("");
    setBusyId(normalizedTaskId);

    setTasks((currentTasks) =>
      currentTasks.map((task) =>
        sameTaskId(task.id, normalizedTaskId) ? { ...task, ...updates } : task
      )
    );

    try {
      const updated = await api(`/tasks/${taskId}`, {
        method: "PUT",
        body: JSON.stringify(updates),
      });

      setTasks((currentTasks) =>
        currentTasks.map((task) =>
          sameTaskId(task.id, normalizedTaskId) ? { ...task, ...updated } : task
        )
      );
    } catch (err) {
      if (previous) {
        setTasks((currentTasks) =>
          currentTasks.map((task) =>
            sameTaskId(task.id, normalizedTaskId) ? previous : task
          )
        );
      } else {
        await fetchTasks();
      }
      setError(err.message || "Failed to update task");
      throw err;
    } finally {
      setBusyId(null);
    }
  }

  async function completeTask(taskId) {
    try {
      await updateTask(taskId, { isCompleted: true });
    } catch {
      // error already surfaced
    }
  }

  async function decompleteTask(taskId) {
    try {
      await updateTask(taskId, { isCompleted: false });
    } catch {
      // error already surfaced
    }
  }

  async function prioritizeTask(taskId) {
    try {
      await updateTask(taskId, { isPrioritized: true });
    } catch {
      // error already surfaced
    }
  }

  async function deprioritizeTask(taskId) {
    try {
      await updateTask(taskId, { isPrioritized: false });
    } catch {
      // error already surfaced
    }
  }

  async function createTask(title) {
    const trimmed = title.trim();
    if (!trimmed) {
      throw new Error("Title is required");
    }

    setError("");
    setSaving(true);
    try {
      const created = await api("/tasks", {
        method: "POST",
        body: JSON.stringify({ title: trimmed }),
      });
      setTasks((current) => [created, ...current]);
    } catch (err) {
      setError(err.message || "Failed to create task");
      throw err;
    } finally {
      setSaving(false);
    }
  }

  async function handleCreate() {
    try {
      await createTask(newTitle);
      setNewTitle("");
    } catch {
      // error already surfaced
    }
  }

  async function deleteTask(taskId) {
    const normalizedTaskId = String(taskId);
    const previous = tasks;

    setError("");
    setBusyId(normalizedTaskId);
    setTasks((current) =>
      current.filter((task) => !sameTaskId(task.id, normalizedTaskId))
    );

    try {
      await api(`/tasks/${taskId}`, { method: "DELETE" });
    } catch (err) {
      setTasks(previous);
      setError(err.message || "Failed to delete task");
    } finally {
      setBusyId(null);
    }
  }

  async function deleteAllTasks() {
    const confirmed = window.confirm(
      "Clear every task on this board? This cannot be undone."
    );
    if (!confirmed) return;

    const previous = tasks;
    setError("");
    setSaving(true);
    setTasks([]);

    try {
      await api("/tasks", { method: "DELETE" });
    } catch (err) {
      setTasks(previous);
      setError(err.message || "Failed to clear tasks");
    } finally {
      setSaving(false);
    }
  }

  const filteredTasks = tasks.filter((task) =>
    String(task.title || "")
      .toLowerCase()
      .includes(searchTerm.toLowerCase())
  );
  const activeTasks = filteredTasks.filter((task) => !task.isCompleted);
  const prioritizedTasks = activeTasks.filter((task) => task.isPrioritized);
  const otherTasks = activeTasks.filter((task) => !task.isPrioritized);
  const completedTasks = filteredTasks.filter((task) => task.isCompleted);
  const hasPrioritized = prioritizedTasks.length > 0;

  const totalCount = tasks.length;
  const focusCount = prioritizedTasks.length;
  const openCount = activeTasks.length;
  const doneCount = completedTasks.length;
  const progressPct =
    totalCount === 0 ? 0 : Math.round((doneCount / totalCount) * 100);

  function renderTaskActions(
    task,
    { showComplete = true, showPriority = true } = {}
  ) {
    const id = task.id;
    const busy = busyId === String(id) || saving;

    return (
      <div className="task-actions">
        {showComplete && (
          <>
            {!task.isCompleted ? (
              <button
                type="button"
                className="btn btn-check"
                disabled={busy}
                onClick={() => completeTask(id)}
              >
                Mark done
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-reopen"
                disabled={busy}
                onClick={() => decompleteTask(id)}
              >
                Reopen
              </button>
            )}
          </>
        )}
        {showPriority && !task.isCompleted && (
          <>
            {!task.isPrioritized ? (
              <button
                type="button"
                className="btn btn-focus"
                disabled={busy}
                onClick={() => prioritizeTask(id)}
              >
                Focus
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-unfocus"
                disabled={busy}
                onClick={() => deprioritizeTask(id)}
              >
                Unfocus
              </button>
            )}
          </>
        )}
        <button
          type="button"
          className="btn btn-remove"
          disabled={busy}
          onClick={() => deleteTask(id)}
        >
          Remove
        </button>
      </div>
    );
  }

  function renderTaskCard(task, keyPrefix = "") {
    const classes = [
      "task-card",
      task.isCompleted ? "is-done" : "",
      task.isPrioritized && !task.isCompleted ? "is-focus" : "",
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <article className={classes} key={`${keyPrefix}${task.id}`}>
        <div className="task-stamp" aria-hidden="true">
          {task.isCompleted ? "✓" : task.isPrioritized ? "★" : "○"}
        </div>
        <div className="task-body">
          <h2 className="task-title">{task.title}</h2>
          <p className="task-meta">
            {task.isCompleted
              ? "Checked off"
              : task.isPrioritized
                ? "In focus"
                : "In queue"}
          </p>
        </div>
        {renderTaskActions(task, {
          showComplete: true,
          showPriority: !task.isCompleted,
        })}
      </article>
    );
  }

  const focusLaneTasks = hasPrioritized ? prioritizedTasks : activeTasks;
  const showQueue = hasPrioritized;
  const boardEmpty = !loading && filteredTasks.length === 0;

  return (
    <div className="app-shell">
      <div className="ink-wash" aria-hidden="true" />

      <header className="board-header">
        <div className="brand-block">
          <p className="brand-kicker">Personal checkpoint board</p>
          <h1 className="brand-title">
            Check<span>thrive</span>
          </h1>
          <p className="brand-lede">
            Capture the work, stamp what matters, clear the path.
          </p>
        </div>

        <div className="trail" aria-label="Board progress">
          <div className="trail-track">
            <span
              className="trail-fill"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <div className="trail-stops">
            <div className="trail-stop">
              <span className="trail-value">{openCount}</span>
              <span className="trail-label">Open</span>
            </div>
            <div className="trail-stop is-focus">
              <span className="trail-value">{focusCount}</span>
              <span className="trail-label">Focus</span>
            </div>
            <div className="trail-stop is-done">
              <span className="trail-value">{doneCount}</span>
              <span className="trail-label">Done</span>
            </div>
            <div className="trail-stop is-rate">
              <span className="trail-value">{progressPct}%</span>
              <span className="trail-label">Cleared</span>
            </div>
          </div>
        </div>
      </header>

      <section className="composer" aria-label="Add and find tasks">
        <label className="field search-field">
          <span className="field-label">Find</span>
          <input
            type="search"
            placeholder="Search by name"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </label>

        <label className="field compose-field">
          <span className="field-label">New checkpoint</span>
          <div className="compose-row">
            <input
              placeholder="What needs a checkmark?"
              value={newTitle}
              disabled={saving}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key !== "Enter") return;
                await handleCreate();
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving || !newTitle.trim()}
              onClick={handleCreate}
            >
              {saving ? "Adding…" : "Add task"}
            </button>
          </div>
        </label>

        <button
          type="button"
          className="btn btn-ghost clear-all"
          disabled={saving || loading || tasks.length === 0}
          onClick={deleteAllTasks}
        >
          Clear board
        </button>

        {error ? (
          <p className="banner banner-error" role="alert">
            {error}
          </p>
        ) : null}
        {loading ? <p className="banner banner-muted">Loading board…</p> : null}
      </section>

      <main className="lanes">
        {boardEmpty ? (
          <section className="empty-state">
            <p className="empty-mark" aria-hidden="true">
              ✓
            </p>
            <h2>
              {searchTerm
                ? "No checkpoints match that search"
                : "Board is clear"}
            </h2>
            <p>
              {searchTerm
                ? "Try another name, or clear the search to see everything."
                : "Add the next thing you want to finish. Focus a few, check them off."}
            </p>
          </section>
        ) : (
          <>
            <section className="lane lane-focus">
              <div className="lane-head">
                <h2>{hasPrioritized ? "Focus" : "Open"}</h2>
                <span className="lane-count">{focusLaneTasks.length}</span>
              </div>
              <div className="lane-list">
                {focusLaneTasks.length === 0 ? (
                  <p className="lane-empty">
                    Nothing open right now. Add a task above.
                  </p>
                ) : (
                  focusLaneTasks.map((task) => renderTaskCard(task, "f-"))
                )}
              </div>
            </section>

            {showQueue && (
              <section className="lane lane-queue">
                <div className="lane-head">
                  <h2>Queue</h2>
                  <span className="lane-count">{otherTasks.length}</span>
                </div>
                <div className="lane-list">
                  {otherTasks.length === 0 ? (
                    <p className="lane-empty">
                      Everything open is already in focus.
                    </p>
                  ) : (
                    otherTasks.map((task) => renderTaskCard(task, "q-"))
                  )}
                </div>
              </section>
            )}

            {completedTasks.length > 0 && (
              <section className="lane lane-done">
                <div className="lane-head">
                  <h2>Done</h2>
                  <span className="lane-count">{completedTasks.length}</span>
                </div>
                <div className="lane-list">
                  {completedTasks.map((task) => renderTaskCard(task, "d-"))}
                </div>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
