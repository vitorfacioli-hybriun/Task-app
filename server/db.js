// Camada de banco com duas implementações atrás da mesma interface:
// - Postgres (driver `pg`) quando DATABASE_URL existe — é o caso na Upbase,
//   onde o banco gerenciado injeta a conexão nessa variável.
// - SQLite (node:sqlite, embutido) como fallback local, para rodar e testar
//   sem Postgres. O caminho do arquivo pode vir de DATABASE_PATH.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export const usingPostgres = Boolean(process.env.DATABASE_URL);

let query; // (sql, params) => Promise<rows[]>; placeholders sempre "?"
let insertReturningId; // (sql, params) => Promise<id>

if (usingPostgres) {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

  const toPg = (sql) => {
    let i = 0;
    return sql.replace(/\?/g, () => `$${++i}`);
  };
  query = async (sql, params = []) => (await pool.query(toPg(sql), params)).rows;
  insertReturningId = async (sql, params = []) => {
    const rows = await query(`${sql} RETURNING id`, params);
    return rows[0].id;
  };

  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await query(`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  await query(`
    CREATE TABLE IF NOT EXISTS tasks (
      id SERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'media'
        CHECK (priority IN ('baixa', 'media', 'alta')),
      due_date DATE,
      status TEXT NOT NULL DEFAULT 'todo'
        CHECK (status IN ('todo', 'doing', 'done')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
  // Bancos criados antes do login não tinham user_id.
  await query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE`);
  await query(`CREATE INDEX IF NOT EXISTS idx_tasks_user_status ON tasks(user_id, status)`);
  await query(`CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`);
} else {
  const { DatabaseSync } = await import("node:sqlite");
  const dbPath = process.env.DATABASE_PATH || join(root, "data", "tasks.db");
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'media'
        CHECK (priority IN ('baixa', 'media', 'alta')),
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'todo'
        CHECK (status IN ('todo', 'doing', 'done')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Bancos locais criados antes do login não tinham user_id.
  const columns = db.prepare("PRAGMA table_info(tasks)").all().map((c) => c.name);
  if (!columns.includes("user_id")) {
    db.exec("ALTER TABLE tasks ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tasks_user_status ON tasks(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  `);

  query = async (sql, params = []) => {
    const stmt = db.prepare(sql);
    if (/^\s*(SELECT|WITH)/i.test(sql)) return stmt.all(...params);
    stmt.run(...params);
    return [];
  };
  insertReturningId = async (sql, params = []) => {
    const result = db.prepare(sql).run(...params);
    return Number(result.lastInsertRowid);
  };
}

// ---- Usuários e sessões ----

export async function createUser({ name, email, passwordHash }) {
  const id = await insertReturningId(
    "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
    [name, email, passwordHash],
  );
  return getUserById(id);
}

export async function getUserByEmail(email) {
  const rows = await query("SELECT * FROM users WHERE email = ?", [email]);
  return rows[0] || null;
}

export async function getUserById(id) {
  const rows = await query("SELECT id, name, email FROM users WHERE id = ?", [id]);
  return rows[0] || null;
}

export async function createSession(tokenHash, userId, expiresAtIso) {
  await query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
    [tokenHash, userId, expiresAtIso],
  );
}

export async function getSessionUser(tokenHash) {
  const rows = await query(
    `SELECT u.id, u.name, u.email, s.expires_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    [tokenHash],
  );
  const row = rows[0];
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await deleteSession(tokenHash);
    return null;
  }
  return { id: row.id, name: row.name, email: row.email };
}

export async function deleteSession(tokenHash) {
  await query("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
}

// ---- Tasks (sempre escopadas pelo dono) ----

const TASK_COLUMNS = usingPostgres
  ? "id, user_id, title, description, priority, due_date::text AS due_date, status, created_at, updated_at"
  : "id, user_id, title, description, priority, due_date, status, created_at, updated_at";

export async function listTasks(userId, { search = "", priority = "", status = "" } = {}) {
  const like = usingPostgres ? "ILIKE" : "LIKE";
  const where = ["user_id = ?"];
  const params = [userId];
  if (search) {
    where.push(`(title ${like} ? OR description ${like} ?)`);
    params.push(`%${search}%`, `%${search}%`);
  }
  if (priority) {
    where.push("priority = ?");
    params.push(priority);
  }
  if (status) {
    where.push("status = ?");
    params.push(status);
  }
  return query(
    `SELECT ${TASK_COLUMNS} FROM tasks WHERE ${where.join(" AND ")}
     ORDER BY CASE priority WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END,
              due_date IS NULL, due_date, created_at DESC`,
    params,
  );
}

export async function getTask(userId, id) {
  const rows = await query(
    `SELECT ${TASK_COLUMNS} FROM tasks WHERE id = ? AND user_id = ?`,
    [id, userId],
  );
  return rows[0] || null;
}

export async function createTask(userId, data) {
  const id = await insertReturningId(
    `INSERT INTO tasks (user_id, title, description, priority, due_date, status)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, data.title, data.description, data.priority, data.due_date, data.status],
  );
  return getTask(userId, id);
}

export async function updateTask(userId, id, data) {
  const now = usingPostgres ? "now()" : "datetime('now')";
  await query(
    `UPDATE tasks
     SET title = ?, description = ?, priority = ?, due_date = ?, status = ?,
         updated_at = ${now}
     WHERE id = ? AND user_id = ?`,
    [data.title, data.description, data.priority, data.due_date, data.status, id, userId],
  );
  return getTask(userId, id);
}

export async function deleteTask(userId, id) {
  await query("DELETE FROM tasks WHERE id = ? AND user_id = ?", [id, userId]);
}
