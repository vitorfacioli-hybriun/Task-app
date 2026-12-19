import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import {
  createSession,
  createTask,
  createUser,
  deleteSession,
  deleteTask,
  getSessionUser,
  getTask,
  getUserByEmail,
  listTasks,
  updateTask,
  usingPostgres,
} from "./db.js";

const scryptAsync = promisify(scrypt);

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(root, "dist");
const port = Number(process.env.PORT) || 3000;

const STATUSES = ["todo", "doing", "done"];
const PRIORITIES = ["baixa", "media", "alta"];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error("Corpo da requisição muito grande"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("JSON inválido"));
      }
    });
    req.on("error", reject);
  });
}


// ---- Autenticação (cadastro/login com nome, e-mail e senha) ----

const SESSION_COOKIE = "session";
const SESSION_DAYS = 30;

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

async function verifyPassword(password, stored) {
  const [scheme, saltB64, hashB64] = String(stored || "").split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scryptAsync(password, Buffer.from(saltB64, "base64"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function parseCookies(req) {
  const cookies = {};
  for (const part of String(req.headers.cookie || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) cookies[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return cookies;
}

function sessionTokenHash(token) {
  return createHash("sha256").update(token).digest("hex");
}

function sessionCookie(req, token, maxAgeSeconds) {
  const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

async function startSession(req, res, user) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await createSession(sessionTokenHash(token), user.id, expiresAt.toISOString());
  return { "Set-Cookie": sessionCookie(req, token, SESSION_DAYS * 24 * 60 * 60) };
}

async function currentUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  return getSessionUser(sessionTokenHash(token));
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

function validateTask(input, { partial = false } = {}) {
  const errors = [];
  const data = {};

  if (!partial || "title" in input) {
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (!title) errors.push("O título é obrigatório.");
    if (title.length > 200) errors.push("O título deve ter no máximo 200 caracteres.");
    data.title = title;
  }
  if ("description" in input) {
    data.description = typeof input.description === "string" ? input.description.trim() : "";
    if (data.description.length > 2000) errors.push("A descrição deve ter no máximo 2000 caracteres.");
  } else if (!partial) {
    data.description = "";
  }
  if ("priority" in input) {
    if (!PRIORITIES.includes(input.priority)) errors.push("Prioridade inválida.");
    else data.priority = input.priority;
  } else if (!partial) {
    data.priority = "media";
  }
  if ("status" in input) {
    if (!STATUSES.includes(input.status)) errors.push("Status inválido.");
    else data.status = input.status;
  } else if (!partial) {
    data.status = "todo";
  }
  if ("due_date" in input) {
    if (input.due_date === null || input.due_date === "") {
      data.due_date = null;
    } else if (/^\d{4}-\d{2}-\d{2}$/.test(input.due_date)) {
      data.due_date = input.due_date;
    } else {
      errors.push("Prazo inválido (use AAAA-MM-DD).");
    }
  } else if (!partial) {
    data.due_date = null;
  }

  return { data, errors };
}

async function handleApi(req, res, url) {
  const { pathname } = url;

  if (pathname === "/api/health" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, database: usingPostgres ? "postgres" : "sqlite" });
  }

  // ---- Cadastro, login, logout e sessão atual ----
  if (pathname === "/api/auth/register" && req.method === "POST") {
    const input = await readBody(req);
    const name = typeof input.name === "string" ? input.name.trim() : "";
    const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    const password = typeof input.password === "string" ? input.password : "";

    if (!name) return sendJson(res, 400, { error: "Informe seu nome." });
    if (name.length > 120) return sendJson(res, 400, { error: "O nome deve ter no máximo 120 caracteres." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return sendJson(res, 400, { error: "Informe um e-mail válido." });
    }
    if (password.length < 6) {
      return sendJson(res, 400, { error: "A senha deve ter pelo menos 6 caracteres." });
    }
    if (await getUserByEmail(email)) {
      return sendJson(res, 409, { error: "Já existe uma conta com esse e-mail. Faça login." });
    }

    let user;
    try {
      user = await createUser({ name, email, passwordHash: await hashPassword(password) });
    } catch (err) {
      // Corrida entre a checagem e o insert: e-mail único no banco.
      if (err.code === "23505" || /UNIQUE/i.test(err.message || "")) {
        return sendJson(res, 409, { error: "Já existe uma conta com esse e-mail. Faça login." });
      }
      throw err;
    }
    const headers = await startSession(req, res, user);
    return sendJson(res, 201, { user: publicUser(user) }, headers);
  }

  if (pathname === "/api/auth/login" && req.method === "POST") {
    const input = await readBody(req);
    const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    const password = typeof input.password === "string" ? input.password : "";

    const user = email ? await getUserByEmail(email) : null;
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return sendJson(res, 401, { error: "E-mail ou senha incorretos." });
    }
    const headers = await startSession(req, res, user);
    return sendJson(res, 200, { user: publicUser(user) }, headers);
  }

  if (pathname === "/api/auth/logout" && req.method === "POST") {
    const token = parseCookies(req)[SESSION_COOKIE];
    if (token) await deleteSession(sessionTokenHash(token));
    return sendJson(res, 200, { ok: true }, { "Set-Cookie": sessionCookie(req, "", 0) });
  }

  if (pathname === "/api/auth/me" && req.method === "GET") {
    const user = await currentUser(req);
    if (!user) return sendJson(res, 401, { error: "Você precisa fazer login." });
    return sendJson(res, 200, { user: publicUser(user) });
  }

  // ---- Tasks: exigem login e só enxergam as do próprio usuário ----
  if (pathname === "/api/tasks" || /^\/api\/tasks\/\d+$/.test(pathname)) {
    const user = await currentUser(req);
    if (!user) return sendJson(res, 401, { error: "Você precisa fazer login." });

    if (pathname === "/api/tasks" && req.method === "GET") {
      const search = (url.searchParams.get("search") || "").trim();
      const priority = url.searchParams.get("priority") || "";
      const status = url.searchParams.get("status") || "";
      const tasks = await listTasks(user.id, {
        search,
        priority: PRIORITIES.includes(priority) ? priority : "",
        status: STATUSES.includes(status) ? status : "",
      });
      return sendJson(res, 200, { tasks });
    }

    if (pathname === "/api/tasks" && req.method === "POST") {
      const input = await readBody(req);
      const { data, errors } = validateTask(input);
      if (errors.length) return sendJson(res, 400, { error: errors.join(" ") });
      const task = await createTask(user.id, data);
      return sendJson(res, 201, { task });
    }

    const match = pathname.match(/^\/api\/tasks\/(\d+)$/);
    if (match) {
      const id = Number(match[1]);
      const existing = await getTask(user.id, id);
      if (!existing) return sendJson(res, 404, { error: "Task não encontrada." });

      if (req.method === "GET") {
        return sendJson(res, 200, { task: existing });
      }

      if (req.method === "PUT" || req.method === "PATCH") {
        const input = await readBody(req);
        const { data, errors } = validateTask(input, { partial: req.method === "PATCH" });
        if (errors.length) return sendJson(res, 400, { error: errors.join(" ") });
        const merged = { ...existing, ...data };
        const task = await updateTask(user.id, id, merged);
        return sendJson(res, 200, { task });
      }

      if (req.method === "DELETE") {
        await deleteTask(user.id, id);
        res.writeHead(204);
        return res.end();
      }
    }
  }

  return sendJson(res, 404, { error: "Rota não encontrada." });
}

async function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const safePath = normalize(requested).replace(/^(\.\.[/\\])+/, "");
  const filePath = join(distDir, safePath);

  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("not a file");
    const content = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[extname(filePath)] || "application/octet-stream",
      "Cache-Control": safePath === "/index.html" ? "no-cache" : "public, max-age=31536000, immutable",
    });
    return res.end(content);
  } catch {
    // SPA fallback: qualquer rota do frontend devolve o index.html.
    try {
      const index = await readFile(join(distDir, "index.html"));
      res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-cache" });
      return res.end(index);
    } catch {
      return sendJson(res, 404, {
        error: "Frontend não buildado. Rode `npm run build` ou use `npm run dev`.",
      });
    }
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
    } else if (req.method === "GET" || req.method === "HEAD") {
      await serveStatic(req, res, url);
    } else {
      sendJson(res, 405, { error: "Método não permitido." });
    }
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 400, { error: err.message || "Erro interno." });
    else res.end();
  }
});

server.listen(port, () => {
  console.log(`Tasks app rodando em http://localhost:${port}`);
});
