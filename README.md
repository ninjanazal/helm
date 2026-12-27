# ⎈ helm

> Start every task from a complete prompt, and hand work over cleanly.

helm is a Claude Code plugin of four skills and two per-project switches, with two optional plugins beside it, lean and review. A skill does something only when it is used. The switches are one small hooks module (`hooks/auto.ts`); until you set one it submits nothing and adds nothing to Claude's context.

| Command | What it does |
| --- | --- |
| `/helm:brief <request>` | Turn a rough request into a complete, checkable prompt; once you approve, it is saved to `.claude/helm/task.md` and "go" runs it |
| `/helm:fresh-start [focus]` | Write a handoff file for a new session and print the one line to type there |
| `/helm:commit [--dry]` | Commit the staged changes: Conventional Commits subject, bulleted body, no attribution lines |
| `/helm:mr [base]` | Print the merge request for this branch as markdown: a title, then Summary, Added, Changed and Removed; it never pushes or opens it |
| `/helm-auto [150k\|off]` | Hand off and start fresh when the context reaches this size; no argument shows the target |
| `/helm-subagents [on\|off]` | Allow or block sub agents; no argument shows the setting |

The last two have a dash, not a colon: Claude Code does not allow `:` in a command a hooks module adds.

## 🪶 Lean and review (optional)

Each is a plugin of its own: tick it in `./helm`, with or without helm itself.

- **helm lean** gives Claude a short set of coding rules at each session start, clear and compact: the smallest complete change, reuse before new code, and no shortcuts. When a shortcut caused a bug, Claude fixes the cause and changes how the thing is done, so the shortcut is hard to repeat. It is on wherever it is installed; remove it to turn it off. Sub agents don't get the rules.
- **helm review** adds `/helm-review:review [files, commit, branch or PR]`. It reports bugs, safety, load, missing tests, shortcuts and needless code as numbered findings, and changes nothing. With no argument it reviews your uncommitted changes, or the last commit.

