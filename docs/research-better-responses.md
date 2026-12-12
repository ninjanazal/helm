# Research: better responses and lower cost for helm sessions

Date: 2026-12-12. Sources are first-party Anthropic docs. Where a page was only available as a model-extracted summary, the claim is marked (summary) and should be re-checked before relying on it.

## Sources

- Claude Code best practices: https://code.claude.com/docs/en/best-practices (tail of page was summary)
- Effective context engineering for AI agents (read in full): https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
- Prompt caching: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- Claude Code hooks: https://code.claude.com/docs/en/hooks (additionalContext section was summary)
- Context editing: https://platform.claude.com/docs/en/build-with-claude/context-editing (search snippet only)

## Findings

### Quality
1. **A pass/fail check is the biggest lever.** "If you give it something that comes back pass or fail, Claude can close that loop itself"; "the single most useful line in your CLAUDE.md is the command that runs it." Ask for evidence (command + output). A `Stop` hook with exit code 2 sends Claude back to fix a failing check.
2. **Specific prompts**: name the file, the symptom, and what "fixed" looks like.
3. **Emphasis backfires**: "adding IMPORTANT probably won't fix it"; piling on emphasis "mostly makes Claude over-apply the rule" (summary). A line Claude keeps missing belongs in a hook.
4. **Reviews**: say "report gaps that affect correctness and skip style", or the reviewer "will always find something".
5. **Effort**: "On ordinary tasks it tends to overthink." `/effort low` for quick iteration, `high` for subtle bugs, `max` only for hard problems.
6. **System prompt altitude**: between brittle if-else rules and vague guidance; "minimal does not necessarily mean short"; start minimal, add instructions from observed failures. Curated canonical examples beat laundry lists of edge-case rules.

### Cost and context
7. **`/clear` between unrelated tasks**; after two failed corrections, `/clear` and write a better prompt. A session re-reads everything every turn. After an idle gap past about 200K tokens a fresh session "still costs less".
8. **`/compact` with a focus** (`/compact keep the API changes and the test commands`).
9. **CLAUDE.md**: only what Claude can't learn from the repo; under 200 lines; `.claude/rules/` with a `paths:` filter loads rules only where relevant; skills are lighter on context than CLAUDE.md.
10. **Subagents cost tokens, not smarts**: "by default it's the same model (or a smaller one)... not a smarter answer"; a fresh subagent must gather context first, so it can be slower. Good for parallel work, long output kept out of main context, and an unbiased reviewer. Set `model: haiku` for simple jobs, restrict tools, ask for short summaries (returns of 1,000-2,000 tokens are the article's norm).
11. **Just-in-time retrieval**: keep lightweight identifiers (paths, queries), load at runtime; hybrid (some preloaded, then explore) is the recommended shape.
12. **Prompt cache**: prefix order is tools, system, messages; any change at a level invalidates it and later levels. API default TTL 5 minutes, refreshed on use; Claude Code sessions use a 1-hour TTL (5 minutes only in usage overage), so idle nudges must use 60 minutes. Reads cost 0.1x base input (0.05x on Sonnet/Opus 5.5). A breakpoint on a block that changes every request means the prefix never hits.
13. **Hook injection**: `additionalContext` per string is capped at 10,000 chars (excess goes to a file with a 2,000-char preview); it lands at the point the hook fired, saved in the transcript, replayed on resume. Docs do not state caching effects (inference only).
14. **Keep enforcing hooks few**: "If you ever find yourself at forty of them, most are probably preferences."

## What this means for helm (recommendations, ranked)

1. **Workload default `always` conflicts with finding 10.** Delegating every unit to a cheaper model adds cold-start context gathering and hand-off cost, and Anthropic says it does not improve answers. Bench `workload=sometimes` vs `always` with the existing `make bench ARMS=...` before keeping the default; this is the likeliest cost regression in helm.
2. **Put the check command into the task.** `/helm:prompt` already asks for acceptance checks; make it detect and record the repo's check command (`make check`, `npm test`) and show it in the deck Task tab. Optionally an opt-in `Stop` hook that runs it and exits 2 on failure (findings 1, 14).
3. **Cache-aware deck hints.** Show a cache-warm countdown (5 min TTL) and a nudge "idle >5 min with large context: next turn re-reads everything; `/clear` or `/compact <focus>`" (findings 7, 12). Fits the existing drift/context meters.
4. **Auto-suggest a compact focus.** When context hits the existing 80% retro trigger, suggest `/compact keep <task goal, files changed, check command>` built from `task.md` (finding 8).
5. **Count corrections as drift.** Two corrections in a row maps to "`/clear` and rewrite the prompt" (finding 7); add as a drift input next to topic and turns.
6. **Audit helm's injected sections for emphasis** (MUST, NEVER, IMPORTANT, bold) and shorten; keep the byte-budget test in `hooks/sections.test.tsx` (findings 3, 6).
7. **Emit knowledge areas as path-scoped rules** instead of one session-start block, so area notes load only when files in that area are touched (findings 9, 11). Needs a spike: confirm rules files can be generated and ignored by git.
8. **Effort nudge**: deck suggests `/effort low` when turns are small edits and `high` after repeated failures (finding 5). Cheap, advisory only.
9. **Review prompt**: make `helm:prompt` acceptance wording and any review step say "correctness gaps only, skip style" (finding 4).

## Not actionable from a plugin
- API context editing (`clear_tool_uses`) is an API feature; Claude Code manages its own compaction. No hook to set it.
- No official doc found for a CLAUDE.md line limit beyond "under 200".

## Open
- Verify where helm injects each section (SessionStart vs per prompt) and whether any per-turn injected text sits ahead of the stable prefix.
