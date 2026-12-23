import { Hono } from "hono";
import { cors } from "hono/cors";
import * as db from "./db";
import { handleMcp } from "./mcp";
import { Board, Env, isCategory } from "./types";

type Vars = { board: Board };
const app = new Hono<{ Bindings: Env; Variables: Vars }>();

app.use("*", cors());

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function bearer(c: { req: { header: (k: string) => string | undefined } }): string | null {
  const h = c.req.header("Authorization") ?? "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

/** Constant-time-ish string compare to avoid trivial timing leaks. */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}

// ---------------------------------------------------------------------------
// Auth middleware
// ---------------------------------------------------------------------------

// Board API key -> resolves the tenant for all /board, /items, /todos, /mcp routes.
async function requireBoard(c: any, next: any) {
  const key = bearer(c);
  if (!key) return c.json({ error: "missing API key" }, 401);
  const board = await db.getBoardByKey(c.env.DB, key);
  if (!board) return c.json({ error: "invalid API key" }, 401);
  c.set("board", board);
  await next();
}

// Admin bootstrap token -> only for creating/listing/deleting boards.
async function requireAdmin(c: any, next: any) {
  const token = bearer(c);
  const expected = c.env.ADMIN_TOKEN;
  if (!expected) return c.json({ error: "admin not configured" }, 500);
  if (!token || !safeEqual(token, expected)) {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
}

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

app.get("/", (c) => c.text("idaho kanban backend — ok"));
app.get("/health", (c) => c.json({ ok: true }));

// ---------------------------------------------------------------------------
// Admin — board management (bootstrap token)
// ---------------------------------------------------------------------------

app.post("/admin/boards", requireAdmin, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = (body.name ?? "").toString().trim();
  if (!name) return c.json({ error: "name is required" }, 400);
  const { board, apiKey } = await db.createBoard(c.env.DB, name);
  // apiKey is returned exactly once and never stored in plaintext.
  return c.json({ board, apiKey }, 201);
});

app.get("/admin/boards", requireAdmin, async (c) => {
  return c.json({ boards: await db.listBoards(c.env.DB) });
});

app.delete("/admin/boards/:id", requireAdmin, async (c) => {
  try {
    await db.deleteBoard(c.env.DB, c.req.param("id"));
    return c.json({ ok: true });
  } catch (e) {
    return c.json({ error: (e as Error).message }, db.isNotFound(e) ? 404 : 500);
  }
});

// ---------------------------------------------------------------------------
// Board-scoped REST API (board API key)
// ---------------------------------------------------------------------------

const api = new Hono<{ Bindings: Env; Variables: Vars }>();
api.use("*", requireBoard);

const fail = (c: any, e: unknown) =>
  c.json({ error: (e as Error).message }, db.isNotFound(e) ? 404 : 400);

api.get("/board", async (c) => {
  const board = c.get("board");
  return c.json({ board, categories: await db.boardSnapshot(c.env.DB, board.id) });
});

api.get("/items", async (c) => {
  const board = c.get("board");
  const cat = c.req.query("category");
  if (cat && !isCategory(cat)) return c.json({ error: "invalid category" }, 400);
  return c.json({ items: await db.listItems(c.env.DB, board.id, cat as any) });
});

api.post("/items", async (c) => {
  const board = c.get("board");
  const body = await c.req.json().catch(() => ({}));
  const title = (body.title ?? "").toString().trim();
  if (!title) return c.json({ error: "title is required" }, 400);
  if (body.category !== undefined && !isCategory(body.category)) {
    return c.json({ error: "invalid category" }, 400);
  }
  const item = await db.createItem(c.env.DB, board.id, {
    title,
    notes: body.notes,
    category: body.category,
  });
  return c.json({ item }, 201);
});

api.get("/items/:id", async (c) => {
  const board = c.get("board");
  try {
    return c.json({ item: await db.getItem(c.env.DB, board.id, c.req.param("id")) });
  } catch (e) {
    return fail(c, e);
  }
});

api.patch("/items/:id", async (c) => {
  const board = c.get("board");
  const body = await c.req.json().catch(() => ({}));
  try {
    const item = await db.updateItem(c.env.DB, board.id, c.req.param("id"), {
      title: body.title,
      notes: body.notes,
    });
    return c.json({ item });
  } catch (e) {
    return fail(c, e);
  }
});

api.post("/items/:id/move", async (c) => {
  const board = c.get("board");
  const body = await c.req.json().catch(() => ({}));
  if (!isCategory(body.category)) return c.json({ error: "invalid category" }, 400);
  // `position` is a 1-based slot within the target column; omit it to append.
  if (body.position !== undefined && !Number.isInteger(body.position)) {
    return c.json({ error: "position must be a 1-based integer" }, 400);
  }
  try {
    const item = await db.moveItem(c.env.DB, board.id, c.req.param("id"), {
      category: body.category,
      index: typeof body.position === "number" ? body.position : undefined,
    });
    return c.json({ item });
  } catch (e) {
    return fail(c, e);
  }
});

api.post("/items/reorder", async (c) => {
  const board = c.get("board");
  const body = await c.req.json().catch(() => ({}));
  if (!isCategory(body.category)) return c.json({ error: "invalid category" }, 400);
  if (!Array.isArray(body.ids)) return c.json({ error: "ids array required" }, 400);
  await db.reorderItems(c.env.DB, board.id, body.category, body.ids.map(String));
  return c.json({ ok: true });
});

api.delete("/items/:id", async (c) => {
  const board = c.get("board");
  try {
    await db.deleteItem(c.env.DB, board.id, c.req.param("id"));
    return c.json({ ok: true });
  } catch (e) {
    return fail(c, e);
  }
});

api.post("/items/:id/todos", async (c) => {
  const board = c.get("board");
  const body = await c.req.json().catch(() => ({}));
  const text = (body.text ?? "").toString().trim();
  if (!text) return c.json({ error: "text is required" }, 400);
  try {
    const todo = await db.addTodo(c.env.DB, board.id, c.req.param("id"), text);
    return c.json({ todo }, 201);
  } catch (e) {
    return fail(c, e);
  }
});

api.patch("/todos/:id", async (c) => {
  const board = c.get("board");
  const body = await c.req.json().catch(() => ({}));
  try {
    const todo = await db.updateTodo(c.env.DB, board.id, c.req.param("id"), {
      text: body.text,
      done: typeof body.done === "boolean" ? body.done : undefined,
    });
    return c.json({ todo });
  } catch (e) {
    return fail(c, e);
  }
});

api.delete("/todos/:id", async (c) => {
  const board = c.get("board");
  try {
    await db.deleteTodo(c.env.DB, board.id, c.req.param("id"));
    return c.json({ ok: true });
  } catch (e) {
    return fail(c, e);
  }
});

app.route("/", api);

// ---------------------------------------------------------------------------
// Remote MCP endpoint (board API key). Streamable HTTP, JSON responses.
// ---------------------------------------------------------------------------

app.post("/mcp", requireBoard, async (c) => {
  const board = c.get("board");
  return handleMcp(c.req.raw, { db: c.env.DB, board });
});

export default app;
