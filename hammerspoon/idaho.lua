--- idaho.lua — Hammerspoon menubar frontend for the idaho kanban backend.
---
--- This module contains NO secrets. You supply the API URL and board API key
--- from your own ~/.hammerspoon/init.lua, e.g.:
---
---   local idaho = dofile(hs.configdir .. "/idaho.lua")
---   idaho.setup({
---     apiUrl = "https://idaho.<subdomain>.workers.dev",
---     apiKey = "idaho_xxxxxxxxxxxxxxxxxxxx",   -- your work OR home board key
---     hotkey = { {"cmd","alt","ctrl"}, "k" },  -- optional: quick-add to inbox
---   })
---
--- Only init.lua holds the key, and init.lua lives outside this repo.

local M = {}

local CATEGORIES = { "inbox", "now", "next", "waiting", "done" }
local ICONS = {
  inbox = "📥",
  now = "🔥",
  next = "⏭️",
  waiting = "⏳",
  done = "✅",
}

M.apiUrl = nil
M.apiKey = nil
M.board = nil -- cached snapshot: { inbox = {...}, now = {...}, ... }
M.menubar = nil
M.timer = nil

-- ---------------------------------------------------------------------------
-- HTTP
-- ---------------------------------------------------------------------------

local function headers(withBody)
  local h = { Authorization = "Bearer " .. (M.apiKey or "") }
  if withBody then h["Content-Type"] = "application/json" end
  return h
end

-- Async request; cb(ok, data). Refreshes the board on success by default.
local function request(method, path, body, cb)
  local url = M.apiUrl .. path
  local payload = body and hs.json.encode(body) or nil
  hs.http.doAsyncRequest(url, method, payload, headers(body ~= nil), function(status, respBody)
    local data = nil
    if respBody and #respBody > 0 then
      local ok, decoded = pcall(hs.json.decode, respBody)
      if ok then data = decoded end
    end
    if status >= 200 and status < 300 then
      if cb then cb(true, data) end
    else
      local msg = (data and data.error) or ("HTTP " .. tostring(status))
      hs.alert.show("idaho: " .. msg)
      if cb then cb(false, data) end
    end
  end)
end

-- ---------------------------------------------------------------------------
-- Data + rendering
-- ---------------------------------------------------------------------------

function M.refresh()
  request("GET", "/board", nil, function(ok, data)
    if ok and data and data.categories then
      M.board = data.categories
      M:render()
    end
  end)
end

local function countTitle()
  if not M.board then return "kanban…" end
  local parts = {}
  for _, c in ipairs(CATEGORIES) do
    local n = #(M.board[c] or {})
    if c ~= "done" and n > 0 then
      table.insert(parts, ICONS[c] .. n)
    end
  end
  if #parts == 0 then return ICONS.inbox .. "0" end
  return table.concat(parts, " ")
end

-- Text prompt helper -> cb(value) only when the user confirms with content.
local function prompt(title, message, default, cb)
  local btn, text = hs.dialog.textPrompt(title, message or "", default or "", "OK", "Cancel")
  if btn == "OK" and text and #text > 0 then cb(text) end
end

local function afterMutate(ok)
  if ok then M.refresh() end
end

