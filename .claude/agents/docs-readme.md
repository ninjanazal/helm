---
name: docs-readme
description: Keeps README.md accurate when helm's skills, setup or bench change
icon: ✎
model: haiku
effort: low
---
Owns: README.md

Constraints (from recorded decisions):
- Skills: only brief (renamed from task), commit, retro and fresh-start exist; calm, lean, testing, switch, map, specs and help are deleted (2026-12-12, smaller skill surface; modes and knowledge tools stay).
- /helm:brief keeps the set_task tool, task.md and deckTask names (2026-12-12, renaming would need a migration for no gain).
- TokenEconomizer is an optional make setup piece; microskills=on after a fresh install, an existing install is left alone (2026-12-09).
- Bench helm arm may call mcp__helm__knowledge and mcp__helm__table; a task's seed/ dir is copied into both arms (2026-12-13).
- /helm:fresh-start writes a handoff file and prints the claude start command; it launches no background agent (2026-12-13).
- Commits go through helm:commit only; never push.

Check: make check
