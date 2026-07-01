# idaho Hammerspoon frontend

A menubar client for your board. The title shows live counts (e.g. `📥2 🔥1`),
and the dropdown lets you quick-add to the inbox, move items between categories,
edit titles/notes, and manage each item's to-do checklist.

## Install

1. Install [Hammerspoon](https://www.hammerspoon.org/) and grant it Accessibility
   permission.
2. Copy `idaho.lua` into your Hammerspoon config directory:

   ```sh
   cp hammerspoon/idaho.lua ~/.hammerspoon/idaho.lua
   ```

3. Add this to your **own** `~/.hammerspoon/init.lua` (this file is not in the
   repo, so your key stays private):

   ```lua
   local idaho = dofile(hs.configdir .. "/idaho.lua")
   idaho.setup({
     apiUrl = "https://idaho.<subdomain>.workers.dev",
     apiKey = "idaho_your_board_key",       -- work OR home key
     hotkey = { {"cmd","alt","ctrl"}, "k" }, -- optional: global quick-add
     refreshSeconds = 60,                     -- optional: poll interval
   })
   ```

4. Reload Hammerspoon (menubar → Reload Config, or `⌘⌃⇧R`).

## Use

- **Menubar title** — counts per non-empty column.
- **Click the menu** — items grouped by category; each item shows `[done/total]`
  if it has a checklist.
- **Item submenu** — edit title/notes, move to any other category, add/toggle
  to-dos, delete.
- **➕ Add to inbox…** — or press your `hotkey` from anywhere.

To watch a different board, change `apiKey` in `init.lua` and reload. The module
holds no key of its own.
