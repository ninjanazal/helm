# Focus drift judge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The deck's Focus block stops calling normal conversation "drift", asks a cheap-model judge whether the work left the task, and says when a fresh session is worth it and why.

**Architecture:** Pure logic stays in `hooks/deck-core.ts` (local topic signal, judge-aware score, note text). A new `hooks/judge.ts` owns the nested `claude -p` call, its reply parser and its cadence rule. `hooks/deck.tsx` wires them: judge runs async after a prompt, its verdict is stored in deck state and read by `view()`.

**Tech Stack:** TypeScript, `claude-code/testing` (`test`, `expect`, `mock`), `make check`.

**Spec:** the saved helm task (`.claude/helm/task.md`).

## Global Constraints

- No new dependencies. A hook never blocks on the judge.
- Nested call, verified on claude 2.1.335, exactly: `claude -p --model haiku --setting-sources "" --disable-slash-commands --no-session-persistence <prompt>`, `cwd: '/tmp'`, `timeoutMs: 20000`. Never `--bare` (it drops OAuth).
- Judge cadence: at most one attempt per 3 turns, never two in flight; a verdict counts for 3 turns.
- Fresh-by-cost: context fill >= 70% (`DRIFT_AT`) or 2+ compactions. The turns term (0.2 x turns/60) stays.
- Judge verdict sets a floor on the score: `drifting` -> 0.50 (`DRIFT_WARN`), `fresh` -> 0.70 (`DRIFT_AT`), `on` -> topic share 0. (Replaces the saved prompt's "topic share 0.6 / 1": a topic share alone can't reach the marks, since topic is weighted 0.4.)
- Scope: `hooks/deck-core.ts`, `hooks/deck.tsx`, `hooks/judge.ts`, `hooks/judge.test.tsx`, `hooks/deck.test.tsx`, `types/index.d.ts`, `README.md`, `skills/help/SKILL.md`.
- Sub agents never commit; commits go through `helm:commit`.

## Review Focus

- A judge reply wrapped in a code fence or with prose around the JSON: parsed if one `{...}` object holds a valid verdict.
- A judge call that fails or times out: the local score stands, and the next attempt waits 3 turns (no retry storm).
- `/helm:prompt` or `deck task` re-anchors: the verdict and the attempt clock reset.
- Context 75% with the judge saying `on`: "Start fresh: the context is 75% full".
- A fresh session has no task or no `turns`: the judge never runs.

---

### Task 1: Pure logic, types and pinned tests (unit 1, [haiku · low])

**Files:**
- Modify: `hooks/deck-core.ts` (drift section ~177-200, `focusNote` ~287-303, `DeckData` ~28-80, `anchorTask` ~754), `types/index.d.ts` (DeckState ~16-70), `hooks/deck.test.tsx` (:18-19, :135-145, :815-825)

**Interfaces:**
- Produces, in `types/index.d.ts`: `export type DeckJudge = { verdict: 'on' | 'drifting' | 'fresh'; why: string; turn: number }`; `DeckState.judge?: DeckJudge`.
- Produces, in `hooks/deck-core.ts`:
  - `DeckData.judge?: DeckJudge`; `Drift` gains `fresh?: 'judge' | 'cost'`.
  - `pathTerms(paths: string[]): string[]` - `terms()` of each path, unique.
  - `localTopic(task: string[], recent: string[][], touched: string[]): number` - share in 0..1 of *persistent* recent terms (terms in at least 2 of the `recent` prompts) that are not in `task` or `pathTerms(touched)`; 0 when fewer than 2 prompts or no persistent term.
  - `judgeLive(j: DeckJudge | undefined, turns: number): DeckJudge | undefined` - `j` when `turns - j.turn <= 3`.
  - `driftOf(i: { ctxPct: number; local: number; turns: number; compactions: number; judge?: DeckJudge }): Drift` - judge live: `on` -> topic 0, `drifting`/`fresh` -> floors as in Global Constraints; no live judge -> `local`. Score is capped just under `DRIFT_AT` unless the judge says `fresh`, `ctxPct >= 70` or `compactions >= 2`; `fresh` field names the trigger (`'judge'` first).
  - `focusNote` unchanged signature; `Pick` adds `'judge' | 'compactions'`.
- `drift(ctxPct, topic, turns)` keeps its signature and formula (`driftOf` calls it).
- `anchorTask` also sets `judge: undefined` (its generic `S` gains `judge?: DeckJudge`).

