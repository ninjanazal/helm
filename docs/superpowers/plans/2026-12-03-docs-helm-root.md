# docs/helm and one project root Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** helm keeps one data folder per project, whatever directory Claude was opened in, and the shareable data lives in a committed `docs/helm/`.

**Architecture:** One resolver (`hooks/root.ts`) gives every module the same project root: the git top level, else the launch directory. Shared data (knowledge, tables, current task) moves under `<root>/docs/helm`; personal data (toggles, graph.json) stays in `<root>/.claude/helm`. A one-shot migration moves legacy files on session start.

**Tech Stack:** TypeScript, `claude-code/testing` (`test`, `expect`), `make check`.

**Spec:** the saved helm task (`.claude/helm/task.md`).

## Global Constraints

- Shared: `DOCS_DIR = 'docs/helm'`. Local: `LOCAL_DIR = '.claude/helm'`. Constants after the change: `KNOWLEDGE_DIR = DOCS_DIR`, `TABLES_DIR = 'docs/helm/tables'`, `TASK_FILE = 'docs/helm/task.md'`, `GRAPH_FILE = '.claude/helm/graph.json'`. Toggle files stay `.claude/helm/<name>`.
- Root: `git rev-parse --show-toplevel` from the launch dir; outside git, or on any failure, the launch dir. No walking up. Never copy then partly delete; a failed move leaves the source intact.
- `$.fs` has `list`, `read`, `write` only; moves go through `$.process.run`. Test fakes may have no `process`: `projectRoot` falls back to cwd.
- Stay on cwd (read-only): `hooks/advisor.ts` `readAdvisorModel` (:57), `hooks/deck.tsx`, `hooks/pipeline.ts:41`, `hooks/register.tsx:89`.
- Don't commit (helm:commit only), no new dependencies, nothing derived under `docs/helm`.
- Baseline: `make check` = 190+ pass / 0 fail on `main` (record it first), 28/28.

## Review Focus

- The migration runs first in `session.start`, before anything writes to `docs/helm`; otherwise "docs/helm missing" turns false and two half-stores appear.
- `docs/helm` already has entries and legacy exists: do nothing, report `both exist`.
- A `mv` fails midway: the rest stays in place, no data lost, the step is reported.
- `graph.json` never ends up in `docs/helm`.
- `/p/sub` launch dir inside a git repo `/p`: every module reads and writes `/p/...`.

---

### Task 1: Root resolver (unit 1, [haiku · low])

**Files:**
- Create: `hooks/root.ts`, `hooks/root.test.tsx`

**Interfaces:**
- Produces: `DOCS_DIR: string`, `LOCAL_DIR: string`, `pickRoot(cwd: string, gitRoot: string | undefined): string`, `projectRoot($: EngineInterface): Promise<string>`.

- [ ] **Step 1: Write failing tests** `'root: ...'`: `pickRoot('/p/sub','/p')` is `/p`; `pickRoot('/p/sub','  ')` and `pickRoot('/p/sub',undefined)` are `/p/sub`; with a fake `$` (`session.cwd` -> `/p/sub`, `process.run` -> `{exitCode:0,stdout:'/p\n'}`) `projectRoot` is `/p`; `exitCode:1` -> `/p/sub`; no `process` -> `/p/sub`; a throwing `run` -> `/p/sub`; `session.cwd` throwing -> `.`; two calls with the same cwd call `run` once; the git call is `['git','rev-parse','--show-toplevel']` with `{ cwd:'/p/sub', timeoutMs:3000 }`.
- [ ] **Step 2: Run** `make check` -> FAIL (module missing).
- [ ] **Step 3: Implement** per Interfaces; cache is a module `Map<cwd, root>`; call `run` as `$.process?.run(...)` with `as never` on the options like `hooks/knowledge.ts:140`.
- [ ] **Step 4: Run** `make check` -> pass.

### Task 2: Migration (unit 2, [haiku · low])

**Files:**
- Create: `hooks/migrate.ts`, `hooks/migrate.test.tsx`

