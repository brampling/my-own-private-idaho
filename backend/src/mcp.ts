// Minimal MCP server implemented directly on the Worker (Streamable HTTP,
// JSON responses). Auth is handled upstream: this module only runs once a board
// has been resolved from the caller's API key.
//
// The same tool surface is mirrored by the local stdio server in ../../mcp,
// which talks to the REST API instead of the database.

import * as db from "./db";
import { Board, Category, isCategory } from "./types";

const SERVER_INFO = { name: "idaho-kanban", version: "0.1.0" };
const PROTOCOL_VERSION = "2024-11-05";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: any;
}

interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: any, ctx: { db: D1Database; board: Board }) => Promise<unknown>;
}

const categoryEnum = {
  type: "string",
  enum: ["inbox", "now", "next", "waiting", "done"],
};

export const TOOLS: ToolDef[] = [
  {
    name: "list_board",
    description:
      "Get the whole kanban board: every item grouped by category (inbox, now, next, waiting, done), each with its to-do checklist.",
    inputSchema: { type: "object", properties: {} },
    run: (_args, { db: d, board }) => db.boardSnapshot(d, board.id),
  },
  {
    name: "get_item",
    description: "Get a single item by id, including its to-do checklist.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    run: (a, { db: d, board }) => db.getItem(d, board.id, a.id),
  },
  {
    name: "add_item",
    description:
      "Add a new kanban item. Defaults to the inbox category unless one is given.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        notes: { type: "string" },
        category: categoryEnum,
      },
      required: ["title"],
    },
    run: (a, { db: d, board }) =>
      db.createItem(d, board.id, {
        title: a.title,
        notes: a.notes,
        category: coerceCategory(a.category),
      }),
  },
  {
    name: "update_item",
    description: "Edit an item's title and/or notes.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        notes: { type: "string" },
      },
      required: ["id"],
    },
    run: (a, { db: d, board }) =>
      db.updateItem(d, board.id, a.id, { title: a.title, notes: a.notes }),
  },
  {
    name: "move_item",
    description:
      "Move an item to a category (inbox, now, next, waiting, done) and optionally to a specific slot within it. `position` is a 1-based index (1 = top of the column); omit it to append to the end. The column is renumbered so positions stay 1..n.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        category: categoryEnum,
        position: {
          type: "integer",
          minimum: 1,
          description: "1-based slot within the target column; omit to append.",
        },
      },
      required: ["id", "category"],
    },
    run: (a, { db: d, board }) =>
      db.moveItem(d, board.id, a.id, {
        category: requireCategory(a.category),
        index: typeof a.position === "number" ? a.position : undefined,
      }),
  },
  {
    name: "delete_item",
    description: "Delete an item and its to-do checklist.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    run: async (a, { db: d, board }) => {
      await db.deleteItem(d, board.id, a.id);
      return { deleted: a.id };
    },
  },
  {
    name: "add_todo",
    description: "Add a to-do entry to an item's checklist.",
    inputSchema: {
      type: "object",
      properties: { item_id: { type: "string" }, text: { type: "string" } },
      required: ["item_id", "text"],
    },
    run: (a, { db: d, board }) => db.addTodo(d, board.id, a.item_id, a.text),
  },
  {
    name: "update_todo",
    description:
      "Edit a to-do: change its text and/or mark it done or not done via the `done` boolean.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string" },
        text: { type: "string" },
        done: { type: "boolean" },
      },
      required: ["id"],
    },
    run: (a, { db: d, board }) =>
      db.updateTodo(d, board.id, a.id, { text: a.text, done: a.done }),
  },
  {
    name: "delete_todo",
    description: "Delete a to-do entry from a checklist.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    run: async (a, { db: d, board }) => {
      await db.deleteTodo(d, board.id, a.id);
      return { deleted: a.id };
    },
  },
];

function coerceCategory(v: unknown): Category | undefined {
  return isCategory(v) ? v : undefined;
}
function requireCategory(v: unknown): Category {
  if (!isCategory(v)) throw new Error(`invalid category: ${String(v)}`);
  return v;
}

const TOOLS_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

function result(id: JsonRpcRequest["id"], value: unknown) {
  return { jsonrpc: "2.0", id, result: value };
}
function error(id: JsonRpcRequest["id"], code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

/**
 * Handle a single JSON-RPC message. Returns the response object, or null for
 * notifications (which get an HTTP 202 with no body).
 */
async function handleMessage(
  msg: JsonRpcRequest,
  ctx: { db: D1Database; board: Board }
): Promise<object | null> {
  switch (msg.method) {
    case "initialize":
      return result(msg.id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
    case "notifications/initialized":
    case "notifications/cancelled":
      return null;
    case "ping":
      return result(msg.id, {});
    case "tools/list":
      return result(msg.id, {
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
        })),
      });
    case "tools/call": {
      const tool = TOOLS_BY_NAME.get(msg.params?.name);
      if (!tool) return error(msg.id, -32602, `unknown tool: ${msg.params?.name}`);
      try {
        const value = await tool.run(msg.params?.arguments ?? {}, ctx);
        return result(msg.id, {
          content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
        });
      } catch (e) {
        return result(msg.id, {
          content: [{ type: "text", text: `Error: ${(e as Error).message}` }],
          isError: true,
        });
      }
    }
    default:
      return error(msg.id, -32601, `method not found: ${msg.method}`);
  }
}

/** Entry point wired into the Worker's POST /mcp route. */
export async function handleMcp(
  request: Request,
  ctx: { db: D1Database; board: Board }
): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(error(null, -32700, "parse error"), { status: 400 });
  }

  // A batch is an array; a single call is one object.
  if (Array.isArray(body)) {
    const responses = (
      await Promise.all(body.map((m) => handleMessage(m as JsonRpcRequest, ctx)))
    ).filter(Boolean);
    return responses.length
      ? Response.json(responses)
      : new Response(null, { status: 202 });
  }

  const response = await handleMessage(body as JsonRpcRequest, ctx);
  return response ? Response.json(response) : new Response(null, { status: 202 });
}
