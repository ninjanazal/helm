---
name: calm
description: Turn helm's calm mode (ADHD-friendly output) on or off, or show it. Calm is on by default. Use when the person runs /helm:calm or says "stop calm".
argument-hint: "[on | off]"
---

Map `$ARGUMENTS` to one call of the `mcp__helm__calm` tool, then show its reply as is. Do nothing else: no other tools, no commentary.

| `$ARGUMENTS` | Call |
| --- | --- |
| empty | `{ "action": "status" }` |
| `on`, `off` | `{ "action": "<that word>" }` |

Anything else: do not call the tool; reply with one line: `Usage: /helm:calm [on | off]`.
