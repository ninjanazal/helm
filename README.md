# ⎈ helm

> Steer your Claude Code sessions: see what they cost and when they drift, and start every task from a complete prompt.

helm is a Claude Code plugin:

- **Deck pane:** the session's health beside the chat, in tabs. Task: the goal, model and effort, the lean, workload and testing levels, time, turns, branch, the files changed with lines added and removed vs HEAD, and files edited and read. Session: the drift gauge with its bar and zone word (on task, drifting, start fresh), the context meter with a bar and compaction marks, the 5h and week meters with bars and reset countdowns, cost, tokens in and out, and sub-agent tokens. Skills: the skill running now (`▸ name`), a suggested next skill with a short reason (`→ name · why`); every suggested non-helm skill is auto-invoked (marked ⚡), `helm:commit` stays a suggestion for you, and an auto note fires once per skill and reason; and the last three skills used with their age; hidden when empty. Agents: the workers (running and recently finished sub agents, each with its own tokens and clock) and, under a `created` label, the project's agents from `.claude/agents/` (name, model·effort, first owned file; a mark shows whether a worker of that type ran this session). The section shows even before any sub agent has run, as long as the project has agents. Then the todo list when Claude has one, and the pipeline pills and knowledge strip. Colours follow your theme, light or dark. It animates only while a turn runs.
- **`/helm:prompt`:** turns a rough request into a complete, checkable prompt (goal, grounded context, scope, acceptance checks, stop conditions) and saves it as the current task once approved.
- **Lean mode:** on by default, a short system-prompt section that cuts output tokens. `/helm:lean off` turns it off. Ideas from ponytail and caveman, written natively. The injected sections are kept under a byte budget checked by `hooks/sections.test.tsx`.
- **Calm mode:** on by default, a short system-prompt section for a reader who loses the thread: the next action first, numbered steps, tangents parked in one line, finished steps named. `/helm:calm off` turns it off.
- **Testing:** `/helm:testing` sets how much testing the host writes and runs: `off` (none unless asked), `light` (default, only for risky logic) or `thorough` (test-first, edge cases, a regression test per bug, the full suite). Like lean, it applies from the next session, `/clear` or compaction, and a project can pin it in `.claude/helm/testing`.
- **Workload:** `/helm:workload` sets how much work the host hands to cheaper sub agents: `off` never does, `sometimes` hands a unit to a cheaper model or lower effort only where it is clearly cheaper and can be briefed exactly, and `always` (default) hands every unit (implementation, exploration, tests, docs) to a cheaper model or effort than the host (haiku < sonnet < opus, never above the host, always cheaper) while the host plans, reviews and verifies. In both non-off modes the plan lists model and effort per unit and you approve it before dispatch. The deck's chip shows the measured share, e.g. `25% delegated`. It applies from the next session, `/clear` or compaction, and pins in `.claude/helm/workload`.
- **Advisor:** `/helm:advisor` sets how often the model consults the built-in advisor, with planning as the main trigger: `low` (also on the drafted plan), `mid` (default, plus plan changes and before done) or `high` (plus before planning starts and on every revision). Guidance only. It applies the same way and pins in `.claude/helm/advisor`. The task bar also shows the advisor's model (Claude Code's `advisorModel` setting) and warns when it is weaker than the session model.
- **Dependencies:** superpowers and mattpocock-skills (workflow skills) install with helm as plugin dependencies; helm's prompt and commit skills route to them and work without them.
- **Pipeline:** a system-prompt section routes each stage to a skill: design to `mattpocock-skills:grilling`, plan to `superpowers:writing-plans` (or, with a tracker, the model invokes `mattpocock-skills:to-spec` then `to-tickets` itself), build to `superpowers:subagent-driven-development` with `mattpocock-skills:tdd`, bugs to `mattpocock-skills:diagnosing-bugs`, review to `mattpocock-skills:code-review`, ship to `helm:commit` then `mattpocock-skills:pr`. Only `/helm:*` skills are yours to run; the model invokes every other skill itself.

## 📦 Install

```
make setup     # asks: this project or every project, and which pieces (helm, superpowers, Matt Pocock skills, TokenEconomizer)
               # if TokenEconomizer is installed, setup turns its micro-skill facts on (`microskills=on`) for the chosen scope; they call a model every 3 sessions, and `te config set microskills=envfacts` keeps them free
make remove    # asks the same, confirms, then uninstalls
make status    # what is installed, and where
```

Then run `/reload-plugins` and `/helm:help` in Claude Code.

From GitHub, without cloning: `/plugin install helm --marketplace ninjanazal/helm`.

After updating helm, restart `claude`: a running session keeps the deck code it started with, and `/clear` does not reload it.

### Upgrading from atlas

