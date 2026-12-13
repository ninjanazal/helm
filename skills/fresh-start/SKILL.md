---
name: fresh-start
description: Hand the current work to a new session when context is large or the session drifts. Use on /helm:fresh-start, "new session", "continue in a fresh session".
argument-hint: "what the next session will focus on"
---

# Fresh start

Write a handoff so a new session continues without the chat. Do not start that session and do no other work.

1. Check the record. If this session settled decisions that `.claude/helm/knowledge/` does not hold, say in one line to run `/helm:retro` first, and wait for the answer.
2. Write the handoff to `${TMPDIR:-/tmp}/helm-fresh-start-<timestamp>.md`, never into the workspace. Include:
   - Focus of the next session: the arguments, else inferred from this session.
   - State: done, in progress, next step.
   - Files in play as `path:lines`.
   - Acceptance checks still open, and open questions.
   - Pointers by path to `.claude/helm/task.md` and `.claude/helm/knowledge/`; do not copy their content.
   - Suggested skills the next session should call with the Skill tool (for example `helm:brief` when no task is saved, `helm:commit`, `helm:retro`).
3. Leave out what specs, ADRs, issues, commits, diffs and helm files already hold; reference them by path or URL. Redact keys, passwords and personal data.
4. Print, as the last thing, one line to copy: tell the person to start `claude` in this directory and type, in a fenced block, `Read <path> and continue from it.` with the real path. Then stop.
