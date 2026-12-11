---
name: testing
description: Set testing level (off, light, thorough). Use on /helm:testing or asks for fewer/more tests.
argument-hint: "[off | light | thorough]"
---

Map `$ARGUMENTS` to one call of the `mcp__helm__mode` tool, then show its reply as is. Do nothing else: no other tools, no commentary.

| `$ARGUMENTS` | Call |
| --- | --- |
| empty | `{ "mode": "testing", "action": "status" }` |
| `off`, `light`, `thorough` | `{ "mode": "testing", "action": "<that word>" }` |

Anything else: do not call the tool; reply with one line: `Usage: /helm:testing [off | light | thorough]`.