**Interfaces:**
- Consumes: `DOCS_DIR`, `LOCAL_DIR` from `./root`.
- Produces: `type MigrateIo = { list(path: string): Promise<string[] | undefined>; run(argv: string[]): Promise<{ ok: boolean; out: string }> }`, `type Migrated = { moved: boolean; reason?: string; strays: string[] }`, `migrateLegacy(io: MigrateIo, root: string): Promise<Migrated>`, `engineMigrateIo($: EngineInterface): MigrateIo` (`list` via `$.fs.list`, entries as names, undefined on throw; `run` via `$.process.run(argv, { timeoutMs: 5000 } as never)`, `ok` = exitCode 0, `out` = String(stdout)).

- [ ] **Step 1: Write failing tests** with a fake in-memory `io` recording `run` argv: legacy `knowledge/` with `decisions.md`, `vision.md`, `graph.json`, `sessions` -> `moved: true`; argv include `mkdir -p <root>/docs/helm`, `mv <root>/.claude/helm/knowledge/decisions.md <root>/docs/helm/`, graph.json mv to `<root>/.claude/helm/graph.json` (never to docs/helm), `mv .../tables -> docs/helm/tables`, `mv .../task.md -> docs/helm/task.md` when they exist, then `rmdir <root>/.claude/helm/knowledge`; a second run after legacy is gone returns `moved: false` with no `mv`; `docs/helm` already has entries and legacy exists -> `{moved:false, reason:'both exist'}` and no `mv`; a failing `mv` of `vision.md` stops, no later `mv`/`rmdir` runs, `reason` names `vision.md`; strays: the `find` output lists `<root>/.claude/helm` and `<root>/sub/.claude/helm`, result `strays` is `['<root>/sub/.claude/helm']`.
- [ ] **Step 2: Run** `make check` -> FAIL.
- [ ] **Step 3: Implement** `migrateLegacy` per the task rules; `find` argv: `['find', root, '-maxdepth','4','(','-name','node_modules','-o','-name','.git','-o','-name','.worktrees',')','-prune','-o','-type','d','-path','*/.claude/helm','-print']`; strays computed even when nothing moves.
- [ ] **Step 4: Run** `make check` -> pass.

### Task 3: Knowledge uses the root (unit 3, [haiku · low])

**Files:**
- Modify: `hooks/knowledge.ts` (:29-31 constants, :104-105 `cwd`, its callers :231, :256, :285, :306, :472), `hooks/knowledge/graph.ts:9`, `hooks/knowledge.test.tsx`, and `hooks/knowledge/*.test.tsx` that pin old paths.

**Interfaces:**
- Consumes: `DOCS_DIR`, `LOCAL_DIR`, `projectRoot` from `../root` / `./root`.

- [ ] **Step 1:** update the pinned paths in the tests first (`.claude/helm/knowledge/...` -> `docs/helm/...`; graph.json -> `.claude/helm/graph.json`), and add one test `'knowledge: the graph file is local, not under docs/helm'` (`GRAPH_FILE` starts with `.claude/helm/` and `KNOWLEDGE_DIR` is `docs/helm`).
- [ ] **Step 2: Run** `make check` -> FAIL.
- [ ] **Step 3:** `KNOWLEDGE_DIR = DOCS_DIR`; `GRAPH_FILE = \`${LOCAL_DIR}/graph.json\``; replace the local `cwd($)` body with `return projectRoot($)`; update the doc comment (store lives in `docs/helm/`).
- [ ] **Step 4: Run** `make check` -> pass.

### Task 4: Tables, task and set_task (unit 4, [haiku · low])

**Files:**
- Modify: `hooks/tables.ts` (:9, :56-57), `hooks/task.ts:13`, `hooks/tools.ts` (:100, :136, :154 descriptions; :204 root), `hooks/tables.test.tsx`, `hooks/task.test.tsx`, `hooks/tools.test.tsx`

**Interfaces:**
- Consumes: `DOCS_DIR`, `projectRoot` from `./root`.

- [ ] **Step 1:** update pinned paths in the three test files (`/p/.claude/helm/tables` -> `/p/docs/helm/tables`, `.claude/helm/task.md` -> `docs/helm/task.md`).
- [ ] **Step 2: Run** `make check` -> FAIL.
- [ ] **Step 3:** `TABLES_DIR = \`${DOCS_DIR}/tables\``; `TASK_FILE = \`${DOCS_DIR}/task.md\``; tables' local `cwd` and `tools.ts:204` use `projectRoot($)`; reword the three tool descriptions to the new paths.
- [ ] **Step 4: Run** `make check` -> pass.

### Task 5: Toggle modules (unit 5, [haiku · low])

