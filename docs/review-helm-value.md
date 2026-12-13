# helm: what it gives a user, and what is proven

Date: 2026-12-13. Sources: README.md, the hooks code, `.claude/helm/knowledge/decisions.md`, and `REPORT=1 sh scripts/helm.sh bench` (reads `bench/results.jsonl`, 52 rows). Nothing here comes from a new paid run.

## Verdict in five lines

- helm is a **session-steering layer**: it shows usage and drift, builds a checkable prompt before work starts, keeps per-project memory, and adds a few short standing rules.
- Its one measured result is **no quality change and a small cost increase**: pass 13/13 vs 13/13 on both fixtures; cost +2.5% (small fixture) and +11.8% (large fixture) vs baseline.
- Its stated purpose is to cut usage (`bench` decision, 2026-12-12). **That is not shown by the data yet.** The bench tasks do not exercise `/helm:brief`, drift, knowledge or coordination, which are the parts meant to pay off on long sessions.
- The gains that hold without a bench are the ones a plain `CLAUDE.md` cannot give: live visibility (usage band, drift), memory that survives sessions, and cross-session edit coordination.
- Adopt it for long, multi-session or multi-agent work. For short single tasks it is overhead (about 2 KB of context per session, plus a few Haiku calls).

## Feature table

Evidence levels: **measured** (a bench number), **mechanism** (plausible from first-party docs in `docs/research-better-responses.md`, not tested here), **unmeasured**.

| Feature | What a user gains | Verified in | Evidence |
| --- | --- | --- | --- |
| Usage band | Sees model, lines changed, context %, 5h and week %, tokens and sub agents under the prompt; % turns yellow at 70, red at 90. Lets you act before context fills. | README.md:7 | unmeasured (display only; no claim of savings) |
| Drift and "start fresh" | A warning when the work left the task. Score = 0.4 context + 0.4 topic + 0.2 turns/60, topic from a Haiku judge (max once per 3 turns, none before turn 2). | `hooks/deck-core.ts:297-299,337`, `hooks/judge.ts:52` | unmeasured; judge prompt with examples at `hooks/judge.ts:30-42` |
| `/helm:brief` | A prompt with goal, `path:lines` context, scope, yes/no acceptance and stop conditions, plus a detected `Check:` line (Makefile, npm, cargo, go, pytest). | `skills/brief/SKILL.md`, `hooks/task.ts:16-37` | mechanism: pass/fail checks and specific prompts are the top levers in `docs/research-better-responses.md` (Quality 1, 2). Not benchmarked. |
| Lean mode (default on) | Shorter output: answer first, no recap, smallest change, narrow reads. 625 bytes. | `hooks/lean.ts:21-38` | measured only indirectly: output tokens -6.3% on the small fixture, +1.9% on the large one. Inconsistent; no isolated lean A/B in the data (README.md:112 describes how to run one). |
| Calm mode (default on) | Next action first, numbered steps, tangents parked. For readers who lose the thread. 260 bytes. | `hooks/calm.ts:21-34` | unmeasured; the benefit is readability, not tokens |
| Testing level | Sets how much test code the model writes (off, light, thorough). Default light stops speculative tests. | `hooks/testing.ts:22-38` | unmeasured |
| Rules section | Three lines: run the check before saying done, commit only via `helm:commit`, never push or open a PR. 229 bytes. | `hooks/pipeline.ts:22-27` | mechanism: Quality 1 in the research file |
| Advisor bar | Shows the advisor's model and warns when it is weaker than the session model. helm adds no advisor rules. | `hooks/advisor.ts:6-12` | n/a, display only |
| Knowledge and `/helm:retro` | Decisions with their why, dead ends, vision and direction, committed with the repo. Session start injects at most 600 bytes; the rest is read on demand. Graph queries (`find`, `why`, `refs`, `path`) replace reading files one by one. | `hooks/knowledge.ts:306-313` (cap stated at line 306), README.md:61-70 | unmeasured. Design intent: fewer exploratory reads. |
| Project agents from retro | Proposes agents from decisions that recur (a file touched by 3+ decisions), saved only after a yes. | `hooks/knowledge/agents.ts`, decisions 2026-12-05 | unmeasured |
| Coordination (herdr only) | One session edits a file at a time: a second session's Edit/Write is denied with "X is editing path. Call sync wait". | `hooks/live.ts:9-13`, README.md:85-93 | unmeasured; works only with `HERDR_ENV=1` |
| `make bench` | A free way to test helm itself (`DRY=1`, `REPORT=1`, `sh bench/test.sh` cost nothing). | README.md:102-122 | n/a |
| Installer | `make setup`/`remove`/`status`, scope local or user, optional companion plugins. | `scripts/helm.sh:248-260` | n/a |

## What helm costs