Earlier versions installed atlas (a local code index) and the `/helm:agent` herdr flow. Both are gone. To clean up an old install, run once per scope you used:

```
claude mcp remove --scope local atlas    # or --scope user
rm -rf .atlas                            # this project's venv, launcher and index
rm -f ~/.local/bin/atlas                 # user-scope launcher
rm -rf ~/.local/share/helm/atlas         # user-scope venv
rm -rf .claude/helm/tasks .claude/helm/team.json
```

An old `i-have-adhd` install (its hook needs `node`): `make remove` still removes it, or run `claude plugin uninstall i-have-adhd@i-have-adhd`.

## 📁 Where helm keeps files

Everything lives under `.claude/helm/`:

```
.claude/helm/
  knowledge/        index, vision, direction, decisions, specs.md, specs/, sessions/, tables/
  task.md           current task
  GLOSSARY.md       repo terms
  superpowers/      plans/, specs/
  sdd/              task briefs and reports, linked from .superpowers/sdd (git-ignored)
  graph.json, lean, calm, testing, workload, advisor
```

`.claude/helm/.gitignore` ignores `graph.json`, the mode files and `sdd/`. To keep all of it out of git, add `.claude/helm/` to your root `.gitignore`. Files from the older layouts (`docs/helm`, `docs/superpowers`, a root `GLOSSARY.md` in helm's format) are moved there automatically at session start. TokenEconomizer keeps its own state in `~/.tokeneconomizer`, shared by all projects.

## 🗺️ Knowledge

helm keeps a per-project memory in `.claude/helm/knowledge/`, committed with the repo: `index.md` (area notes), `vision.md`, `direction.md`, `decisions.md`, `agents-declined.md` (declined agent proposals) and `sessions/<date>-<id>.md` (the last 30 are kept). The repo's terms go to `.claude/helm/GLOSSARY.md`.

helm uses the git top level as the project root (outside git, the directory Claude was opened in).

- `/helm:map [topic]` writes one line per top-level area (up to three paths and a note) and rebuilds the graph.
- `/helm:retro` records this session's decisions (with why), dead ends, open questions and vision or direction proposals, and catches up on up to 3 earlier sessions. Proposals are approved only after you say yes. It also proposes project agents from decisions that recur across sessions, saved to `.claude/agents/` only after you say yes.
- `/helm:specs` stores your project specifications as one-line specs in `.claude/helm/knowledge/specs.md` or longer docs in `specs/`; they are added only through the command (never injected automatically).
- Helm also asks for a retro after a commit lands with checks passing, or when context reaches 80%. A session that ends without one leaves "Retro pending" for the next session.

The session start injects the vision, the direction, the last five decisions and the areas, in at most 2048 bytes. Read the knowledge tool for `status`, `stale`, `graph`, `path`, `find`, `why` and `refs`. `graph.json` is git-ignored and refreshed at session start and 5 s after edits. Entries whose path is gone are reported as stale, never deleted. It is plain Markdown and JSON, with no server, no embeddings and no new dependencies.

## 📄 Tables (CSV)

Put CSVs in `.claude/helm/knowledge/tables/*.csv` (top level): first row is the header, the file name is the table name. Names and columns are shown in context, never rows.
`mcp__helm__table` is read-only: `list`, `schema` (columns and 3 rows), and `query` with `where` (exact match) and `contains` (text), both case-insensitive and ANDed.
`limit` is 20 by default, 50 at most. Files over 1 MB are skipped.
Example: `{action:'query', table:'people', where:{city:'Porto'}}`

## 🧭 Deck

- `/helm:switch` opens the pane; `/helm:switch on|off` turns helm (the deck and lean mode) on or off for the project; off survives `/clear` and new sessions. Each approved `/helm:prompt` re-anchors the task and resets drift.
- Drift = 0.4 × context fill + 0.4 × topic + 0.2 × turns/60. Topic is a cheap-model judge's verdict on whether the work left the task (checked at most once per 3 turns; a verdict counts for 3 turns; prompt text and file names go to a Haiku call on your own account), falling back to words that repeat across recent prompts and are not in the task or the files touched. From 0.50 the Session gauge reads drifting; 0.70 suggests a fresh session, only when the judge says the task changed, the context is 70% full or there were 2+ compactions.
- Every number comes from the engine or git; cost is the engine's own estimate.

## ⌨️ Commands

| Command | What it does |
| --- | --- |
| `/helm:switch [on \| off]` | Turn helm on or off for this project (deck pane and lean mode) |
| `/helm:prompt <request>` | The one to work with: give it a task, it builds a complete prompt, and once you approve, "go" runs the pipeline (brainstorming, plans, split to cheaper sub agents) |
| `/helm:lean [on \| off \| lite \| full]` | Lean mode, on by default: fewer output tokens (answer first, no recap, smallest complete change) without dropping checks. Pin per project with `.claude/helm/lean` |
| `/helm:calm [on \| off]` | Calm mode, on by default: the model leads with the next action, numbers steps, parks tangents in one line and names finished steps. `off` (or "stop calm") turns it off; applies from the next session, `/clear` or compaction. Pin per project with `.claude/helm/calm` |
| `/helm:testing [off \| light \| thorough]` | How much testing the host writes and runs: `off` none unless asked, `light` (default) only for risky logic, `thorough` test-first with edge cases, regression tests and the full suite. Pin per project with `.claude/helm/testing` |
| `/helm:workload [off \| sometimes \| always]` | Hand work to cheaper sub agents: `off` never; `sometimes` only where a cheaper model or lower effort is clearly cheaper and exactly briefable; `always` (default) every unit (implementation, exploration, tests, docs) to a cheaper model or effort than the host (haiku < sonnet < opus, never above the host, always cheaper), host plans and verifies. Non-off modes list model and effort per unit for your approval. The deck chip shows the measured share, e.g. `25% delegated`. Pin per project with `.claude/helm/workload` |
| `/helm:advisor [low \| mid \| high]` | How often the model consults the built-in advisor while planning: `low`, `mid` (default), `high`. Pin per project with `.claude/helm/advisor` |
| `/helm:map [topic]` | Map the repo into the knowledge index (`.claude/helm/knowledge/`): one line per area, with the glossary and vision in `.claude/helm/GLOSSARY.md` and `vision.md`. Reports coverage and stale entries |
| `/helm:specs [text \| show <name> \| remove <name\|n> \| infer]` | Write project specs (one-line, or longer docs) into `.claude/helm/knowledge/`; list, show or remove them. `infer` proposes specs from README, CLAUDE.md and docs/ and saves them only after you say yes |
| `/helm:commit [--dry]` | Commit the staged changes: Conventional Commits subject, bulleted body, no attribution lines |
| `/helm:help` | The full guide |

## 📊 Bench

Does helm pay off? `make bench` runs a fixed task suite with headless `claude -p`, once with helm and once without, and compares the two.

```
make bench                              # all tasks, 3 runs per arm: 8 tasks x 2 arms x 3 = 48 paid claude calls
make bench TASKS=fix-truncate RUNS=1    # one task, one run per arm
make bench DRY=1                        # list task x arm x run, call nothing, spend nothing
make bench REPORT=1                     # only print the table from bench/results.jsonl
make bench MODEL=haiku EFFORT=low       # defaults: sonnet, medium
make bench ARMS='helm helm-nolean'      # lean A/B: helm vs helm with lean pinned off; then ARM=helm VS=helm-nolean make bench REPORT=1
sh bench/test.sh                        # free self-test: every check fails on the fixture and passes with its solution.patch
```

- **Tasks** (`bench/tasks/*`): a bug fix, a small feature, a refactor and a find-and-explain, all on `bench/fixture/` (a small POSIX sh library, `sh test.sh`). Each has `prompt.md`, a `check.sh` (exit 0 = pass) and a `solution.patch`.
- **Large fixture:** the `large-*` tasks run on `bench/fixture-large/` (about 120 files; `sh bench/gen-large.sh` regenerates it). The report groups by model and fixture.
- **Isolation:** each run gets a fresh copy of the fixture in a temp dir. Both arms use the same flags and enable superpowers (helm's dependency); only the helm arm adds `--plugin-dir`. `--setting-sources project`, `--strict-mcp-config` and `--no-session-persistence` keep your user settings, plugins, MCP servers and sessions out of the runs.
- **Results:** one JSONL row per run in `bench/results.jsonl` (date, sha, model, task, arm, run, pass, token counts, `cost_usd`, `duration_ms`, turns). Rows from a dirty tree get a `-dirty` sha. The file is yours to commit or not; `bench/results.sample.jsonl` holds invented numbers that only demo the report.
- **Report:** per model, per task and TOTAL: pass (runs passed/run), and the median tokens (input + output + cache read + cache creation), cost (the engine's estimate) and wall time, for helm and baseline, the delta (helm - baseline), delta %, and the same delta % for the previous sha, to see whether helm got better or worse. TOTAL sums the task medians.
- **Costs:** about $0.05-0.11 per run on sonnet, so roughly $3 for a full run; each run is capped at `BUDGET=1` USD. Needs `claude` and `jq`.
- **Limits:** 4 small tasks and 3 runs is a smoke signal, not statistics; compare only runs with the same model; drift and `/helm:prompt` are not measured; runs use `acceptEdits` plus Bash in a throwaway dir, so they can run commands.

## 🛠️ Developing

```
claude --plugin-dir .       # run it from this folder
make check                  # validate and run all the tests
claude plugin validate .    # check it
```
