---
name: knowledge-store
description: Changes helm's knowledge store, retro and specs actions in hooks/knowledge.ts without breaking its tests
model: sonnet
effort: medium
---
Owns: hooks/knowledge.ts
- 2026-12-01 Specs enter a session only through /helm:specs, never injected into the knowledge section (2048-byte cap) or /helm:prompt.
- 2026-12-03 Shareable knowledge lives in committed .claude/helm/knowledge; toggles and graph.json stay in .claude/helm.
- 2026-12-05 Retro agents: proposed per item, saved only after a yes, never overwritten; a file is hot at 3+ decisions; declines go in .claude/helm/knowledge/agents-declined.md.
Check: `claude plugin test .` (hooks/knowledge.test.tsx, hooks/knowledge/*.test.tsx), then `make check`.