- [ ] **Step 1: Write the failing tests in `hooks/deck.test.tsx`** (names and assertions):
  - `'localTopic: chatter that does not repeat is not drift, a repeated off-task subject is'`: task `['mid','feature','double','grid']`; `localTopic(task, [['yap','fine'],['talk','okay2'],['chat','hmm']], [])` is `0`; `localTopic(task, [['invoice','billing'],['invoice','refund'],['billing','tax']], [])` is `1`; `localTopic(task, [['invoice','grid'],['invoice','grid']], ['src/grid.gd'])` is `0.5`.
  - `'driftOf: the judge floors the score, cost can start fresh, vocabulary alone cannot'`: `driftOf({ctxPct:10,local:1,turns:2,compactions:0}).score` is `< 0.7` and `.fresh` undefined; with `judge:{verdict:'drifting',why:'x',turn:2}` score `>= 0.5` and `< 0.7`; `verdict:'fresh'` gives `>= 0.7` and `fresh === 'judge'`; `verdict:'on'` with `ctxPct:75` gives `>= 0.7` and `fresh === 'cost'`; `compactions:2` gives `fresh === 'cost'`; a judge with `turn:2` and `turns:6` is ignored (local used).
  - `'focus: judge reason and cost trigger are named; screenshot chatter does not warn'`: via the existing `rows` helper, `drift: driftOf({ctxPct:10,local:0,turns:3,compactions:0})` with chatter `recent` gives no row starting with `Drifting`; `judge:{verdict:'drifting',why:'moved to billing work',turn:12}` with `drift: driftOf({..., judge})` gives a note containing `moved to billing work`; ctx 75 + judge `on` gives exactly `Start fresh: the context is 75% full.`
  - Extend `'anchorTask: ...'` with `expect(anchorTask({ ...s0, judge: { verdict: 'fresh', why: 'x', turn: 1 } }, 'new text', undefined, 9).judge).toBe(undefined)`.
  - Update the three pinned `drift(...)` note assertions at :141-143 only if the new `focusNote` wording changes them (stray words come from `strayWords`, which now lists only persistent off-task words; adjust `recent` in `base` to `[['deck','invoice','billing'],['invoice','billing']]`).
- [ ] **Step 2: Run to confirm failure** - `make check`. Expected: FAIL (new names undefined).
- [ ] **Step 3: Implement** the Interfaces above in `deck-core.ts` and `types/index.d.ts`. `focusNote`: while a live judge says `drifting`/`fresh` use its `why` as the topic factor text; while it says `on` drop the topic factor; add a cost factor `${compactions} compactions` when `compactions >= 2`; keep ordering by share.
- [ ] **Step 4: Run** `make check`. Expected: all pass, no new failures.

### Task 2: Judge module (unit 2, [haiku · low])

**Files:**
- Create: `hooks/judge.ts`, `hooks/judge.test.tsx`

**Interfaces:**
- Consumes: `DeckJudge` from `../types`.
- Produces:
  - `parseVerdict(out: string): { verdict: DeckJudge['verdict']; why: string } | undefined` - finds the first `{...}` object in `out`, `JSON.parse`, verdict must be `on|drifting|fresh`, `why` a string cut to 100 chars; else `undefined`.
  - `judgePrompt(i: { task: string; prompts: string[]; targets: string[] }): string` - the instruction (reply with only `{"verdict":"on|drifting|fresh","why":"<=100 chars"}`; `on` = same task, `drifting` = partly off it, `fresh` = a different task so a new session is better) plus the task, prompts and targets.
  - `JUDGE_ARGV: readonly string[]` - the exact flags above, without the prompt.
  - `judgeDue(turns: number, lastTry: number | undefined, inflight: boolean): boolean` - `!inflight && turns >= 2 && (lastTry === undefined || turns - lastTry >= 3)`.
  - `runJudge($: EngineInterface, i: Parameters<typeof judgePrompt>[0]): Promise<ReturnType<typeof parseVerdict>>` - `$.process.run([...JUDGE_ARGV, judgePrompt(i)], { cwd: '/tmp', timeoutMs: 20000 } as never)`; a throw, `exitCode !== 0` or unparsable stdout gives `undefined`.

