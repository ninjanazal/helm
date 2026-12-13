# Research: better responses and lower cost for helm sessions

Date: 2026-12-12. Sources are first-party Anthropic docs. Where a page was only available as a model-extracted summary, the claim is marked (summary) and should be re-checked before relying on it.

## Sources

- Claude Code best practices: https://code.claude.com/docs/en/best-practices (tail of page was summary on 2026-12-12; read in full on 2026-12-13)
- Effective context engineering for AI agents (read in full): https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
- Prompt caching: https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- Claude Code hooks: https://code.claude.com/docs/en/hooks (additionalContext section was summary)
- Context editing: https://platform.claude.com/docs/en/build-with-claude/context-editing (search snippet only)

## Findings

### Quality
1. **A pass/fail check is the biggest lever.** "If you give it something that comes back pass or fail, Claude can close that loop itself"; "the single most useful line in your CLAUDE.md is the command that runs it." Ask for evidence (command + output). A `Stop` hook with exit code 2 sends Claude back to fix a failing check.
2. **Specific prompts**: name the file, the symptom, and what "fixed" looks like.
3. **Emphasis backfires**: "adding IMPORTANT probably won't fix it"; "Older models sometimes needed the emphasis. Current ones follow a plainly worded line, and piling on emphasis mostly makes Claude over-apply the rule." Verified verbatim 2026-12-13 (no longer summary). A line Claude keeps missing belongs in a hook. See "Prompt emphasis and structure" below.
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

## Prompt emphasis and structure (2026-12-13)

Question: do all-caps emphasis (IMPORTANT, MUST, NEVER) and "pyramid" prompting still help on Claude 5 models? Sources were read through web-fetch subagents, verbatim and in full unless marked. No model was run; this is a literature check.

Pages read in full:
- General reference (it says its general principles apply to current models, "except where a technique names a model"): https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices (the older `use-xml-tags` and `long-context-tips` URLs returned this same page)
- Model guides: `.../prompt-engineering/prompting-claude-` + `opus-5`, `sonnet-5`, `sonnet-5-5`, `fable-5-1`, `fable-5-2`, `haiku-5-5`
- https://code.claude.com/docs/en/best-practices

Not Anthropic's: "pyramid prompting" appears nowhere in these docs. The nearest documented ideas are (c) below. No page says "most important first".

### Verdicts

| # | Technique | Verdict | Basis |
|---|---|---|---|
| a | All-caps emphasis (IMPORTANT, MUST, NEVER, CRITICAL) | **Drop.** One exception: a rule with no exceptions goes in a hook or deny rule, not in louder text. | Claude Code best practices, general reference |
| b | XML tags for structure | **Keep.** Consistent, descriptive names; nest when content is hierarchical. | General reference |
| c | Long input first, query last; "inverted pyramid" | **Keep for long input only** (20k+ tokens). Nothing supports a general most-important-first rule. | General reference |
| d | Examples, positive framing, reasons, role | Examples **keep**; positive framing **keep**; reasons **keep**; role **use sparingly** | General reference, Sonnet 5, Opus 5, Fable 5.2 |

### Evidence
1. **(a) Emphasis.** "Older models sometimes needed the emphasis. Current ones follow a plainly worded line, and piling on emphasis mostly makes Claude over-apply the rule." (code.claude.com best-practices, "What you can stop doing"). Also: "If you keep adding emphasis to a `CLAUDE.md` line and Claude still misses it, that's a sign the line belongs in a hook."
2. General reference, "Tool usage": "The fix is to soften any aggressive language. Where you might have said 'CRITICAL: You MUST use this tool when...,' you can use more normal prompting such as 'Use this tool when...' instead." It is written for Opus 4.5/4.6; the Claude 5 guides never use IMPORTANT/MUST/CRITICAL as a technique and do not recommend it.
3. Wording is read literally and absolutely. Fable 5.2: "The model treats an instruction that contains 'never' as absolute" (prefer "ask for approval before deleting files" over "never delete files"). Sonnet 5 and Opus 5 on review prompts: "only report high-severity issues" or "be conservative" are followed faithfully, so recall drops. Haiku 5.5: a blanket "search for any present-day factual question" made it search on half of the prompts that needed no search.
4. **Reasons beat shouting.** General reference, "Add context to improve performance": a bare "NEVER use ellipses" is "less effective" than giving the reason (text-to-speech cannot pronounce them); "Claude can generalize from the explanation."
5. **(b) XML.** "Wrapping each type of content in its own tag (for example, `<instructions>`, `<context>`, `<input>`) reduces misinterpretation." The Sonnet 5.5 and Fable 5.2 guides use markdown headings and plain paragraphs instead, and say nothing on tags. Tags are a safe default, not a required one.
6. **(c) Order.** "Place your long documents and inputs near the top of your prompt, above your query, instructions, and examples. This improves performance across all models." and "Queries at the end can improve response quality by up to 30 percent in tests." For a long system prompt, Opus 5 adds: pair the instruction with "a short reminder near the end of the prompt". Fable 5.1: the opening sentence of its autonomy block "carries much of the effect."
7. **(d) Examples and framing.** "Include 3-5 examples for best results", wrapped in `<example>` tags. "Tell Claude what to do instead of what not to do." Sonnet 5 and Opus 5: "Positive examples ... tend to be more effective than instructions about what not to do."
8. **(d) Role.** General reference: "Even a single sentence makes a difference." The Sonnet 5/5.5, Opus 5 and Haiku 5.5 guides say nothing on roles; Fable 5.2 shows one owner-style sentence and warns it caused unrequested changes ("many of them new tests and documentation").
9. Caveat: Anthropic's own sample prompts still contain caps ("you MUST read the file before answering", "NEVER use generic AI-generated aesthetics"), and the page does not comment. Treat caps in a pasted sample as copy, not as advice.

### Where sources disagree
- **Role text.** The general reference says a one-line role helps. `skills/brief/SKILL.md:72` removes persona text as noise. For coding tasks the Claude 5 guides never recommend one, so the helm rule stands, but it is not Anthropic's position.
- **Review prompts.** Claude Code best practices say "skip style"; Sonnet 5 and Opus 5 say filter words like "be conservative" cut recall. Finding 4 still holds as long as the prompt names what to report ("gaps that affect correctness") and asks for all of them, including uncertain ones.
- **Verification.** Opus 5 says explicit "double-check your answer" instructions cause over-verification; Claude Code says give Claude a command to run. Both fit: ask for the check command and its output, not for generic re-checking. Model-dependent, so bench only if it matters.

### What this means for helm (proposals 2 and 3 applied to skills/brief/SKILL.md on 2026-12-13)
1. **No change to injected sections.** Grep found no caps emphasis in `hooks/*.ts`, `hooks/knowledge/*.ts`, `skills/*/SKILL.md` or `scripts`; finding 6's audit is already satisfied. Keep the 1380-byte budget test (`hooks/sections.test.tsx:8-14`).
2. **`skills/brief/SKILL.md` step 4:** add one check "no all-caps emphasis, no absolute 'never' without a stated reason, no 'be conservative' filter on reviews". Cheap, matches findings 1-3 and 6.
3. **`skills/brief/SKILL.md` template:** keep the XML shape and goal-first order. If the person pastes long material (20k+ tokens), place it above `<task>` and keep `<task>` and `<acceptance>` last (item 6).
4. Leave the persona rule as is; note it is helm policy, not Anthropic's (item 8).
