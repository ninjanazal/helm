---
name: help
description: Show the helm guide and commands. Use when asked how helm works.
---

Show the person the guide below as it is, then offer to answer any question about it. Do not call tools.
If no `mattpocock-skills:*` skills are in your skill list, add one line after it: "Matt Pocock's skills are not installed: the deck will not suggest them; add them with `make setup`."

# ⎈ helm

## Commands
| Command | What it does |
| --- | --- |
| `/helm:switch [on \| off]` | Turn helm on or off for this project: the deck pane and lean mode. Off stays off across `/clear` and new sessions. |
| `/helm:prompt <request>` | The one to work with: give it a task. It re-anchors the deck, builds a complete prompt (goal, context, scope, acceptance checks, stop conditions), and once you approve it saves it as the current task. Say "go" to run it. |
| `/helm:lean [on \| off \| lite \| full]` | Lean mode: the model answers first, skips recaps and writes the smallest complete change, never at the cost of checks or exact code. On by default; `off` (or "stop lean") turns it off; applies from the next session, `/clear` or compaction. A project can pin it in `.claude/helm/lean`. |
| `/helm:calm [on \| off]` | Calm mode: the model leads with the next action, numbers steps, parks tangents in one line and names finished steps. On by default; `off` (or "stop calm") turns it off; applies from the next session, `/clear` or compaction. A project can pin it in `.claude/helm/calm`. |
| `/helm:testing [off \| light \| thorough]` | How much testing the host writes and runs. `light` (default): tests only for risky logic. `thorough`: test-first, edge cases, a regression test per bug, the full suite before done. `off`: no tests unless asked. Applies from the next session, `/clear` or compaction. A project can pin it in `.claude/helm/testing`. |
| `/helm:map [topic]` | Map the repo into the knowledge index in `.claude/helm/knowledge/`: one line per area (path and purpose), with the glossary and vision kept in `.claude/helm/GLOSSARY.md` and `vision.md`. Reports coverage and stale entries. |
| `/helm:retro` | Record this session's decisions (with why), dead ends, open questions and vision or direction proposals in `.claude/helm/knowledge/`. Catches up on up to 3 earlier sessions. Approves proposals only after you say yes. |
| `/helm:specs [text \| show <name> \| remove <name\|n> \| infer]` | Write project specs (one-line, or longer docs) into `.claude/helm/knowledge/`; list, show or remove them. `infer` proposes specs from README, CLAUDE.md and docs/ and saves them only after you say yes. |
| `/helm:commit [--dry]` | Commit the staged changes: `type(scope): subject`, bulleted body, no attribution lines. `--dry` only shows the message. |
| `/helm:help` | This guide. |

## The deck
The session's health beside the chat: the task, a session section (drift gauge with its bar and zone word, context meter with a ready `/compact keep: …` line from 60%, 5h and week meters with bars and reset countdowns, cost, tokens, sub-agent tokens), a skills section (the skill running now, a suggested next skill with why, the last three used), an agents section (the workers: running and recent sub agents, each with its own tokens and clock; and, under `created`, the project's agents from `.claude/agents/`), then the todo list when Claude has one, and the pipeline pills and knowledge strip. It animates only while a turn runs.

Drift = 0.4 × context fill + 0.4 × topic + 0.2 × turns/60. Topic is a cheap-model judge's verdict on whether the work left the task, falling back to repeated off-task words. At 0.70 it suggests a fresh session, only when the judge says the task changed, the context is 70% full or there were 2+ compactions.

## Rules
helm's system prompt carries three rules: run the task's check before saying done, commit only through `helm:commit` (you run it), never push or open a PR. Skills route themselves; the deck's skills section suggests the next one (diagnose, review, commit, PR body, retro). mattpocock-skills is a plugin dependency.

## The task
The current task lives in `.claude/helm/task.md` (committed, so teammates see it). Each approved `/helm:prompt` replaces it, and its goal anchors the deck.

## Coordinating sessions
Several sessions in one folder coordinate instead of colliding. Nothing to set up: each session registers itself in `<git-common-dir>/helm/live.json` (title, state, files touched, signals).

- **Who waits is inferred:** the session that touched a file first owns it while it is working. If another session tries to Edit/Write that file, the call is denied with "<peer> is editing <path>. Call mcp__helm__sync wait, then retry." Reads, Bash and other files are never blocked.
- **`mcp__helm__sync`:** `peers` lists live sessions, `signal <name>` says work is ready (e.g. `lib-ready`), `wait [name]` blocks up to 60 s and returns `go` or `still waiting`. A waiting session is released when the owner goes idle, raises the signal it named, stops refreshing for 60 s (crashed), or after 3 minutes of being blocked. If two sessions wait on each other, the lowest session id goes first.
- **Deck:** `⇄ <title> working` for each other session, and `⏸ waiting on <title>` while this one waits.
- **Bash:** helm cannot block a Bash call, but after each one it records the files git shows as newly changed, so other sessions are denied on them from then on.
- **Limits:** a session counts as working for its whole turn, including while it waits for you, so the 3-minute cap bounds that. Without git, sessions share a file under `/tmp`. Turning helm off turns coordination off.

## Tables (CSV)
Put CSVs in `.claude/helm/knowledge/tables/*.csv` (top level): first row is the header, the file name is the table name. Names and columns are shown in context, never rows.
`mcp__helm__table` is read-only: `list`, `schema` (columns and 3 rows), and `query` with `where` (exact) and `contains` (text), case-insensitive, ANDed. `limit` is 20 by default, 50 at most; files over 1 MB are skipped.
