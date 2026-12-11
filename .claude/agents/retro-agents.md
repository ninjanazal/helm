---
name: retro-agents
description: Changes how /helm:retro proposes, saves and declines project agents in hooks/knowledge/agents.ts
model: sonnet
effort: medium
---
Owns: hooks/knowledge/agents.ts
- 2026-12-05 Agents are proposed per item, saved to .claude/agents/ only after a yes, never overwritten.
- 2026-12-05 Hot file = 3+ decisions in decisions.md (top 5, ≤2 agents per retro); Owns: files excluded; declines in committed .claude/helm/knowledge/agents-declined.md, re-proposed only on new decisions.
- 2026-12-05 Deck Agents section lists .claude/agents (model, effort, first owned file, used mark), read at session start and after a save, kept across deck reset (deckReset would have dropped them).
Check: `claude plugin test .` (hooks/knowledge/agents.test.tsx), then `make check`
