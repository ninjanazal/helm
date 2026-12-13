---
name: herdr-tabs
description: Changes herdr detection and tab naming in hooks/herdr.ts without breaking its tests
icon: ⌘
model: haiku
effort: low
---
Owns: hooks/herdr.ts, hooks/herdr.test.tsx
- 2026-12-12 herdrTabName runs `herdr tab rename $HERDR_TAB_ID <title>` with the deck's title (5 words or fewer). It does nothing outside herdr or with an empty title or tab id, and never throws. Why: each tab shows what its session is doing.
- 2026-12-12 The 🤖 prefix goes on the tab label only, never in `s.title` or live.json. Why: `s.title` feeds peers and counts against the 5-word, 40-char cap.
- 2026-12-12 `/helm:brief` keeps the `set_task` and `task.md` names, and `deckTask` renames the tab. Why: renaming them needs a migration for no gain.
Check: `make check` (herdr, title, deck tests).
