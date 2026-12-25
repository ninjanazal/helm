# ⎈ helm

> Start every task from a complete prompt, and hand work over cleanly.

helm is a Claude Code plugin of four skills. It has no hooks, tools or background work: a skill does something only when it is used.

| Command | What it does |
| --- | --- |
| `/helm:brief <request>` | Turn a rough request into a complete, checkable prompt; once you approve, it is saved to `.claude/helm/task.md` and "go" runs it |
| `/helm:fresh-start [focus]` | Write a handoff file for a new session and print the one line to type there |
| `/helm:commit [--dry]` | Commit the staged changes: Conventional Commits subject, bulleted body, no attribution lines |
| `/helm:mr [base]` | Print the merge request for this branch as markdown: a title, then Summary, Added, Changed and Removed; it never pushes or opens it |

## 📦 Install

```
make setup     # asks: this project or every project, install or remove, and which entries of the list (Enter: helm, Matt Pocock skills, TokenEconomizer)
               # if TokenEconomizer is installed, setup turns its micro-skill facts on (microskills=on) for the chosen scope; they call a model every 3 sessions, and te config set microskills=envfacts keeps them free
make remove    # lists what is installed there, helm included; pick, confirm, and it uninstalls
               # "every project" also removes installs made inside single projects (needs jq)
make status    # what is installed, and where
```

Then run `/reload-plugins` in Claude Code.

The list is `scripts/catalog.txt`. To offer another plugin, add a line: `name|label|plugin id|marketplace source|description` (source `-` when Claude Code already knows the marketplace). `PIECES="helm mattpocock"` skips the question.

From GitHub, without cloning: `/plugin install helm --marketplace ninjanazal/helm`.

After updating helm, run `/reload-plugins` or restart `claude`.

### Upgrading from 0.2

The usage band, lean, calm and testing modes, the knowledge, table, mode and deck tools, `/helm:retro` and `/helm:karpathy-guidelines` are gone, and mattpocock-skills is no longer a dependency (it is still in the setup list). helm no longer reads or writes `.claude/helm/knowledge/`; your notes there are plain Markdown, to keep or delete. These leftovers can be deleted: `.claude/helm/graph.json`, `lean`, `calm` and `testing`.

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

## 📏 Status line (optional)

`scripts/statusline.sh` draws the old usage band in Claude Code's status line: model and effort, gauges for context, 5h and week limits with time to reset, the tokens in the current context, and the pet at the right edge. Gauges are green, yellow from 70% and red from 90%, and the pet's face follows the context. A figure Claude Code does not send is left out, and a narrow terminal drops cells from the right. While Claude works the pet paces and chatters, a light sweeps the context gauge and the arrows blink; when it goes quiet the pet naps. "Working" is a guess (the transcript was written in the last 20 seconds), so it can doze off during a long step. `refreshInterval` redraws it every second; leave it out for a still line. It needs `jq`.

It is not part of the plugin and `make setup` does not install it. Add this to `~/.claude/settings.json`, with the path of your clone:

```json
"statusLine": { "type": "command", "command": "sh \"/path/to/helm/scripts/statusline.sh\"", "refreshInterval": 1 }
```

To remove it, delete that key. Moving or deleting the clone breaks the line.

## 📁 Where helm keeps files

```
.claude/helm/
  task.md           current task, written by /helm:brief
```

It is plain Markdown at the git top level. Nothing loads it into a session on its own. To keep it out of git, add `.claude/helm/` to your root `.gitignore`.

## 📊 Bench

Does helm pay off? `make bench` runs a fixed task suite with headless `claude -p`, once with helm and once without, and compares the two.

```
make bench                              # all tasks, 3 runs per arm: 10 tasks x 2 arms x 3 = 60 paid claude calls
make bench TASKS=fix-truncate RUNS=1    # one task, one run per arm
make bench DRY=1                        # list task x arm x run, call nothing, spend nothing
make bench REPORT=1                     # only print the table from bench/results.jsonl
make bench MODEL=haiku EFFORT=low       # defaults: sonnet, medium
sh bench/test.sh                        # free self-test: every check fails on the fixture and passes with its solution.patch
```

- **Tasks** (`bench/tasks/*`): a bug fix, a small feature, a refactor and a find-and-explain, all on `bench/fixture/` (a small POSIX sh library, `sh test.sh`). Each has `prompt.md`, a `check.sh` (exit 0 = pass) and a `solution.patch`.
- **Memory and graph tasks:** `large-find-callers` (find every caller of a function) and `large-reuse-decision` (the answer sits only in a seeded `.claude/helm/knowledge/decisions.md`, copied from the task's `seed/` dir into both arms). Both arms can read that file.
- **Large fixture:** the `large-*` tasks run on `bench/fixture-large/` (about 120 files; `sh bench/gen-large.sh` regenerates it). The report groups by model and fixture.
- **Isolation:** each run gets a fresh copy of the fixture in a temp dir. Both arms use the same flags and enable mattpocock-skills; only the helm arm adds `--plugin-dir`. `--setting-sources project`, `--strict-mcp-config` and `--no-session-persistence` keep your user settings, plugins, MCP servers and sessions out of the runs.
- **Results:** one JSONL row per run in `bench/results.jsonl` (date, sha, model, task, arm, run, pass, token counts, `cost_usd`, `duration_ms`, turns). Rows from a dirty tree get a `-dirty` sha. The file is yours to commit or not; `bench/results.sample.jsonl` holds invented numbers that only demo the report.
- **Report:** per model, per task and TOTAL: pass (runs passed/run), and the median tokens (input + output + cache read + cache creation), cost (the engine's estimate) and wall time, for helm and baseline, the delta (helm - baseline), delta %, and the same delta % for the previous sha, to see whether helm got better or worse. TOTAL sums the task medians.
- **Costs:** about $0.05-0.11 per run on sonnet, so roughly $3 for a full run; each run is capped at `BUDGET=1` USD. Needs `claude` and `jq`.
- **Limits:** 4 small tasks and 3 runs is a smoke signal, not statistics; compare only runs with the same model; the skills run only when called, so `/helm:brief` and the others are not measured; runs use `acceptEdits` plus Bash in a throwaway dir, so they can run commands.

## 🛠️ Developing

```
claude --plugin-dir .       # run it from this folder
make check                  # validate the plugin and test the installer
```