**Files:**
- Modify: `hooks/lean.ts:41`, `hooks/calm.ts:39`, `hooks/workload.ts:46`, `hooks/testing.ts:47`, `hooks/advisor.ts:48` (not `:57`), and the two path mentions in `hooks/deck.test.tsx` that name `.claude/helm/...` data paths (leave toggle names).

**Interfaces:**
- Consumes: `projectRoot` from `./root`.

- [ ] **Step 1:** `grep -n "claude/helm" hooks/deck.test.tsx` and update only the shared-data paths; toggles keep `.claude/helm/<name>`.
- [ ] **Step 2:** in each of the five modules replace `(await $.session.cwd().catch(() => undefined)) ?? '.'` with `await projectRoot($)`; the toggle file constants do not change.
- [ ] **Step 3: Run** `make check` -> pass (no new test: the resolver is tested in Task 1).

### Task 6: Docs and ignore (unit 6, [haiku · low])

**Files:**
- Modify: `README.md` (:47, :51, :58, and the Focus/knowledge text that names `.claude/helm/knowledge`, `tables`, `task.md`), `skills/help/SKILL.md`, `skills/map/SKILL.md`, `skills/prompt/SKILL.md`, `skills/retro/SKILL.md`, `.gitignore`

- [ ] **Step 1:** replace `.claude/helm/knowledge` with `docs/helm`, `.claude/helm/tables` with `docs/helm/tables`, `.claude/helm/task.md` with `docs/helm/task.md` in those files; where text says "the file `.claude/helm/<toggle>`" write "at the project root"; add one README sentence: helm uses the git top level as the project root (else the directory Claude was opened in); `docs/helm/` is meant to be committed, `.claude/helm/` is personal.
- [ ] **Step 2:** `.gitignore`: delete the `!.claude/helm/knowledge/` and `.claude/helm/knowledge/graph.json` lines; keep `.claude/helm/*`.
- [ ] **Step 3: Verify** `grep -rn "claude/helm/knowledge\|claude/helm/tables\|claude/helm/task" skills README.md .gitignore` finds nothing; `git diff --stat` lists only these files.

### Task 7: Wire the migration, move this repo's data (host, inline)

**Files:**
- Modify: `hooks/register.tsx` (`session.start` handler, before `deckStart`); `git mv` of `.claude/helm/knowledge/*`

**Interfaces:**
- Consumes: `migrateLegacy`, `engineMigrateIo` (Task 2), `projectRoot` (Task 1); a deck feed note via the existing `deckNote`-style helper (read `hooks/deck.tsx` for the exported feed writer; add a small exported `deckNote($, text, tone)` there only if none exists).

- [ ] **Step 1:** in `session.start`, first line: `const m = await migrateLegacy(engineMigrateIo($), await projectRoot($)).catch(() => undefined)`; after `deckStart`, if `m?.moved`, `m?.reason` or `m?.strays.length`, add one feed note (`helm: moved .claude/helm/knowledge to docs/helm`, `helm: move stopped at <reason>`, `helm: stray .claude/helm in <n> folders`).
- [ ] **Step 2:** `mkdir -p docs/helm && git mv` each tracked file under `.claude/helm/knowledge` (all but `graph.json`) into `docs/helm/` (including `sessions/`, `specs/`, `specs.md`); `mv .claude/helm/knowledge/graph.json .claude/helm/graph.json`; leave `.claude/helm/task.md` (the migration moves it on the next session start).
- [ ] **Step 3: Verify** `git status --short` shows `R` renames into `docs/helm`, no `graph.json` under `docs/helm`; `grep -n "session\.cwd" hooks/*.ts hooks/*.tsx` hits only `root.ts`, `advisor.ts:57`, `deck.tsx`, `pipeline.ts`, `register.tsx:89`; `make check` exits 0.

## Self-review

- Spec coverage: root rule (T1), migration + strays + failure safety (T2), shared/local split constants (T3-T5), docs/ignore (T6), ordering + repo data (T7), acceptance greps (T7 step 3).
- Added to the saved prompt's grep allow-list: `pipeline.ts` and `register.tsx:89` (found while planning; both stay on cwd).
- Type consistency: `projectRoot`, `DOCS_DIR`, `LOCAL_DIR`, `MigrateIo`, `migrateLegacy`, `engineMigrateIo` named identically across tasks.
