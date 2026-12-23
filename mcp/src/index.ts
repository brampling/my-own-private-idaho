#!/usr/bin/env node
/**
 * Local stdio MCP server for the idaho kanban backend.
 *
 * It exposes the same tool surface as the Worker's remote MCP endpoint, but
 * reaches the board over the public REST API. Which board it sees is decided
 * entirely by IDAHO_API_KEY — point one instance at your work key and another
 * at your home key.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const API_URL = (process.env.IDAHO_API_URL ?? "").replace(/\/$/, "");
const API_KEY = process.env.IDAHO_API_KEY ?? "";

if (!API_URL || !API_KEY) {
  console.error(
    "idaho-mcp: IDAHO_API_URL and IDAHO_API_KEY must be set in the environment."
  );
  process.exit(1);
}

const CATEGORIES = ["inbox", "now", "next", "waiting", "done"] as const;

async function api(
  method: string,
  path: string,
  body?: unknown
): Promise<unknown> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(data?.error ? String(data.error) : `HTTP ${res.status}`);
  }
  return data;
}

/** Wrap a handler so its JSON result is returned as MCP text content. */
function tool(fn: () => Promise<unknown>) {
  return async () => {
    try {
      const value = await fn();
      return {
        content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
      };
    } catch (e) {
      return {
        content: [{ type: "text" as const, text: `Error: ${(e as Error).message}` }],
        isError: true,
      };
    }
  };
}

const server = new McpServer({ name: "idaho-kanban", version: "0.1.0" });

server.tool(
  "list_board",
  "Get the whole kanban board: every item grouped by category (inbox, now, next, waiting, done), each with its to-do checklist.",
  {},
  tool(() => api("GET", "/board"))
);

server.tool(
  "get_item",
  "Get a single item by id, including its to-do checklist.",
  { id: z.string() },
  (a) => tool(() => api("GET", `/items/${a.id}`))()
);

server.tool(
  "add_item",
  "Add a new kanban item. Defaults to the inbox category unless one is given.",
  {
    title: z.string(),
    notes: z.string().optional(),
    category: z.enum(CATEGORIES).optional(),
  },
  (a) =>
    tool(() =>
      api("POST", "/items", { title: a.title, notes: a.notes, category: a.category })
    )()
);

server.tool(
  "update_item",
  "Edit an item's title and/or notes.",
  { id: z.string(), title: z.string().optional(), notes: z.string().optional() },
  (a) =>
    tool(() => api("PATCH", `/items/${a.id}`, { title: a.title, notes: a.notes }))()
);

server.tool(
  "move_item",
  "Move an item to a category (inbox, now, next, waiting, done) and optionally to a specific slot within it. `position` is a 1-based index (1 = top); omit it to append to the end.",
  {
    id: z.string(),
    category: z.enum(CATEGORIES),
    position: z.number().int().min(1).optional(),
  },
  (a) =>
    tool(() =>
      api("POST", `/items/${a.id}/move`, {
        category: a.category,
        position: a.position,
      })
    )()
);

server.tool(
  "delete_item",
  "Delete an item and its to-do checklist.",
  { id: z.string() },
  (a) => tool(() => api("DELETE", `/items/${a.id}`))()
);

server.tool(
  "add_todo",
  "Add a to-do entry to an item's checklist.",
  { item_id: z.string(), text: z.string() },
  (a) => tool(() => api("POST", `/items/${a.item_id}/todos`, { text: a.text }))()
);

server.tool(
  "update_todo",
  "Edit a to-do: change its text and/or mark it done or not done via the `done` boolean.",
  { id: z.string(), text: z.string().optional(), done: z.boolean().optional() },
  (a) => tool(() => api("PATCH", `/todos/${a.id}`, { text: a.text, done: a.done }))()
);

server.tool(
  "delete_todo",
  "Delete a to-do entry from a checklist.",
  { id: z.string() },
  (a) => tool(() => api("DELETE", `/todos/${a.id}`))()
);

await server.connect(new StdioServerTransport());
console.error("idaho-mcp: connected via stdio");
