-- Kanban backend schema (Cloudflare D1 / SQLite)
-- Idempotent: safe to run repeatedly.

PRAGMA foreign_keys = ON;

-- A board is a tenant. Each has its own API key. The plaintext key is shown
-- exactly once at creation time; only its SHA-256 hash is stored here.
CREATE TABLE IF NOT EXISTS boards (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  key_hash     TEXT NOT NULL UNIQUE,
  created_at   INTEGER NOT NULL
);

-- Kanban items live in one of five categories and keep an explicit position
-- (a REAL so we can insert between two items without renumbering).
CREATE TABLE IF NOT EXISTS items (
  id           TEXT PRIMARY KEY,
  board_id     TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  notes        TEXT NOT NULL DEFAULT '',
  category     TEXT NOT NULL CHECK (category IN ('inbox','now','next','waiting','done')),
  position     REAL NOT NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_items_board_cat ON items(board_id, category, position);

-- Each item has a to-do checklist.
CREATE TABLE IF NOT EXISTS todos (
  id           TEXT PRIMARY KEY,
  item_id      TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  text         TEXT NOT NULL,
  done         INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0,1)),
  position     REAL NOT NULL,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_todos_item ON todos(item_id, position);
