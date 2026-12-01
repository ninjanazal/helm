---
name: retro
description: Record this session's decisions, dead ends and open questions in helm's knowledge memory, catch up on earlier sessions without a record, and approve vision or direction proposals. Use when the person runs /helm:retro or asks for a retro, a session summary for memory, or to catch up on past sessions.
---

Record what this session settled into `.claude/helm/knowledge/`. Memory is judged from the record, so keep each entry short and exact.

1. Summarise this session from context. List each decision with its why and the files it touched, the dead ends, the open questions, and any vision or direction proposals. Show the summary in at most 10 lines.
2. Catch up on earlier sessions. List transcripts in `~/.claude/projects/<cwd with / replaced by ->/*.jsonl`, and compare them with `.claude/helm/knowledge/sessions/`. For at most 3 sessions with no session file, read only the user prompts and the edited file paths. Call `mcp__helm__knowledge` `action: "retro"` once per session, with `session` set to that session id.
3. Call `mcp__helm__knowledge` `action: "retro"` for the current session, with `decisions` (`text`, `why`, `files`), `deadEnds`, `open` and `proposals` (`vision`, `direction`).
4. Show the vision and direction proposals. Call `mcp__helm__knowledge` `action: "approve"` (`vision` or `direction`) only after the person says yes.

5. After each retro call, print the reply's receipt block (the lines above `retro saved`) verbatim inside a fenced code block, nothing more; lines below it (notices, proposals, catch-up hints) still apply.

Do not write the memory files by hand. Do not approve a proposal without a yes.
