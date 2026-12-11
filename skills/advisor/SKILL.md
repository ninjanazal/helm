---
name: advisor
description: Set advisor-call frequency (low, mid, high). Use on /helm:advisor.
argument-hint: "[low | mid | high]"
---

Map `$ARGUMENTS` to one call of the `mcp__helm__mode` tool, then show its reply as is. Do nothing else: no other tools, no commentary.

| `$ARGUMENTS` | Call |
| --- | --- |
| empty | `{ "mode": "advisor", "action": "status" }` |
| `low`, `mid`, `high` | `{ "mode": "advisor", "action": "<that word>" }` |

Anything else: do not call the tool; reply with one line: `Usage: /helm:advisor [low | mid | high]`.
