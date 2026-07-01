# idaho MCP

Two ways to let Claude act on a board. Both expose the same nine tools:
`list_board`, `get_item`, `add_item`, `update_item`, `move_item`, `delete_item`,
`add_todo`, `update_todo`, `delete_todo`.

Which board Claude sees is decided entirely by the **API key** — use a work key or
a home key.

---

## Option A — local stdio server (Claude Code & Claude Desktop)

Build it once:

```sh
cd mcp
npm install
npm run build     # -> dist/index.js
```

It reads two env vars: `IDAHO_API_URL` and `IDAHO_API_KEY`.

### Claude Code

```sh
claude mcp add idaho \
  --env IDAHO_API_URL=https://idaho.<subdomain>.workers.dev \
  --env IDAHO_API_KEY=idaho_your_board_key \
  -- node /absolute/path/to/mcp/dist/index.js
```

### Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "idaho": {
      "command": "node",
      "args": ["/absolute/path/to/mcp/dist/index.js"],
      "env": {
        "IDAHO_API_URL": "https://idaho.<subdomain>.workers.dev",
        "IDAHO_API_KEY": "idaho_your_board_key"
      }
    }
  }
}
```

The key lives only in this client config, never in the repo. Run a second entry
with your other key if you want both boards available under different names
(e.g. `idaho-work`, `idaho-home`).

---

## Option B — remote MCP (the Worker itself)

The Worker serves MCP at `POST /mcp` with the board key as a bearer token — no
local process needed.

### Claude Code

```sh
claude mcp add idaho-remote --transport http \
  https://idaho.<subdomain>.workers.dev/mcp \
  --header "Authorization: Bearer idaho_your_board_key"
```

### Claude Desktop

Claude Desktop connectors that use a local process can bridge to it with
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote):

```json
{
  "mcpServers": {
    "idaho-remote": {
      "command": "npx",
      "args": [
        "mcp-remote",
        "https://idaho.<subdomain>.workers.dev/mcp",
        "--header", "Authorization: Bearer idaho_your_board_key"
      ]
    }
  }
}
```

---

## Try it

Once connected, ask Claude things like:

- "Add *renew passport* to my inbox with a to-do to *find the old one*."
- "What's in my `now` column?"
- "Move *renew passport* to `now` and check off *find the old one*."
