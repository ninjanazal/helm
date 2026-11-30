# Knowledge Graph and Project Memory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace helm's flat knowledge index with a native, any-language code graph plus committed project memory (vision, direction, decisions, session notes) fed by retrospectives, injected as a capped summary and queried on demand.

**Architecture:** Pure TS modules under `hooks/knowledge/` with no new dependencies: `extract.ts` (per-file symbols and imports by language-family patterns), `graph.ts` (build, incremental update by git blob hash, queries), `memory.ts` (Markdown memory files), `retro.ts` (retro record, transcript catch-up, retention). `hooks/knowledge.ts` keeps the section and tool entry points and delegates. Pure functions take data in and return data; engine I/O stays in thin wrappers, as in `hooks/task.ts` (`Io`).

**Tech Stack:** TypeScript plugin hooks, `$.fs`, `$.process.run` (git), `$.tool.call` (LSP, optional), `claude-code/testing` runner via `make check`.

**Spec:** the agreed design below (from the grilling session of 2026-11-29).

### Spec (agreed design)
- Graph built by helm in TS, no deps, no model tokens. Generic per-language-family patterns find symbols and import/include/require/use lines; git log adds co-change edges.
- Nodes: file, folder, symbol (name, kind, line). Edges: imports, defines, references, cochange, decided-in. Each edge tagged `declared` (seen in source) or `inferred`.
- LSP used only on demand for exact references of one symbol.
- `graph.json` gitignored; rebuilt for changed files by git blob hash at session start and after edits; full rebuild on `/helm:map`.
- Memory, committed, under `.claude/helm/knowledge/`: `vision.md`, `direction.md`, `decisions.md` (append-only), `sessions/<date>-<id>.md`. Keep last 30 session files, fold older into `decisions.md`. `GLOSSARY.md` stays at root. Old `index.md` areas migrate once into folder-node notes.
- Retro: `/helm:retro` any time; auto when checks pass and a commit landed, or context near full; if a session ends without one, mark pending for next session. Model fills a `retro` action (decisions+why, dead ends, open questions, vision/direction proposals applied only on the person's approval). helm adds files read/edited from deck tracking. Catch up sessions without a retro from transcripts, last 3 max.
- Session start injects only: vision, direction, last 5 decisions, top-level areas, under a byte budget, plus "Query the graph before grep." Rest via `mcp__helm__knowledge` actions `graph`, `path`, `why`, `find`.

## Global Constraints
- No new dependencies (package or binary). Git is the only external process.
- Every hook falls through on error; never break a turn.
- Injected knowledge section ≤ 2048 bytes (test-enforced like `hooks/sections.test.tsx`).
- `graph.json` ≤ 2 MB; files over 512 KB and binary files are skipped.
- `.gitignore`: keep `.claude/helm/*` ignored, add `!.claude/helm/knowledge/` and `.claude/helm/knowledge/graph.json`.
- One-line JSDoc per exported function; tests beside code as `*.test.tsx`.
- Sub agents never commit; host commits via `/helm:commit`.

## Review Focus
- Repo with no git (or git missing): graph builds from `$.fs` only, no cochange edges, no throw.
- Huge monorepo (10k+ files): build stays under the size cap and skips vendored dirs (`node_modules`, `vendor`, `dist`, `build`, `.git`, `target`).
- Unknown language / no matching family: file node still exists, zero symbols, no error.
- Malformed or hand-edited memory Markdown: parsed lines kept, bad lines skipped, never rewritten away.
- Retro called twice in one session: second call updates the same session file, no duplicate decisions.

---

### Task 1: Extractor

**Files:**
- Create: `hooks/knowledge/extract.ts`
- Test: `hooks/knowledge/extract.test.tsx`

**Interfaces:**
- Produces: `type Sym = { name: string; kind: 'function' | 'class' | 'type' | 'const' | 'heading' | 'other'; line: number }`; `type Extract = { symbols: Sym[]; imports: string[] }`; `family(path: string): Family | undefined`; `extract(path: string, text: string): Extract`.
- Families (by extension): c-like (`ts tsx js jsx mjs java kt cs go rs c h cpp hpp swift scala dart php`), py-like (`py rb`), lisp (`clj el lisp scm`), shell (`sh bash zsh fish`), markup (`md mdx rst`). Unknown → `{symbols:[], imports:[]}`.

- [ ] **Step 1: Write failing tests** `extract: ts`, `extract: python`, `extract: go`, `extract: rust`, `extract: shell`, `extract: markdown`, `extract: unknown`. Assertions, one per family, e.g. `extract('a.ts', "import { x } from './b'\nexport function foo() {}\nclass Bar {}")` → symbols include `{name:'foo',kind:'function',line:2}` and `{name:'Bar',kind:'class',line:3}`, imports `['./b']`; python `from .c import d\ndef run():` → imports `['.c']`, symbol `run`; go `import "fmt"\nfunc Main()`; rust `use crate::x;\nfn go()`; shell `. ./lib.sh\nbuild() {` → import `./lib.sh`, symbol `build`; markdown `# Title\n## Sub` → headings; `extract('a.xyz', 'foo')` → empty.
- [ ] **Step 2:** `make check` → the new tests FAIL (module missing).
- [ ] **Step 3:** Implement with one regex table per family (definition patterns and import patterns), scanned line by line; line numbers 1-based.
- [ ] **Step 4:** `make check` → PASS.

### Task 2: Graph build and incremental update

**Files:**
- Create: `hooks/knowledge/graph.ts`
- Test: `hooks/knowledge/graph.test.tsx`

**Interfaces:**
- Consumes: `extract`, `family` (Task 1).
- Produces:
  - `type Node = { id: string; kind: 'file' | 'folder' | 'symbol'; path: string; name?: string; line?: number; note?: string; hash?: string }` (id: path for files and folders, `path#name` for symbols).
  - `type Edge = { from: string; to: string; kind: 'imports' | 'defines' | 'references' | 'cochange' | 'decided-in'; tag: 'declared' | 'inferred'; weight?: number }`
  - `type Graph = { version: 1; nodes: Record<string, Node>; edges: Edge[]; builtAt: number }`
  - `buildGraph(files: { path: string; hash: string; text: string }[], prev?: Graph, cochange?: [string, string, number][]): Graph`: re-extracts only files whose hash differs from `prev`, and drops nodes whose file is gone.
  - `resolveImport(from: string, spec: string, paths: Set<string>): string | undefined`: relative specs, tried with family extensions and `/index.*`; bare specs → undefined (no edge).
  - `cochangePairs(log: string, minCount = 3): [string, string, number][]`: parses `git log --name-only --format=%x00` output, last 300 commits, skipping commits that touch more than 20 files.
  - Engine wrapper `loadGraph($)` / `refreshGraph($, full = false): Promise<Graph | undefined>`, which uses `git ls-files -s` for hashes (with an `$.fs.list` walk as fallback), reads only changed files, and writes `.claude/helm/knowledge/graph.json`.
- `imports` edges are `declared`. `references` (a file's text mentions another file's exported symbol name as a whole word, symbols with names of 4+ chars only) and `cochange` are `inferred`.

- [ ] **Step 1: Write failing tests**
  - `graph: builds nodes, defines and imports`: two files, `a.ts` imports `./b`. Expect a `b.ts` file node, an `a.ts→b.ts imports declared` edge, a `b.ts→b.ts#foo defines` edge, and folder nodes for each directory.
  - `graph: incremental keeps unchanged files`: the same hash means extract is not called (spy via a counter passed through `files`, or assert node identity).
  - `graph: removed file drops its nodes and edges`.
  - `graph: references are inferred`.
  - `cochange: counts pairs, skips big commits, applies minCount`.
  - `graph: no git → no cochange, no throw`.
  - `graph: skips vendored dirs and files over 512 KB`.
- [ ] **Step 2:** `make check` → FAIL.
- [ ] **Step 3:** Implement the pure builders, then the engine wrapper with the exclusions from the Global Constraints and the 2 MB cap (stop adding symbol nodes when over it, and keep the file nodes).
- [ ] **Step 4:** `make check` → PASS.

### Task 3: Graph queries

**Files:**
- Modify: `hooks/knowledge/graph.ts`
- Test: `hooks/knowledge/graph.test.tsx`

**Interfaces:**
- Produces: `neighbours(g: Graph, id: string, depth = 1, kinds?: Edge['kind'][]): { nodes: Node[]; edges: Edge[] }` (cap 60 nodes); `shortestPath(g: Graph, from: string, to: string): string[] | undefined` (BFS, undirected, max depth 8); `findNodes(g: Graph, text: string, limit = 20): Node[]` (case-insensitive over id/name/note); `formatSubgraph(r): string` (one line per edge: `a.ts —imports→ b.ts [declared]`).

- [ ] **Step 1: Failing tests**:
  - `query: neighbours depth 1 and 2`
  - `query: neighbours capped at 60`
  - `query: path found / none`
  - `query: find matches name and note`
  - `query: format line shape`
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS.

### Task 4: Memory files

**Files:**
- Create: `hooks/knowledge/memory.ts`
- Test: `hooks/knowledge/memory.test.tsx`
- Modify: `.gitignore`

**Interfaces:**
- Produces:
  - `type Decision = { date: string; text: string; why: string; files: string[]; session: string }`
  - `parseDecisions(md: string): Decision[]` and `formatDecision(d: Decision): string`. The line format is `- YYYY-MM-DD <text> — why: <why> — files: a, b — session: <id>`. Bad lines are skipped.
  - `appendDecisions(md: string, ds: Decision[]): string` skips any decision whose `session` and `text` already exist.
  - `memorySummary(files: { vision?: string; direction?: string; decisions?: string; areas: string[] }, budget = 2048): string` returns vision, direction, the last 5 decisions and the areas, plus the line `Query the graph (mcp__helm__knowledge graph/path/why/find) before grep.`, trimmed from the bottom to fit the budget.
  - `migrateIndex(indexMd: string): { path: string; note: string }[]` reads the old `index.md` entries and returns folder notes.
  - Paths: `VISION`, `DIRECTION`, `DECISIONS`, `SESSIONS_DIR` under `.claude/helm/knowledge/`.

- [ ] **Step 1: Failing tests**:
  - `memory: decision round trip`
  - `memory: bad lines skipped, kept on append`
  - `memory: append dedupes by session+text`
  - `memory: summary has last 5 decisions, fits 2048, ends with query line`
  - `memory: migrate index entries to folder notes`
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement. Edit `.gitignore` per the Global Constraints.
- [ ] **Step 4:** PASS. Also check that `git check-ignore .claude/helm/knowledge/decisions.md` prints nothing and that `git check-ignore .claude/helm/knowledge/graph.json` prints the path.

### Task 5: Retro record, retention, transcript catch-up

**Files:**
- Create: `hooks/knowledge/retro.ts`
- Test: `hooks/knowledge/retro.test.tsx`

**Interfaces:**
- Consumes: `Decision`, `appendDecisions` (Task 4), `DeckData['feed']` (`types/index.d.ts:64`).
- Produces:
  - `type Retro = { session: string; date: string; decisions: { text: string; why: string; files?: string[] }[]; deadEnds: string[]; open: string[]; proposals: { vision?: string; direction?: string } }`
  - `filesFromFeed(feed): { read: [string, number][]; edited: [string, number][] }` counts `read` and `edit` items by `text` path.
  - `formatSession(r: Retro, files): string` writes the sections Decisions, Files, Dead ends, Open questions and Proposals. The Proposals section is labelled "awaiting approval".
  - `retainSessions(names: string[], keep = 30): { keep: string[]; fold: string[] }` (oldest first by file name).
  - `transcriptDigest(jsonl: string, maxBytes = 6000): string` keeps user prompts, file paths from tool_use inputs (`file_path`, `path`) and the last assistant text, and skips bad JSON lines.
  - `sessionsWithoutRetro(transcriptIds: string[], sessionFiles: string[], limit = 3): string[]`

- [ ] **Step 1: Failing tests**:
  - `retro: files from feed counted`
  - `retro: session file has all sections, proposals marked awaiting approval`
  - `retro: second retro same session overwrites, no duplicate decisions`
  - `retro: retention keeps 30, folds older`
  - `retro: digest keeps prompts and paths, skips bad lines, fits maxBytes`
  - `retro: missing sessions capped at 3`
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS.

### Task 6: Tool actions, section and wiring

**Files:**
- Modify: `hooks/knowledge.ts` (`knowledgeSection` around line 170, `knowledgeSet` around line 245, `KNOW_READ` and `KNOW_WRITE` at lines 13-14)
- Modify: `hooks/tools.ts:85-100` (the knowledge tool schema)
- Modify: `hooks/register.tsx` (the session.start refresh; a pending retro on session.end)
- Modify: `hooks/suggest.ts` (retro suggestion), `hooks/autoskill.ts` (retro tool line)
- Test: `hooks/knowledge.test.tsx`, `hooks/deck.test.tsx`

**Interfaces:**
- Consumes: Tasks 2–5.
- Produces:
  - New `mcp__helm__knowledge` actions:
    - `graph {node, depth?}`, `path {from, to}`, `find {text}`
    - `why {node}`: the decided-in edges plus the matching decisions
    - `refs {symbol}`: calls `$.tool.call('LSP', …)` and returns "LSP unavailable" when that fails
    - `retro {decisions, deadEnds, open, proposals}`: writes the session file and appends decisions, then adds `decided-in` edges to the graph
    - `approve {vision?|direction?}`: writes the proposal to `vision.md` or `direction.md`
  - Writing actions go into `KNOW_WRITE`, reading actions into `KNOW_READ`.
  - `knowledgeSection` returns `memorySummary(...)`, plus `Retro pending for session <id>: run /helm:retro.` when the store key `knowledge.retroPending` is set.
  - Wiring in `register.tsx`:
    - session.start calls `refreshGraph($)` in the background, with errors swallowed.
    - The deck's edit tool events call `refreshGraph($)`, debounced to 5 s.
    - session.end sets `knowledge.retroPending` when no retro ran this session.
  - Auto retro: in `hooks/suggest.ts`, add a candidate named `retro`, auto, with the reason 'commit landed, checks pass' or 'context near full'. It fires once per anchor, like the other auto notes.
    - In `hooks/autoskill.ts`, when the name is `retro`, emit `Run the retro now: call mcp__helm__knowledge with action retro.` in place of the Skill line.
    - The model calls the tool directly, so `/helm:retro` stays a skill only the person runs.

- [ ] **Step 1: Failing tests**
  - `knowledge tool: graph/path/find/why return text`
  - `knowledge tool: retro writes session + decisions, then why returns it`
  - `knowledge tool: approve writes vision only when called`
  - `knowledge section: summary ≤ 2048 bytes and pending line`
  - `suggest: retro after commit with checks passing, and when context ≥ 80%`, with `auto:true` and only once per anchor
  - `autoskill: retro emits the tool line, not a Skill line`
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Implement. Keep the old `add`/`remove` actions working: they now write folder-node notes. Run the one-time migration from `index.md` when `graph.json` has no notes and `index.md` exists, and then rename `index.md` to `index.md.migrated`.
- [ ] **Step 4:** `make check` → PASS.

### Task 7: Skills and docs

**Files:**
- Create: `skills/retro/SKILL.md`
- Modify: `skills/map/SKILL.md`, `skills/help/SKILL.md`, `README.md` (the Knowledge section)

**Interfaces:**
- Consumes: the actions from Task 6.
- `/helm:retro` takes these steps:
  1. Read the session's decisions from context. For sessions without a retro, read `transcriptDigest`, at most 3.
  2. Call `mcp__helm__knowledge retro` once per session.
  3. Show the vision and direction proposals, and call `approve` only after the person says yes.
- `/helm:map`: a full `refreshGraph` plus folder notes through `add`. No change to how glossary terms and the vision are handled.

- [ ] **Step 1:** Write the skills and docs.
- [ ] **Step 2:** `make check` → PASS. Validation counts the new skill (`25/25` becomes `26/26` or similar).