-- Build the submenu for a single item. `pos` is its 1-based slot within its
-- category and `count` the number of items in that category.
local function itemMenu(item, pos, count)
  local sub = {}

  -- Reorder within the column (menubar menus can't drag, so use explicit slots).
  local function moveTo(p)
    request("POST", "/items/" .. item.id .. "/move",
      { category = item.category, position = p }, afterMutate)
  end
  table.insert(sub, { title = "Position " .. pos .. " of " .. count, disabled = true })
  table.insert(sub, { title = "⤒ Move to top", disabled = pos <= 1, fn = function() moveTo(1) end })
  table.insert(sub, { title = "↑ Move up", disabled = pos <= 1, fn = function() moveTo(pos - 1) end })
  table.insert(sub, { title = "↓ Move down", disabled = pos >= count, fn = function() moveTo(pos + 1) end })
  table.insert(sub, { title = "⤓ Move to bottom", disabled = pos >= count, fn = function() moveTo(count) end })
  table.insert(sub, { title = "Move to position…", fn = function()
    prompt("Move to position", "Slot (1–" .. count .. "):", tostring(pos), function(t)
      local n = tonumber(t)
      if n then moveTo(math.floor(n)) end
    end)
  end })

  table.insert(sub, { title = "-" })

  table.insert(sub, { title = "Edit title…", fn = function()
    prompt("Edit item", "New title:", item.title, function(t)
      request("PATCH", "/items/" .. item.id, { title = t }, afterMutate)
    end)
  end })
  table.insert(sub, { title = "Edit notes…", fn = function()
    prompt("Edit notes", "Notes:", item.notes or "", function(t)
      request("PATCH", "/items/" .. item.id, { notes = t }, afterMutate)
    end)
  end })
  if item.notes and #item.notes > 0 then
    table.insert(sub, { title = "  “" .. item.notes .. "”", disabled = true })
  end

  table.insert(sub, { title = "-" })

  -- Move to other categories.
  for _, c in ipairs(CATEGORIES) do
    if c ~= item.category then
      table.insert(sub, { title = "→ " .. ICONS[c] .. " " .. c, fn = function()
        request("POST", "/items/" .. item.id .. "/move", { category = c }, afterMutate)
      end })
    end
  end

  table.insert(sub, { title = "-" })

  -- To-do checklist.
  local todos = item.todos or {}
  if #todos > 0 then
    table.insert(sub, { title = "To-do:", disabled = true })
    for _, td in ipairs(todos) do
      local mark = td.done and "✓ " or "○ "
      table.insert(sub, { title = "  " .. mark .. td.text, fn = function()
        request("PATCH", "/todos/" .. td.id, { done = not td.done }, afterMutate)
      end })
    end
  end
  table.insert(sub, { title = "Add to-do…", fn = function()
    prompt("Add to-do", "To-do text:", "", function(t)
      request("POST", "/items/" .. item.id .. "/todos", { text = t }, afterMutate)
    end)
  end })

  table.insert(sub, { title = "-" })
  table.insert(sub, { title = "🗑 Delete item", fn = function()
    request("DELETE", "/items/" .. item.id, nil, afterMutate)
  end })

  return sub
end

-- Build the whole menubar menu from the cached board.
local function buildMenu()
  local menu = {}
  if not M.board then
    table.insert(menu, { title = "Loading…", disabled = true })
  else
    for _, c in ipairs(CATEGORIES) do
      local items = M.board[c] or {}
      table.insert(menu, { title = ICONS[c] .. "  " .. string.upper(c) .. " (" .. #items .. ")", disabled = true })
      for idx, item in ipairs(items) do
        local badge = ""
        local todos = item.todos or {}
        if #todos > 0 then
          local done = 0
          for _, td in ipairs(todos) do if td.done then done = done + 1 end end
          badge = string.format("  [%d/%d]", done, #todos)
        end
        table.insert(menu, { title = "    " .. item.title .. badge, menu = itemMenu(item, idx, #items) })
      end
      table.insert(menu, { title = "-" })
    end
  end

  table.insert(menu, { title = "➕ Add to inbox…", fn = function() M.quickAdd() end })
  table.insert(menu, { title = "↻ Refresh", fn = function() M.refresh() end })
  return menu
end

function M:render()
  if not M.menubar then return end
  M.menubar:setTitle(countTitle())
  M.menubar:setMenu(buildMenu())
end

-- ---------------------------------------------------------------------------
-- Actions
-- ---------------------------------------------------------------------------

function M.quickAdd()
  prompt("Add to inbox", "What needs doing?", "", function(t)
    request("POST", "/items", { title = t, category = "inbox" }, afterMutate)
  end)
end

-- ---------------------------------------------------------------------------
-- Setup
-- ---------------------------------------------------------------------------

function M.setup(opts)
  assert(opts and opts.apiUrl and opts.apiKey, "idaho.setup needs apiUrl and apiKey")
  M.apiUrl = opts.apiUrl:gsub("/$", "")
  M.apiKey = opts.apiKey

  if M.menubar then M.menubar:delete() end
  M.menubar = hs.menubar.new()
  M.menubar:setTitle("kanban…")
  M:render()
  M.refresh()

  -- Periodic refresh so counts stay current.
  if M.timer then M.timer:stop() end
  M.timer = hs.timer.doEvery(opts.refreshSeconds or 60, function() M.refresh() end)

  if opts.hotkey then
    hs.hotkey.bind(opts.hotkey[1], opts.hotkey[2], function() M.quickAdd() end)
  end

  return M
end

return M
