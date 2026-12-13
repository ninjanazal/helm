---
name: mr
description: Print a merge request (title, summary, added, changed, removed) for the current branch as markdown. Use on /helm:mr or "write the MR", "PR body".
argument-hint: "[base branch] [hint about the change]"
---

# MR

Print the merge request text. Do not push, do not open the MR, do not commit.

## 1. Look
- Base: the first argument if it names a branch, else `git symbolic-ref --short refs/remotes/origin/HEAD`, else `main`.
- `git log --oneline <base>..HEAD`, `git diff --stat <base>...HEAD`, and `git diff <base>...HEAD` for the parts the stat does not explain. Read only what you need.
- No commits ahead of the base: say so in one line and stop. Uncommitted changes exist: mention them in one line; they are not in the MR.
- Read `git log --oneline -10` of the base to match the repo's scopes and wording.

## 2. Write it
- **Title**: Conventional Commits, `<type>(<scope>): <subject>`, imperative, lowercase start, no trailing period, at most 72 characters. One commit ahead: reuse its subject. Several: describe the whole branch.
- **Summary**: 1 to 3 sentences, what the branch does and why.
- **Added / Changed / Removed**: one `- ` bullet per meaningful item, what and why, not how, with the path or area in backticks. Write `None.` for an empty section. Describe what the diff does, not the commit messages; a hint in the arguments only guides the wording.
- Mention a breaking change under Changed, starting with `BREAKING:`.
- **Never add** `Co-Authored-By`, "Generated with", emoji or any other attribution line.

## 3. Print
Print the title alone in a fenced block, then the body in a second fenced `md` block, so each copies cleanly:

```md
## Summary
<sentences>

## Added
- <item>

## Changed
- <item>

## Removed
None.
```

Then stop.
