# idaho backend

Cloudflare Worker (Hono) + D1. This is the source of truth for the whole system:
a REST API for CRUD/move operations, and a remote MCP endpoint at `POST /mcp`.

## Deploy

From this directory:

```sh
npm install

# 1. Create your local wrangler config from the template. wrangler.toml is
#    gitignored (it holds your custom domain + database_id), so this stays local.
cp wrangler.toml.example wrangler.toml

# 2. Log in (once) and create the D1 database.
npx wrangler login
npx wrangler d1 create idaho
#   -> paste the printed database_id into wrangler.toml

# 3. Create the tables (remote = your real D1).
npm run db:migrate:remote

# 4. Set the admin bootstrap token (used only to create/list/delete boards).
#    Generate a long random value first, e.g. `openssl rand -hex 32`.
npx wrangler secret put ADMIN_TOKEN

# 5. Ship it.
npm run deploy
```

Your Worker will be at `https://idaho.<your-subdomain>.workers.dev`.

### Custom domain (optional)

Edit the `routes` block in your `wrangler.toml` to your own hostname, e.g.
`idaho.example.com`, then `npm run deploy`. The zone must be on your Cloudflare
account; Wrangler creates the DNS record and TLS cert automatically. Adding a
route disables the `*.workers.dev` URL unless you also set `workers_dev = true`.
Delete the `routes` block to serve only on `*.workers.dev`.

### Local dev

```sh
cp .dev.vars.example .dev.vars     # set a throwaway ADMIN_TOKEN
npm run db:migrate:local           # tables in the local (.wrangler) D1
npm run dev                        # http://localhost:8787
```

`.dev.vars` and `.wrangler/` are gitignored.

## Create a board and get its key

The API key is returned **once** at creation and never stored in plaintext — copy
it immediately.

```sh
ADMIN=your-admin-token
BASE=https://idaho.<your-subdomain>.workers.dev

curl -s -X POST $BASE/admin/boards \
  -H "Authorization: Bearer $ADMIN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"work"}'
# -> {"board":{...},"apiKey":"idaho_...."}   <-- save apiKey

# Repeat for a "home" board to get a second, isolated key.
```

## Auth

- **Board routes** (`/board`, `/items*`, `/todos*`, `/mcp`): send the board key as
  `Authorization: Bearer idaho_...`.
- **Admin routes** (`/admin/*`): send the admin token as `Authorization: Bearer ...`.

## API reference

All bodies and responses are JSON. Categories: `inbox`, `now`, `next`, `waiting`,
`done`.

### Admin (admin token)

| Method | Path                  | Body            | Notes                                  |
| ------ | --------------------- | --------------- | -------------------------------------- |
| POST   | `/admin/boards`       | `{name}`        | Returns `{board, apiKey}` (key shown once). |
| GET    | `/admin/boards`       | —               | List boards (no keys).                 |
| DELETE | `/admin/boards/:id`   | —               | Delete a board and everything in it.   |

### Board (board key)

| Method | Path                    | Body                         | Notes                                   |
| ------ | ----------------------- | ---------------------------- | --------------------------------------- |
| GET    | `/board`                | —                            | Whole board grouped by category, items include todos. |
| GET    | `/items?category=`      | —                            | List items (optionally one category).   |
| POST   | `/items`                | `{title, notes?, category?}` | Defaults to `inbox`.                    |
| GET    | `/items/:id`            | —                            | Item + its todos.                       |
| PATCH  | `/items/:id`            | `{title?, notes?}`           | Edit.                                   |
| POST   | `/items/:id/move`       | `{category, position?}`      | Move to a column; `position` is a 1-based slot within it (clamped), appends if omitted. Renumbers to 1..n. |
| POST   | `/items/reorder`        | `{category, ids[]}`          | Set order within a category.            |
| DELETE | `/items/:id`            | —                            | Delete item + its todos.                |
| POST   | `/items/:id/todos`      | `{text}`                     | Add a checklist entry.                  |
| PATCH  | `/todos/:id`            | `{text?, done?}`             | Edit / toggle done.                     |
| DELETE | `/todos/:id`            | —                            | Delete a checklist entry.               |

### Remote MCP

`POST /mcp` speaks MCP over Streamable HTTP (JSON responses) and requires the
board key. Tools: `list_board`, `get_item`, `add_item`, `update_item`,
`move_item`, `delete_item`, `add_todo`, `update_todo`, `delete_todo`. See
[`../mcp/README.md`](../mcp/README.md) for wiring it into a client.

## Notes

- Positions are `REAL`, so items can be inserted between others without
  renumbering. New items append to the end of their category.
- Deleting a board or item cascades to its children (foreign keys `ON DELETE
  CASCADE`).
