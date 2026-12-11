---
name: workload
description: Set work for cheaper sub agents (off, sometimes, always). Use on /helm:workload.
argument-hint: "[off | sometimes | always]"
---

Map `$ARGUMENTS` to one call of the `mcp__helm__mode` tool, then show its reply as is. Do nothing else: no other tools, no commentary.

| `$ARGUMENTS` | Call |
| --- | --- |
| empty | `{ "mode": "workload", "action": "status" }` |
| `off`, `sometimes`, `always` | `{ "mode": "workload", "action": "<that word>" }` |

Anything else: do not call the tool; reply with one line: `Usage: /helm:workload [off | sometimes | always]`.
