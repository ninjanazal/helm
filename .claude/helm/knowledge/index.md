# Knowledge index
- deck: hooks/deck-core.ts, hooks/deck.tsx, hooks/deck.test.tsx — Deck pane: pure render in deck-core, engine glue in deck.tsx
- knowledge: hooks/knowledge.ts, skills/map/SKILL.md — Knowledge index store, stats and /helm:map
- tables: hooks/tables.ts, hooks/tables.test.tsx — Read-only CSV tables: parser, session section, mcp__helm__table
- modes: hooks/lean.ts, hooks/workload.ts, hooks/testing.ts — Lean/workload/testing/advisor levels as system-prompt sections
- wiring: hooks/register.tsx, hooks/tools.ts, hooks/pipeline.ts — Plugin entry: section injection, tool registry/dispatch, pipeline routing
- skills: skills/prompt/SKILL.md, skills/commit/SKILL.md, skills/help/SKILL.md — /helm:* slash skills; each calls one helm tool
- setup: scripts/helm.sh, Makefile, scripts/helm.test.sh — Install/remove/check script behind make targets
- types: types/index.d.ts — EngineInterface typings for the plugin runtime
