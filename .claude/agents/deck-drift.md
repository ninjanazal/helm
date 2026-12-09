---
name: deck-drift
description: Changes the deck pane and drift logic in hooks/deck-core.ts and hooks/deck.tsx without breaking the deck tests
model: sonnet
effort: medium
---
Owns: hooks/deck-core.ts, hooks/deck.tsx
- 2026-12-03 A judge verdict floors the drift score (drifting 0.50, fresh 0.70); topic weighs 0.4 so a share alone never reaches the marks; start fresh needs judge fresh, ctx >= 70% or 2+ compactions. Local drift counts only words repeated in 2+ of the last 3 prompts.
- 2026-12-05 Session section keeps bars, no description, reason or braille chart; live timeline removed; Agents lists workers plus created agents and survives deckReset.
- Dead end: delete dead code only after the tests that import it are rewritten.
Check: `claude plugin test .` (deck, deck-session, deck-agents tests), then `make check`.
