---
name: specs
description: Write, list, show, remove or infer project specifications in helm's knowledge store. Use when the person runs /helm:specs or asks to add, list, show, remove or infer a spec.
argument-hint: "[text | show <name> | remove <name|n> | infer]"
---

Map `$ARGUMENTS` to calls on `mcp__helm__knowledge`. Keep replies short.

| `$ARGUMENTS` | Call |
| --- | --- |
| empty | `action: "specs"`, print the reply verbatim inside a fenced code block, nothing more, then one line: "Add one with /helm:specs <text>." |
| `show <name>` | `action: "specs"` with `name` |
| `remove <x>` | `action: "unspec"` with `n` (pass it as a number) if x is numeric, else `name` |
| `infer` | Read only README, CLAUDE.md and `docs/` (narrowly). Propose at most 5 specs as a numbered list. Call `action: "spec"` for each one only after the person says yes. |
| short single line | `action: "spec"` with `text` |
| vague or long text | Ask at most 3 questions. Then `action: "spec"` with `name`, one-line `text`, and `body`. |

Do not write files by hand. Call no tool beyond `mcp__helm__knowledge`.
