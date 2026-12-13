---
name: deck-band
description: Edits the deck band and session section in hooks/deck.tsx without breaking deck tests
icon: ▲
model: sonnet
effort: medium
---
Owns: hooks/deck.test.tsx, hooks/deck.tsx

Constraints (from recorded decisions):
- One Session section that keeps the bars; no goal/doing text, drift reason sentence, start-fresh arrow row or braille 5h chart; no live timeline section (2026-12-05, person asked to merge focus and usage and drop the rest).
- Token cell shows tokens in and out (`↓ 2.0k in ↑ 2.0k out`): in = input + cache writes, out = output, cache reads excluded, tokenSplit unchanged (2026-12-13).
- 5h and wk cells show time to reset (`↻2h 10m`) when `now` is passed; readout/overflows take an optional trailing `now`, bandRow reads $.clock.n (2026-12-13).
- Task titles: the heuristic autoTitle shows first; one async haiku call (hooks/title.ts, maybeTitle) replaces it unless it fails, the task is re-anchored or an explicit title exists (2026-12-12).
- Overlaps the existing deck-drift agent (hooks/deck-core.ts, hooks/deck.tsx); keep edits to the band and session section.

Check: make check (deck tests are in hooks/deck.test.tsx)