The ideas come from [Ponytail](https://github.com/DietrichGebert/ponytail); the text is helm's own.

## 🔁 Automatic handoff (optional)

`/helm-auto 150k` sets a target for the project. When a turn ends with the context at or over it, helm has Claude write the `/helm:fresh-start` handoff, clears the session, and has the new one read the file. The new session goes on if there is unfinished work that isn't waiting on you; otherwise it says where things stand and waits. The old session stays available through `/resume`.

- The check runs when a turn ends, so one long turn can pass the target, and writing the handoff takes one more turn at full context. Claude Code's own auto-compact may come first if the target is close to it.
- It waits while the prompt box holds a draft or a sub agent is running, and it does not clear if the handoff file is missing or empty.
- A session that starts over the target is left alone with a notice, since a fresh one would only hand off again. Set the target well above what a new session starts with (often 20k to 40k).
- helm lets Claude write and read that one handoff file without a permission prompt. Deny rules and plan mode still apply.
- It works in interactive terminal sessions only.

`/helm-subagents off` makes helm refuse every call to the Agent tool in the project, including the agent Claude uses to fetch web pages, and tells Claude to do the work itself. It applies from the next call.

## 📦 Install

```
./helm         # the setup menu: install, update, remove, status, check (make setup opens it too)
make remove    # lists what is installed there, helm included; tick, confirm, and it uninstalls
               # "every project" also removes installs made inside single projects (needs jq)
make status    # what is installed, and where
```

Then run `/reload-plugins` in Claude Code.

Pick an option, then where (this project, every project or another folder), then which plugins. Arrows move, space ticks, Enter goes on and Esc goes back. Install starts with helm ticked and marks what is already there; Remove lists only what is installed and asks before it uninstalls. While something runs, `l` shows the log and `q` stops it. Remove under "every project" takes only the every-project install; `make remove` also clears the ones inside single projects.

It needs Python 3.8 or newer with `curses`, and nothing else. Without that, in a window under 64x20, or with `HELM_PLAIN=1`, setup asks in plain text.

| Plugin | What it adds |
| --- | --- |
| helm | the four skills above |
| helm lean | coding rules: the smallest complete change, no shortcuts |
| helm review | `/helm-review:review`, a review of a change |
| [Matt Pocock skills](https://github.com/mattpocock/skills) | workflow skills: diagnose, review, TDD |
| [Superpowers](https://github.com/obra/superpowers) | a full workflow pack: brainstorm, plan, build |

helm does not need or use any of the others. Matt Pocock skills and Superpowers overlap, so pick one of the two.

The list is `scripts/catalog.txt`. To offer another plugin, add a line: `name|label|plugin id|marketplace source|description` (source `-` when Claude Code already knows the marketplace). Three more fields are optional and only for the screen: `|link|cost|group`; it warns when you would have two plugins of one group. `PIECES="helm mattpocock"` skips the question.

From GitHub, without cloning: `/plugin install helm --marketplace ninjanazal/helm`.

After updating helm, run `/reload-plugins` or restart `claude`.

### Upgrading from 0.2

The usage band, lean, calm and testing modes, the knowledge, table, mode and deck tools, `/helm:retro` and `/helm:karpathy-guidelines` are gone, and mattpocock-skills is no longer a dependency (it is still in the setup list). helm no longer reads or writes `.claude/helm/knowledge/`; your notes there are plain Markdown, to keep or delete. These leftovers can be deleted: `.claude/helm/graph.json`, `lean`, `calm` and `testing`.

Setup no longer offers Ponytail or pstack, but Remove still lists them where they are installed.

Setup no longer offers TokenEconomizer. If you have it, `make remove` still gives back the tools it pruned and uninstalls it.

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

`scripts/statusline.sh` draws the old usage band in Claude Code's status line: model and effort, gauges for context, 5h and week limits with time to reset, the tokens in the current context, and the pet at the right edge. After the model it shows `agents on` or `agents off`, and with a handoff target the context gauge ends in `⟳150k`: dim, yellow from 80% of the target, red at or over it. Gauges are green, yellow from 70% and red from 90%, and the pet's face follows the context. The context figure and % are the share of the model's window; its color and the pet follow how close auto-compact is, which can come much earlier (near 400k on a 1M model). A figure Claude Code does not send is left out, and a narrow terminal drops cells from the right. While Claude works the pet paces and chatters, a light sweeps the context gauge and the arrows blink; when it goes quiet the pet naps. "Working" is a guess (the transcript was written in the last 20 seconds), so it can doze off during a long step. `refreshInterval` redraws it every second; leave it out for a still line. It needs `jq`.

Installing helm with `./helm` or `make setup` adds it to `~/.claude/settings.json`, for every project, whichever scope you install at (needs `jq`; the old file is kept as `settings.json.helm-bak`). A status line you already have stays, and updating helm does not add it. After an install with `/plugin install` or an update, add it yourself, with the path of your clone:

```json
"statusLine": { "type": "command", "command": "sh \"/path/to/helm/scripts/statusline.sh\"", "refreshInterval": 1 }
```

Removing helm with `./helm` or `make remove` also deletes that key once helm is installed nowhere (needs `jq`; the old file is kept as `settings.json.helm-bak`). `claude plugin uninstall` does not: delete the key yourself. Moving or deleting the clone breaks the line.

## 📁 Where helm keeps files

```
.claude/helm/
  task.md           current task, written by /helm:brief
  auto              handoff target in tokens, or off; written by /helm-auto
  subagents         on or off; written by /helm-subagents
  handoff.md        the last automatic handoff, replaced each time; in the folder the session started in
```

They are plain text at the git top level. Nothing loads them into a session on its own. To keep it out of git, add `.claude/helm/` to your root `.gitignore`.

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
- **Isolation:** each run gets a fresh copy of the fixture in a temp dir. Both arms use the same flags and enable no other plugin; only the helm arm adds `--plugin-dir`. Results from before this change ran with mattpocock-skills enabled in both arms, so do not compare them with newer ones. `--setting-sources project`, `--strict-mcp-config` and `--no-session-persistence` keep your user settings, plugins, MCP servers and sessions out of the runs.
- **Results:** one JSONL row per run in `bench/results.jsonl` (date, sha, model, task, arm, run, pass, token counts, `cost_usd`, `duration_ms`, turns). Rows from a dirty tree get a `-dirty` sha. The file is yours to commit or not; `bench/results.sample.jsonl` holds invented numbers that only demo the report.
- **Report:** per model, per task and TOTAL: pass (runs passed/run), and the median tokens (input + output + cache read + cache creation), cost (the engine's estimate) and wall time, for helm and baseline, the delta (helm - baseline), delta %, and the same delta % for the previous sha, to see whether helm got better or worse. TOTAL sums the task medians.
- **Costs:** about $0.05-0.11 per run on sonnet, so roughly $3 for a full run; each run is capped at `BUDGET=1` USD. Needs `claude` and `jq`.
- **Limits:** 4 small tasks and 3 runs is a smoke signal, not statistics; compare only runs with the same model; the skills run only when called, so `/helm:brief` and the others are not measured; runs use `acceptEdits` plus Bash in a throwaway dir, so they can run commands.

## 🛠️ Developing

```
claude --plugin-dir .       # run it from this folder
make check                  # validate the plugin and test the installer
```
