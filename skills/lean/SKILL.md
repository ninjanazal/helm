---
name: lean
description: Lean mode (fewer output tokens) on/off/level/show. Use on /helm:lean, "stop lean", "normal mode", "be lean".
argument-hint: "[on | off | lite | full]"
---

Map `$ARGUMENTS` to one call of the `mcp__helm__mode` tool, then show its reply as is. Do nothing else: no other tools, no commentary.

| `$ARGUMENTS` | Call |
| --- | --- |
| empty | `{ "mode": "lean", "action": "status" }` |
| `on`, `off`, `lite`, `full` | `{ "mode": "lean", "action": "<that word>" }` |

Anything else: do not call the tool; reply with one line: `Usage: /helm:lean [on | off | lite | full]`.
