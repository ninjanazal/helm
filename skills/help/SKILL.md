---
name: help
description: Show the helm guide - the deck pane and every /helm command. Use when the person asks how helm works or for its help.
---

Show the person the guide below as it is, then offer to answer any question about it. Do not call tools.
If no `superpowers:*` skills are in your skill list, add one line after it: "superpowers is not installed: helm works without it; add it with `make setup` in the helm repo (pick superpowers)."
If no `mattpocock-skills:*` skills are in your skill list, add one line after it: "Matt Pocock's skills are not installed: the pipeline falls back to superpowers; add them with `make setup`."

# ⎈ helm

## Commands
| Command | What it does |
| --- | --- |
| `/helm:switch [on \| off]` | Turn helm on or off for this project: the deck pane and lean mode. Off stays off across `/clear` and new sessions. |
| `/helm:prompt <request>` | The one to work with: give it a task. It re-anchors the deck, builds a complete prompt (goal, context, scope, acceptance checks, stop conditions, optional split to cheaper sub agents), and once you approve it saves it as the current task. Say "go" to run it. |
| `/helm:lean [on \| off \| lite \| full]` | Lean mode: the model answers first, skips recaps and writes the smallest complete change, never at the cost of checks or exact code. On by default; `off` (or "stop lean") turns it off; applies from the next session, `/clear` or compaction. A project can pin it in `.claude/helm/lean`. |
| `/helm:calm [on \| off]` | Calm mode: the model leads with the next action, numbers steps, parks tangents in one line and names finished steps. On by default; `off` (or "stop calm") turns it off; applies from the next session, `/clear` or compaction. A project can pin it in `.claude/helm/calm`. |
| `/helm:testing [off \| light \| thorough]` | How much testing the host writes and runs. `light` (default): tests only for risky logic. `thorough`: test-first, edge cases, a regression test per bug, the full suite before done. `off`: no tests unless asked. Applies from the next session, `/clear` or compaction. A project can pin it in `.claude/helm/testing`. |
| `/helm:workload [off \| sometimes \| always]` | How much work the host hands to cheaper sub agents. `off`: never. `sometimes`: a unit goes to a cheaper model or lower effort only where it is clearly cheaper and can be briefed exactly. `always` (default): every unit (implementation, exploration, tests, docs) goes to a cheaper model or effort than the host (haiku < sonnet < opus, never above the host, always cheaper), while the host plans, reviews and verifies. Non-off modes list model and effort per unit for approval before dispatch. The deck chip shows the measured share, e.g. `25% delegated`. Applies from the next session, `/clear` or compaction. A project can pin it in `.claude/helm/workload`. |
| `/helm:advisor [low \| mid \| high]` | How often the model consults the built-in advisor, with planning as the main trigger. `low`: also on the drafted plan. `mid` (default): plus plan changes and before done. `high`: plus before planning starts, every plan revision and when results do not fit. Applies from the next session, `/clear` or compaction. A project can pin it in `.claude/helm/advisor`. |
| `/helm:map [topic]` | Map the repo into the knowledge index in `.claude/helm/knowledge/`: one line per area (path and purpose), with the glossary and vision kept in `.claude/helm/GLOSSARY.md` and `vision.md`. Reports coverage and stale entries. |
| `/helm:retro` | Record this session's decisions (with why), dead ends, open questions and vision or direction proposals in `.claude/helm/knowledge/`. Catches up on up to 3 earlier sessions. Approves proposals only after you say yes. |
| `/helm:specs [text \| show <name> \| remove <name\|n> \| infer]` | Write project specs (one-line, or longer docs) into `.claude/helm/knowledge/`; list, show or remove them. `infer` proposes specs from README, CLAUDE.md and docs/ and saves them only after you say yes. |
| `/helm:commit [--dry]` | Commit the staged changes: `type(scope): subject`, bulleted body, no attribution lines. `--dry` only shows the message. |
| `/helm:help` | This guide. |

## The deck
The session's health beside the chat: the task, a session section (drift gauge with its bar and zone word, context meter, 5h and week meters with bars and reset countdowns, cost, tokens, sub-agent tokens), a skills section (the skill running now, a suggested next skill with why, the last three used), an agents section (the workers: running and recent sub agents, each with its own tokens and clock; and, under `created`, the project's agents from `.claude/agents/`), then the todo list when Claude has one, and the pipeline pills and knowledge strip. It animates only while a turn runs.

Drift = 0.4 × context fill + 0.4 × topic + 0.2 × turns/60. Topic is a cheap-model judge's verdict on whether the work left the task, falling back to repeated off-task words. At 0.70 it suggests a fresh session, only when the judge says the task changed, the context is 70% full or there were 2+ compactions.

## Pipeline
helm's system prompt routes each stage to a skill. superpowers and mattpocock-skills are plugin dependencies.

| Stage | Skill |
| --- | --- |
| Design | `mattpocock-skills:grilling` |
| Plan | `superpowers:writing-plans`, or `mattpocock-skills:to-spec` then `mattpocock-skills:to-tickets` (the model runs them) when the repo's tracker is set up |
| Build | `superpowers:subagent-driven-development` or `superpowers:executing-plans`, with `mattpocock-skills:tdd` |
| Bug | `mattpocock-skills:diagnosing-bugs` |
| Before done | `superpowers:verification-before-completion` |
| Review | `mattpocock-skills:code-review` |
| Ship | `helm:commit`, then `mattpocock-skills:pr` |
| Context near full | `mattpocock-skills:handoff` (the model runs it) |

Only `/helm:*` skills are yours to run; the model invokes every other skill itself.

## The task
The current task lives in `.claude/helm/task.md` (committed, so teammates see it). Each approved `/helm:prompt` replaces it, and its goal anchors the deck.

## Tables (CSV)
Put CSVs in `.claude/helm/knowledge/tables/*.csv` (top level): first row is the header, the file name is the table name. Names and columns are shown in context, never rows.
`mcp__helm__table` is read-only: `list`, `schema` (columns and 3 rows), and `query` with `where` (exact) and `contains` (text), case-insensitive, ANDed. `limit` is 20 by default, 50 at most; files over 1 MB are skipped.