Injected into every session (`hooks/sections.test.tsx:5-10`): lean full 625 B + calm 260 B + rules 229 B + testing (largest level) = at most **1359 B** (the test's measured figure, budget 1380 B), plus the knowledge section capped at **600 B** (`hooks/knowledge.ts:306`). Total ≤ about **1.96 KB**, roughly 500 tokens at 4 bytes per token (estimate, not measured). Section sizes for lean, calm and rules were counted from the source strings; the 1359 B total is the figure recorded in the test.

Extra model calls, all on the user's own account:

| Call | When | Cost control | Source |
| --- | --- | --- | --- |
| Drift judge (`claude -p --model haiku`) | From the 2nd turn, at most once per 3 turns, never two in flight; sends the task, recent prompts and touched file names | 20 s timeout, async, failure falls back to local score | `hooks/judge.ts:13-14,52,58` |
| Title summary (Haiku) | Once per task when no explicit title; first 500 characters of the request | async, heuristic title stays on failure | `hooks/title.ts:24-31` |
| TokenEconomizer facts (optional piece) | Every 3 sessions when `microskills=on`; `microskills=envfacts` stops it | opt-in at `make setup` | `scripts/helm.sh:130-132` |

The main session pays nothing for these calls, but they spend subscription or API usage.

## Bench: what it shows and what it cannot

Command: `REPORT=1 sh scripts/helm.sh bench`, model sonnet, sha `d768d7e-dirty`, no previous sha to compare.

| Fixture | Pass (helm / base) | Tokens | Output tokens | Cost | Time |
| --- | --- | --- | --- | --- | --- |
| small (4 tasks) | 13/13 vs 13/13 | 294349 vs 291333 (+1%) | 2816 vs 3004 (-6.3%) | $0.2248 vs $0.2194 (+2.5%) | 23.7 s vs 25.5 s (-6.8%) |
| large (4 tasks) | 13/13 vs 13/13 | 401193 vs 348908 (+15%) | 2982 vs 2925 (+1.9%) | $0.2575 vs $0.2303 (+11.8%) | 29.9 s vs 29.0 s (+3.2%) |

Task spread: `fix-truncate` is the one clear win (tokens -18.4%); `large-add-refund-fee` is the one clear loss (tokens +48.9%, cost +30.6%), and the data does not say why.

Limits (README.md:122 plus what the table shows):

- Tasks take 5-10 seconds and about $0.05 each. They are too short for context pressure, drift, retro or multi-session coordination to matter.
- Runs are dirty-tree and 3-4 per arm: a smoke signal, not statistics. Nothing here supports a claim of "saves X%".
- Both arms start with a fresh fixture, so knowledge memory has nothing to remember; `/helm:brief` is not used.
- Each helm run pays the standing sections once, and a 5-turn task has no later turns to repay them. This is a plausible reason for the cost premium, not a measured one.

What it can say: helm did not break any task and does not reduce quality. What it cannot say: whether helm pays back on long work.

## Compared with plain Claude Code plus a CLAUDE.md

| Need | CLAUDE.md alone | helm adds |
| --- | --- | --- |
| Short style rules (lean, run the check, commit rules) | Yes, same ~1 KB | Toggle by file or on request, byte budget enforced by a test |
| See usage and context | No | Live band |
| Know when to start a fresh session | No | Drift score with a stated reason |
| Decisions that survive sessions | Only if you write them by hand | `/helm:retro` writes them with the why and flags stale entries |
| Find code without reading files | No | Graph `find`/`why`/`refs` over a plain-JSON graph (no server, no embeddings) |
| Stop two sessions editing one file | No | Deny with wait/signal (herdr only) |
| Complete prompt before work | By discipline | `/helm:brief`, approved then saved as the task |

Overlap: the lean, calm, testing and rules text is the part a CLAUDE.md could carry. That is also the part the bench measures, so the measured cost is the cost of the weakest-differentiated feature.

## Verdict by user type

- **Solo developer, long sessions, one repo:** worth it. Usage band, drift and retro memory target exactly this case. Expect no savings from lean alone.
- **Short, single tasks:** skip it, or keep only the band. The standing text and Haiku calls cost more than they return (bench: +2.5% to +11.8% cost).
- **Several agents in herdr:** the strongest case. Edit coordination and the shared knowledge directory have no plain-Claude equivalent.
- **Anyone who wants proof of savings first:** wait for the free checks below; today the data shows parity on quality and a small premium on cost.

## Next steps to turn "unmeasured" into "measured"

1. **Lean A/B, free to read.** `ARMS='helm helm-nolean' make bench` then `ARM=helm VS=helm-nolean make bench REPORT=1` (README.md:112) isolates lean from the rest. It is a paid run, so decide first; `DRY=1` lists the calls without spending.
2. **Explain `large-add-refund-fee`.** Read its rows in `bench/results.jsonl` (turns, token counts) for the helm and baseline arms. Rows carry `turns`, `cache_creation_tokens` and `cache_read_tokens`, so this is free and shows whether the +48.9% is extra turns or extra cache writes (the first `fix-truncate` helm row shows 23156 cache-creation tokens vs 10229 for baseline, so cache writes are worth checking).
3. **Compare turns and tool calls in your own sessions.** Take two similar tasks, one with the graph (`find`/`why`) and one without, and compare turns and tokens from the transcripts. No spend, but small samples.
4. **Add a multi-turn task to the bench** that needs `/helm:brief` or a prior-session decision, so memory and brief can show up in the table. Needs a bench change, so it is a separate task.
5. **Commit a clean-sha result** (`results.jsonl` rows are marked `-dirty` today), so the `delta % prev sha` column starts working.

## Not verified

- The token estimate (about 500 tokens) is bytes divided by 4, not a tokenizer count.
- The cause of the `large-add-refund-fee` gap.
- Whether drift warnings change what users do; no usage data exists.