- [ ] **Step 1: Write the failing tests** in `judge.test.tsx` with `process.run` mocked: `parseVerdict('{"verdict":"fresh","why":"billing now"}')` returns it; a fenced reply (` ```json\n{...}\n``` `) parses; `'nope'`, `'{"verdict":"maybe","why":"x"}'`, `'{"verdict":"on"}'` return `undefined`; a 300-char `why` is cut to 100. `judgeDue(1,undefined,false)` false; `(2,undefined,false)` true; `(4,2,false)` false; `(5,2,false)` true; `(9,undefined,true)` false. `runJudge` with a fake `$` whose `process.run` resolves `{exitCode:0,stdout:'{"verdict":"on","why":"ok"}'}` returns the verdict and was called with argv starting `['claude','-p','--model','haiku','--setting-sources','']` and options `{cwd:'/tmp',timeoutMs:20000}`; rejecting, `exitCode:1` and garbage stdout each give `undefined`.
- [ ] **Step 2: Run** `make check` -> FAIL (module missing).
- [ ] **Step 3: Implement** `hooks/judge.ts` per Interfaces.
- [ ] **Step 4: Run** `make check` -> pass.

### Task 3: Wire it in (host, inline)

**Files:**
- Modify: `hooks/deck.tsx` (imports :4; `view()` :107-116; `deckPrompt` :227-250; `deckTask`/`deckReset` :409-420)

**Interfaces:**
- Consumes: `localTopic`, `driftOf`, `DeckJudge` (Task 1); `judgeDue`, `runJudge` (Task 2).
- Produces: module state `let judging = false; let lastTry: number | undefined`.

- [ ] **Step 1:** `view()` uses `driftOf({ ctxPct: pct, local: localTopic(s.taskTerms, s.recent, (s.touched ?? []).map(t => t.path)), turns: s.turns, compactions: s.compactions, judge: s.judge })`. `view`'s `...s` already carries `judge` into `DeckData`.
- [ ] **Step 2:** `deckPrompt`: keep a prompt only in `recent` when it has at least 3 content terms; switch the topic-feed check at :246-247 to `localTopic`. After the `set`, `void maybeJudge($)`.
- [ ] **Step 3:** `maybeJudge($)`: read state; return if no `task` or `!judgeDue(s.turns, lastTry, judging)`; set `judging = true; lastTry = s.turns`; call `runJudge` with the task, the last 3 prompts' text, and the last 5 `touched` paths; on a result `set(s => ({ ...s, judge: { ...r, turn: s.turns } }))`; `finally` `judging = false`. Wrapped in `quiet`. The prompt text for `recent` is not stored today: keep the last 3 prompt first lines (200 chars) in a module array `lastAsks` reset on re-anchor.
- [ ] **Step 4:** `deckTask`/`deckReset` set `lastTry = undefined`, `lastAsks = []`.
- [ ] **Step 5: Live check.** Run the nested command once by hand from `/tmp`; confirm it prints JSON, and that the deck state (`$.store` key via the pane) is unchanged by it. Run `make check`.

### Task 4: Docs (unit 3, [haiku · low])

**Files:**
- Modify: `README.md:66`, `skills/help/SKILL.md:31`, and the Focus bullet `README.md:7` if it names the old rule.

- [ ] **Step 1:** Replace the old formula text with: drift = 0.4 x context fill + 0.4 x topic + 0.2 x turns/60; topic is a cheap-model judge's verdict on whether the work left the task (checked at most once per 3 turns, a verdict counts for 3 turns; prompt text and file names go to a Haiku call on your own account), falling back to words that repeat across recent prompts and are not in the task or the files touched. From 0.50 the Focus tab warns and names the cause; 0.70 suggests a fresh session, only when the judge says the task changed, the context is 70% full or there were 2+ compactions.
- [ ] **Step 2:** `git diff --stat` shows only those two files (plus README line 7 if edited).

## Self-review

- Spec coverage: screenshot case (Task 1 chatter test, focus test), off-topic still warns (Task 1 `local:1` + ctx tests), judge parser/timeout/cadence (Task 2), cost trigger wording (Task 1), anchor reset (Task 1 + Task 3 step 4), recursion/no-hook guard (Global Constraints flag set + Task 3 step 5 live check), docs (Task 4).
- Type consistency: `DeckJudge`, `driftOf`, `localTopic`, `judgeDue`, `runJudge` named the same across tasks.
- Deviation from the saved prompt: the judge sets a score floor (0.50 / 0.70) instead of a topic share (0.6 / 1), because a topic share cannot reach the marks alone.
