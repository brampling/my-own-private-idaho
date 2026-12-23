import {
  Board,
  Category,
  Item,
  ItemWithTodos,
  Todo,
  CATEGORIES,
} from "./types";

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const now = () => Date.now();
const id = () => crypto.randomUUID();

/** Generate a fresh, URL-safe API key for a board. */
export function generateApiKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let b64 = btoa(String.fromCharCode(...bytes));
  b64 = b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `idaho_${b64}`;
}

/** SHA-256 hex digest — used to store API keys without keeping plaintext. */
export async function hashKey(key: string): Promise<string> {
  const data = new TextEncoder().encode(key);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

class NotFoundError extends Error {}
export const isNotFound = (e: unknown) => e instanceof NotFoundError;

function rowToItem(r: any): Item {
  return {
    id: r.id,
    board_id: r.board_id,
    title: r.title,
    notes: r.notes,
    category: r.category,
    position: r.position,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function rowToTodo(r: any): Todo {
  return {
    id: r.id,
    item_id: r.item_id,
    text: r.text,
    done: !!r.done,
    position: r.position,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Boards (admin operations)
// ---------------------------------------------------------------------------

export async function createBoard(
  db: D1Database,
  name: string
): Promise<{ board: Board; apiKey: string }> {
  const apiKey = generateApiKey();
  const boardId = id();
  const ts = now();
  await db
    .prepare(
      "INSERT INTO boards (id, name, key_hash, created_at) VALUES (?, ?, ?, ?)"
    )
    .bind(boardId, name, await hashKey(apiKey), ts)
    .run();
  return { board: { id: boardId, name, created_at: ts }, apiKey };
}

export async function listBoards(db: D1Database): Promise<Board[]> {
  const { results } = await db
    .prepare("SELECT id, name, created_at FROM boards ORDER BY created_at")
    .all();
  return results as unknown as Board[];
}

export async function deleteBoard(db: D1Database, boardId: string): Promise<void> {
  const res = await db.prepare("DELETE FROM boards WHERE id = ?").bind(boardId).run();
  if (!res.meta.changes) throw new NotFoundError("board not found");
}

/** Resolve a board from its plaintext API key, or null if unknown. */
export async function getBoardByKey(
  db: D1Database,
  apiKey: string
): Promise<Board | null> {
  const row = await db
    .prepare("SELECT id, name, created_at FROM boards WHERE key_hash = ?")
    .bind(await hashKey(apiKey))
    .first();
  return (row as unknown as Board) ?? null;
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

async function nextItemPosition(
  db: D1Database,
  boardId: string,
  category: Category
): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COALESCE(MAX(position), 0) AS max FROM items WHERE board_id = ? AND category = ?"
    )
    .bind(boardId, category)
    .first<{ max: number }>();
  return (row?.max ?? 0) + 1;
}

export async function listItems(
  db: D1Database,
  boardId: string,
  category?: Category
): Promise<Item[]> {
  const stmt = category
    ? db
        .prepare(
          "SELECT * FROM items WHERE board_id = ? AND category = ? ORDER BY position"
        )
        .bind(boardId, category)
    : db
        .prepare(
          "SELECT * FROM items WHERE board_id = ? ORDER BY category, position"
        )
        .bind(boardId);
  const { results } = await stmt.all();
  return (results as any[]).map(rowToItem);
}

export async function getItem(
  db: D1Database,
  boardId: string,
  itemId: string
): Promise<ItemWithTodos> {
  const row = await db
    .prepare("SELECT * FROM items WHERE id = ? AND board_id = ?")
    .bind(itemId, boardId)
    .first();
  if (!row) throw new NotFoundError("item not found");
  const item = rowToItem(row);
  const { results } = await db
    .prepare("SELECT * FROM todos WHERE item_id = ? ORDER BY position")
    .bind(itemId)
    .all();
  return { ...item, todos: (results as any[]).map(rowToTodo) };
}

export async function createItem(
  db: D1Database,
  boardId: string,
  input: { title: string; notes?: string; category?: Category }
): Promise<Item> {
  const category = input.category ?? "inbox";
  const itemId = id();
  const ts = now();
  const position = await nextItemPosition(db, boardId, category);
  await db
    .prepare(
      `INSERT INTO items (id, board_id, title, notes, category, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(itemId, boardId, input.title, input.notes ?? "", category, position, ts, ts)
    .run();
  return {
    id: itemId,
    board_id: boardId,
    title: input.title,
    notes: input.notes ?? "",
    category,
    position,
    created_at: ts,
    updated_at: ts,
  };
}

export async function updateItem(
  db: D1Database,
  boardId: string,
  itemId: string,
  patch: { title?: string; notes?: string }
): Promise<Item> {
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (patch.title !== undefined) {
    sets.push("title = ?");
    vals.push(patch.title);
  }
  if (patch.notes !== undefined) {
    sets.push("notes = ?");
    vals.push(patch.notes);
  }
  if (sets.length) {
    sets.push("updated_at = ?");
    vals.push(now());
    const res = await db
      .prepare(`UPDATE items SET ${sets.join(", ")} WHERE id = ? AND board_id = ?`)
      .bind(...vals, itemId, boardId)
      .run();
    if (!res.meta.changes) throw new NotFoundError("item not found");
  }
  return getItem(db, boardId, itemId);
}

/**
 * Move an item to a category and, optionally, to a specific slot within it.
 * `index` is 1-based (1 = top) and is clamped to the column's bounds; when
 * omitted the item is appended to the end of the target category. The whole
 * target column is renumbered to clean 1..n positions so ordering never drifts.
 */
export async function moveItem(
  db: D1Database,
  boardId: string,
  itemId: string,
  input: { category: Category; index?: number }
): Promise<Item> {
  // Confirm the item exists in this board and note its current column.
  const cur = await db
    .prepare("SELECT category FROM items WHERE id = ? AND board_id = ?")
    .bind(itemId, boardId)
    .first<{ category: Category }>();
  if (!cur) throw new NotFoundError("item not found");

  // Current order of the target column, excluding the item being moved.
  const { results } = await db
    .prepare(
      "SELECT id FROM items WHERE board_id = ? AND category = ? AND id <> ? ORDER BY position"
    )
    .bind(boardId, input.category, itemId)
    .all();
  const ids = (results as any[]).map((r) => r.id as string);

  const target =
    input.index == null
      ? ids.length // append
      : Math.max(0, Math.min(ids.length, input.index - 1)); // 1-based -> 0-based, clamped
  ids.splice(target, 0, itemId);

  await reorderItems(db, boardId, input.category, ids);

  // On a cross-category move, renumber the source column so it stays 1..n
  // (the moved item left a gap behind).
  if (cur.category !== input.category) {
    const { results: srcRows } = await db
      .prepare(
        "SELECT id FROM items WHERE board_id = ? AND category = ? ORDER BY position"
      )
      .bind(boardId, cur.category)
      .all();
    await reorderItems(db, boardId, cur.category, (srcRows as any[]).map((r) => r.id));
  }

  return getItem(db, boardId, itemId);
}

export async function reorderItems(
  db: D1Database,
  boardId: string,
  category: Category,
  orderedIds: string[]
): Promise<void> {
  const ts = now();
  const stmts = orderedIds.map((itemId, i) =>
    db
      .prepare(
        "UPDATE items SET position = ?, category = ?, updated_at = ? WHERE id = ? AND board_id = ?"
      )
      .bind(i + 1, category, ts, itemId, boardId)
  );
  if (stmts.length) await db.batch(stmts);
}

export async function deleteItem(
  db: D1Database,
  boardId: string,
  itemId: string
): Promise<void> {
  const res = await db
    .prepare("DELETE FROM items WHERE id = ? AND board_id = ?")
    .bind(itemId, boardId)
    .run();
  if (!res.meta.changes) throw new NotFoundError("item not found");
}

/** Whole board grouped by category, each item carrying its todos. */
export async function boardSnapshot(
  db: D1Database,
  boardId: string
): Promise<Record<Category, ItemWithTodos[]>> {
  const { results: itemRows } = await db
    .prepare("SELECT * FROM items WHERE board_id = ? ORDER BY category, position")
    .bind(boardId)
    .all();
  const { results: todoRows } = await db
    .prepare(
      `SELECT t.* FROM todos t
       JOIN items i ON i.id = t.item_id
       WHERE i.board_id = ? ORDER BY t.position`
    )
    .bind(boardId)
    .all();

  const todosByItem = new Map<string, Todo[]>();
  for (const r of todoRows as any[]) {
    const t = rowToTodo(r);
    const arr = todosByItem.get(t.item_id) ?? [];
    arr.push(t);
    todosByItem.set(t.item_id, arr);
  }

  const grouped = Object.fromEntries(
    CATEGORIES.map((c) => [c, [] as ItemWithTodos[]])
  ) as Record<Category, ItemWithTodos[]>;

  for (const r of itemRows as any[]) {
    const item = rowToItem(r);
    grouped[item.category].push({ ...item, todos: todosByItem.get(item.id) ?? [] });
  }
  return grouped;
}

// ---------------------------------------------------------------------------
// Todos
// ---------------------------------------------------------------------------

/** Confirm an item belongs to the board (guards todo operations by item id). */
async function assertItemInBoard(
  db: D1Database,
  boardId: string,
  itemId: string
): Promise<void> {
  const row = await db
    .prepare("SELECT 1 AS ok FROM items WHERE id = ? AND board_id = ?")
    .bind(itemId, boardId)
    .first();
  if (!row) throw new NotFoundError("item not found");
}

/** Look up which item a todo belongs to, scoped to the board. */
async function todoItemId(
  db: D1Database,
  boardId: string,
  todoId: string
): Promise<string> {
  const row = await db
    .prepare(
      `SELECT t.item_id AS item_id FROM todos t
       JOIN items i ON i.id = t.item_id
       WHERE t.id = ? AND i.board_id = ?`
    )
    .bind(todoId, boardId)
    .first<{ item_id: string }>();
  if (!row) throw new NotFoundError("todo not found");
  return row.item_id;
}

export async function addTodo(
  db: D1Database,
  boardId: string,
  itemId: string,
  text: string
): Promise<Todo> {
  await assertItemInBoard(db, boardId, itemId);
  const posRow = await db
    .prepare("SELECT COALESCE(MAX(position), 0) AS max FROM todos WHERE item_id = ?")
    .bind(itemId)
    .first<{ max: number }>();
  const position = (posRow?.max ?? 0) + 1;
  const todoId = id();
  const ts = now();
  await db
    .prepare(
      `INSERT INTO todos (id, item_id, text, done, position, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?, ?)`
    )
    .bind(todoId, itemId, text, position, ts, ts)
    .run();
  return {
    id: todoId,
    item_id: itemId,
    text,
    done: false,
    position,
    created_at: ts,
    updated_at: ts,
  };
}

export async function updateTodo(
  db: D1Database,
  boardId: string,
  todoId: string,
  patch: { text?: string; done?: boolean }
): Promise<Todo> {
  const itemId = await todoItemId(db, boardId, todoId);
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (patch.text !== undefined) {
    sets.push("text = ?");
    vals.push(patch.text);
  }
  if (patch.done !== undefined) {
    sets.push("done = ?");
    vals.push(patch.done ? 1 : 0);
  }
  if (sets.length) {
    sets.push("updated_at = ?");
    vals.push(now());
    await db
      .prepare(`UPDATE todos SET ${sets.join(", ")} WHERE id = ?`)
      .bind(...vals, todoId)
      .run();
  }
  const row = await db.prepare("SELECT * FROM todos WHERE id = ?").bind(todoId).first();
  void itemId;
  return rowToTodo(row);
}

export async function deleteTodo(
  db: D1Database,
  boardId: string,
  todoId: string
): Promise<void> {
  await todoItemId(db, boardId, todoId); // scope check (throws if not in board)
  await db.prepare("DELETE FROM todos WHERE id = ?").bind(todoId).run();
}
