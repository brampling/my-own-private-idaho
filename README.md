# my-own-private-idaho

A tiny personal kanban system you can drive from anywhere. The board lives in one
place (a Cloudflare Worker + D1) and every frontend is just a client of the same
API.

```
                         ┌──────────────────────────────┐
   Hammerspoon  ───────► │  Cloudflare Worker (Hono)     │
   (menubar)             │    REST API  +  remote MCP    │ ──► D1 (SQLite)
                         │    per-board API-key auth     │
   Claude / Claude Code  │                               │
   via MCP      ───────► └──────────────────────────────┘
      ▲
      │  local stdio MCP  (mcp/)  ── or ──  remote MCP  (POST /mcp on the Worker)
```

## The model

A **board** is a tenant. Each board has its own secret API key — point your work
laptop at the work key and your home laptop at the home key, and each only ever
sees its own items. The backend is multi-tenant; the frontends are single-board.

Each board holds **items** in five categories: `inbox`, `now`, `next`,
`waiting`, `done`. Items keep an explicit position so you can order them within a
column. Every item has its own **to-do checklist** (add / edit / toggle done /
delete).

## Pieces

| Directory       | What it is                                                        |
| --------------- | ----------------------------------------------------------------- |
| [`backend/`](backend/)   | Cloudflare Worker: REST API, remote MCP endpoint, D1 schema. The source of truth. |
| [`mcp/`](mcp/)           | Local stdio MCP server so Claude Code / Claude Desktop can act on a board. |
| [`hammerspoon/`](hammerspoon/) | macOS menubar frontend (quick-add, move, edit, checklists).   |

Start with [`backend/README.md`](backend/README.md) to deploy, then wire up
whichever frontends you want.

## Secrets

This repo is public and contains **no** keys. Specifically:

- `backend/.dev.vars` (local admin token) and `.wrangler/` are gitignored.
- `backend/wrangler.toml` is gitignored (it holds your custom domain and
  `database_id`); the repo ships `wrangler.toml.example` — `cp` it and fill in
  your own values.
- Board API keys are generated at runtime and stored only as SHA-256 hashes.
- The admin bootstrap token is a Wrangler secret (`wrangler secret put ADMIN_TOKEN`).
- The Hammerspoon module holds no key; you supply it from your own
  `~/.hammerspoon/init.lua`, which lives outside this repo.
- The MCP server reads its key from environment variables set by your MCP client
  config (also outside this repo).

If you ever leak a board key, delete the board (`DELETE /admin/boards/:id`) and
mint a new one — nothing else is affected.

## Roadmap

- Slack integration (a slash command / Claude-in-Slack that talks to the same API).
- Automated D1 backups — see [`backend/BACKUP.md`](backend/BACKUP.md) (Time Travel
  + off-platform exports; planned, not yet implemented).
