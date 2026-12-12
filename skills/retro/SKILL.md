---
name: retro
description: Record session decisions, dead ends, open questions; catch up; approve vision/direction; propose agents. Use on /helm:retro or asks for a retro.
---

Record what this session settled into `.claude/helm/knowledge/`. Memory is judged from the record, so keep each entry short and exact.

1. Summarise this session from context. List each decision with its why and the files it touched, the dead ends, the open questions, and any vision or direction proposals. Show the summary in at most 10 lines.
2. Catch up on earlier sessions. List transcripts in `~/.claude/projects/<cwd with / replaced by ->/*.jsonl`, and compare them with `.claude/helm/knowledge/sessions/`. For at most 3 sessions with no session file, read only the user prompts and the edited file paths. Call `mcp__helm__knowledge` `action: "retro"` once per session, with `session` set to that session id.
3. Call `mcp__helm__knowledge` `action: "retro"` for the current session, with `decisions` (`text`, `why`, `files`), `deadEnds`, `open` and `proposals` (`vision`, `direction`).
3b. Keep the index current, cheaply. Call `mcp__helm__knowledge` `action: "stale"` and `action: "status"`, passing `tracked` as the `git ls-files` output. For each stale entry whose path the session renamed or moved, fix it with `action: "add"` (same topic, new paths). For each file the session touched that no index entry covers, add or extend one entry with `action: "add"` (`topic`, up to 3 `paths`, `note` of at most 80 characters). Do not read other files for this and do not remove entries. If `status` shows coverage under 50%, or 3 or more stale entries remain, or the session touched 3 or more areas with no entry, end with one line: "Index is thin: map the repo into the knowledge index." Otherwise say nothing about the index.

4. Show the vision and direction proposals. Call `mcp__helm__knowledge` `action: "approve"` (`vision` or `direction`) only after the person says yes.

5. After each retro call, print the reply's receipt block (the lines above `retro saved`) verbatim inside a fenced code block, nothing more; lines below it (notices, proposals, catch-up hints) still apply.

6. Propose project agents (once, after the receipt). Call `mcp__helm__knowledge` `action: "agents"`. If it lists no files, say nothing and stop. Otherwise make one agent per listed file, merging two files only when they share a decision, up to 4 proposals. For each, draft the agent file: frontmatter `name` (kebab-case, not an existing agent), `description`, `icon` (one of `▸ ✦ ⌁ ◆ ● ■ ▲ ★ ◉ ✎ ⌘ ◈`), `model: haiku`, `effort: low` by default (`sonnet` / `medium` only when the agent edits logic that has tests); then a body with a line `Owns: <comma-separated files>`, the constraints from the listed decisions with their why and dates, any listed `fact:` lines as constraint or check lines, any dead ends from `.claude/helm/knowledge/sessions/`, and check commands from the Makefile and the test files for those paths. Show each draft in at most 12 lines and ask yes or no for each agent separately. On yes, call `mcp__helm__knowledge` `action: "agent"` with `name` and `body` (the whole file text). On no, call `action: "agent-decline"` with `paths` (the files it would own). Never write `.claude/agents/*` by hand and never overwrite an existing agent; a declined agent returns only when its area gains new decisions.

Do not write the memory files by hand. Do not approve a proposal without a yes. Agents are never written without a yes.
