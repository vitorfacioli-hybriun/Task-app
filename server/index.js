import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { db } from "./db.js";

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

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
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

function getTask(id) {
  return db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) || null;
}

async function handleApi(req, res, url) {
  const { pathname } = url;

  if (pathname === "/api/health" && req.method === "GET") {
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === "/api/tasks" && req.method === "GET") {
    const search = (url.searchParams.get("search") || "").trim();
    const priority = url.searchParams.get("priority") || "";
    const status = url.searchParams.get("status") || "";

    const where = [];
    const params = [];
    if (search) {
      where.push("(title LIKE ? OR description LIKE ?)");
      params.push(`%${search}%`, `%${search}%`);
    }
    if (PRIORITIES.includes(priority)) {
      where.push("priority = ?");
      params.push(priority);
    }
    if (STATUSES.includes(status)) {
      where.push("status = ?");
      params.push(status);
    }

    const sql = `SELECT * FROM tasks ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY CASE priority WHEN 'alta' THEN 0 WHEN 'media' THEN 1 ELSE 2 END,
               due_date IS NULL, due_date, created_at DESC`;
    const tasks = db.prepare(sql).all(...params);
    return sendJson(res, 200, { tasks });
  }

  if (pathname === "/api/tasks" && req.method === "POST") {
    const input = await readBody(req);
    const { data, errors } = validateTask(input);
    if (errors.length) return sendJson(res, 400, { error: errors.join(" ") });

    const result = db
      .prepare(
        `INSERT INTO tasks (title, description, priority, due_date, status)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(data.title, data.description, data.priority, data.due_date, data.status);

    return sendJson(res, 201, { task: getTask(Number(result.lastInsertRowid)) });
  }

  const match = pathname.match(/^\/api\/tasks\/(\d+)$/);
  if (match) {
    const id = Number(match[1]);
    const existing = getTask(id);
    if (!existing) return sendJson(res, 404, { error: "Task não encontrada." });

    if (req.method === "GET") {
      return sendJson(res, 200, { task: existing });
    }

    if (req.method === "PUT" || req.method === "PATCH") {
      const input = await readBody(req);
      const { data, errors } = validateTask(input, { partial: req.method === "PATCH" });
      if (errors.length) return sendJson(res, 400, { error: errors.join(" ") });

      const merged = { ...existing, ...data };
      db.prepare(
        `UPDATE tasks
         SET title = ?, description = ?, priority = ?, due_date = ?, status = ?,
             updated_at = datetime('now')
         WHERE id = ?`,
      ).run(merged.title, merged.description, merged.priority, merged.due_date, merged.status, id);

      return sendJson(res, 200, { task: getTask(id) });
    }

    if (req.method === "DELETE") {
      db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
      res.writeHead(204);
      return res.end();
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
