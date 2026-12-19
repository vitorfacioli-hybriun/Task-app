import { useCallback, useEffect, useMemo, useState } from "react";

const COLUMNS = [
  { status: "todo", label: "A fazer", emoji: "📋" },
  { status: "doing", label: "Fazendo", emoji: "🔨" },
  { status: "done", label: "Feito", emoji: "✅" },
];

const PRIORITIES = [
  { value: "baixa", label: "Baixa" },
  { value: "media", label: "Média" },
  { value: "alta", label: "Alta" },
];

const emptyForm = { title: "", description: "", priority: "media", due_date: "", status: "todo" };

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || "Algo deu errado. Tente de novo.");
    err.status = res.status;
    throw err;
  }
  return data;
}

function formatDate(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function isOverdue(task) {
  if (!task.due_date || task.status === "done") return false;
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return task.due_date < todayIso;
}


function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState("login"); // "login" | "register"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setSending(true);
    setError("");
    try {
      const payload =
        mode === "register" ? { name: name.trim(), email: email.trim(), password } : { email: email.trim(), password };
      const { user } = await api(`/api/auth/${mode}`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      onAuthenticated(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  function switchMode(next) {
    setMode(next);
    setError("");
  }

  return (
    <div className="page auth-page">
      <div className="auth-card">
        <h1>Minhas Tasks</h1>
        <p className="subtitle">
          {mode === "login" ? "Entre para ver suas tasks." : "Crie sua conta para começar."}
        </p>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "login"}
            className={mode === "login" ? "auth-tab active" : "auth-tab"}
            onClick={() => switchMode("login")}
          >
            Entrar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "register"}
            className={mode === "register" ? "auth-tab active" : "auth-tab"}
            onClick={() => switchMode("register")}
          >
            Criar conta
          </button>
        </div>

        {error && (
          <div className="alert" role="alert">
            {error}
            <button onClick={() => setError("")} aria-label="Fechar aviso">×</button>
          </div>
        )}

        <form onSubmit={submit}>
          {mode === "register" && (
            <label>
              Nome
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Seu nome"
                autoComplete="name"
                maxLength={120}
                required
              />
            </label>
          )}
          <label>
            E-mail
            <input
              type="email"
              autoFocus={mode === "login"}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="voce@exemplo.com"
              autoComplete="email"
              required
            />
          </label>
          <label>
            Senha
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === "register" ? "Pelo menos 6 caracteres" : "Sua senha"}
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              minLength={mode === "register" ? 6 : undefined}
              required
            />
          </label>
          <button type="submit" className="btn btn-primary auth-submit" disabled={sending}>
            {sending ? "Aguarde…" : mode === "login" ? "Entrar" : "Criar conta"}
          </button>
        </form>

        <p className="auth-switch">
          {mode === "login" ? (
            <>
              Ainda não tem conta?{" "}
              <button type="button" className="link-btn" onClick={() => switchMode("register")}>
                Cadastre-se
              </button>
            </>
          ) : (
            <>
              Já tem conta?{" "}
              <button type="button" className="link-btn" onClick={() => switchMode("login")}>
                Faça login
              </button>
            </>
          )}
        </p>
      </div>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [dragOver, setDragOver] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api("/api/tasks");
      setTasks(data.tasks);
      setError("");
    } catch (err) {
      if (err.status === 401) setUser(null);
      else setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    api("/api/auth/me")
      .then(({ user }) => setUser(user))
      .catch(() => setUser(null))
      .finally(() => setCheckingSession(false));
  }, []);

  useEffect(() => {
    if (user) load();
    else {
      setTasks([]);
      setLoading(false);
    }
  }, [user, load]);

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST", body: "{}" });
    } catch {
      // Mesmo se a chamada falhar, volta para a tela de login.
    }
    setUser(null);
    setTasks([]);
    setShowForm(false);
  }

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (term && !`${t.title} ${t.description}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [tasks, search, priorityFilter]);

  const counts = useMemo(() => {
    const c = { todo: 0, doing: 0, done: 0 };
    for (const t of tasks) c[t.status] = (c[t.status] || 0) + 1;
    return c;
  }, [tasks]);

  function openNew(status = "todo") {
    setEditingId(null);
    setForm({ ...emptyForm, status });
    setShowForm(true);
  }

  function openEdit(task) {
    setEditingId(task.id);
    setForm({
      title: task.title,
      description: task.description || "",
      priority: task.priority,
      due_date: task.due_date || "",
      status: task.status,
    });
    setShowForm(true);
  }

  async function submitForm(e) {
    e.preventDefault();
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      const payload = { ...form, due_date: form.due_date || null };
      if (editingId) {
        const { task } = await api(`/api/tasks/${editingId}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        setTasks((prev) => prev.map((t) => (t.id === task.id ? task : t)));
      } else {
        const { task } = await api("/api/tasks", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        setTasks((prev) => [task, ...prev]);
      }
      setShowForm(false);
      setForm(emptyForm);
      setEditingId(null);
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function moveTask(task, status) {
    if (task.status === status) return;
    const previous = tasks;
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status } : t)));
    try {
      const { task: updated } = await api(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setTasks(previous);
      setError(err.message);
    }
  }

  async function deleteTask(task) {
    if (!window.confirm(`Excluir a task "${task.title}"?`)) return;
    const previous = tasks;
    setTasks((prev) => prev.filter((t) => t.id !== task.id));
    try {
      await api(`/api/tasks/${task.id}`, { method: "DELETE" });
    } catch (err) {
      setTasks(previous);
      setError(err.message);
    }
  }

  function onDrop(e, status) {
    e.preventDefault();
    setDragOver(null);
    const id = Number(e.dataTransfer.getData("text/plain"));
    const task = tasks.find((t) => t.id === id);
    if (task) moveTask(task, status);
  }

  if (checkingSession) {
    return (
      <div className="page">
        <p className="empty">Carregando…</p>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={setUser} />;
  }

  return (
    <div className="page">
      <header className="header">
        <div>
          <h1>Minhas Tasks</h1>
          <p className="subtitle">
            {tasks.length === 0
              ? "Nenhuma task ainda. Bora criar a primeira?"
              : `${counts.todo} a fazer · ${counts.doing} fazendo · ${counts.done} feitas`}
          </p>
        </div>
        <div className="header-actions">
          <span className="user-name" title={user.email}>Olá, {user.name}</span>
          <button className="btn" onClick={logout}>
            Sair
          </button>
          <button className="btn btn-primary" onClick={() => openNew()}>
            + Nova task
          </button>
        </div>
      </header>

      <div className="toolbar">
        <input
          type="search"
          placeholder="Buscar task…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Buscar task"
        />
        <select
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          aria-label="Filtrar por prioridade"
        >
          <option value="">Todas as prioridades</option>
          {PRIORITIES.map((p) => (
            <option key={p.value} value={p.value}>
              Prioridade {p.label.toLowerCase()}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="alert" role="alert">
          {error}
          <button onClick={() => setError("")} aria-label="Fechar aviso">×</button>
        </div>
      )}

      {loading ? (
        <p className="empty">Carregando…</p>
      ) : (
        <main className="board">
          {COLUMNS.map((col) => {
            const colTasks = visible.filter((t) => t.status === col.status);
            const idx = COLUMNS.findIndex((c) => c.status === col.status);
            return (
              <section
                key={col.status}
                className={`column ${dragOver === col.status ? "column-dragover" : ""}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(col.status);
                }}
                onDragLeave={() => setDragOver(null)}
                onDrop={(e) => onDrop(e, col.status)}
              >
                <div className="column-header">
                  <h2>
                    {col.emoji} {col.label}
                  </h2>
                  <span className="badge">{colTasks.length}</span>
                </div>

                <div className="cards">
                  {colTasks.length === 0 && <p className="empty">Nada por aqui.</p>}
                  {colTasks.map((task) => (
                    <article
                      key={task.id}
                      className={`card priority-${task.priority}`}
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData("text/plain", String(task.id))}
                    >
                      <div className="card-top">
                        <h3 className={task.status === "done" ? "done-title" : ""}>{task.title}</h3>
                        <span className={`pill pill-${task.priority}`}>
                          {PRIORITIES.find((p) => p.value === task.priority)?.label}
                        </span>
                      </div>
                      {task.description && <p className="description">{task.description}</p>}
                      {task.due_date && (
                        <p className={`due ${isOverdue(task) ? "overdue" : ""}`}>
                          📅 {formatDate(task.due_date)}
                          {isOverdue(task) ? " · atrasada" : ""}
                        </p>
                      )}
                      <div className="card-actions">
                        {idx > 0 && (
                          <button
                            className="btn btn-ghost"
                            onClick={() => moveTask(task, COLUMNS[idx - 1].status)}
                            title={`Mover para ${COLUMNS[idx - 1].label}`}
                          >
                            ← {COLUMNS[idx - 1].label}
                          </button>
                        )}
                        {idx < COLUMNS.length - 1 && (
                          <button
                            className="btn btn-ghost"
                            onClick={() => moveTask(task, COLUMNS[idx + 1].status)}
                            title={`Mover para ${COLUMNS[idx + 1].label}`}
                          >
                            {COLUMNS[idx + 1].label} →
                          </button>
                        )}
                        <span className="spacer" />
                        <button className="btn btn-ghost" onClick={() => openEdit(task)}>
                          Editar
                        </button>
                        <button className="btn btn-ghost btn-danger" onClick={() => deleteTask(task)}>
                          Excluir
                        </button>
                      </div>
                    </article>
                  ))}
                </div>

                <button className="btn btn-add" onClick={() => openNew(col.status)}>
                  + Adicionar em {col.label.toLowerCase()}
                </button>
              </section>
            );
          })}
        </main>
      )}

      {showForm && (
        <div className="modal-backdrop" onClick={() => setShowForm(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h2>{editingId ? "Editar task" : "Nova task"}</h2>
            <form onSubmit={submitForm}>
              <label>
                Título *
                <input
                  autoFocus
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Ex.: Revisar proposta do cliente"
                  maxLength={200}
                  required
                />
              </label>
              <label>
                Descrição
                <textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="Detalhes opcionais…"
                  rows={3}
                  maxLength={2000}
                />
              </label>
              <div className="form-row">
                <label>
                  Prioridade
                  <select
                    value={form.priority}
                    onChange={(e) => setForm({ ...form, priority: e.target.value })}
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Prazo
                  <input
                    type="date"
                    value={form.due_date}
                    onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                  />
                </label>
                <label>
                  Coluna
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value })}
                  >
                    {COLUMNS.map((c) => (
                      <option key={c.status} value={c.status}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn" onClick={() => setShowForm(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving || !form.title.trim()}>
                  {saving ? "Salvando…" : editingId ? "Salvar alterações" : "Criar task"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
