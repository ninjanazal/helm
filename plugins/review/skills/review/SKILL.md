---
name: review
description: Review a change for bugs, safety, load, missing tests, shortcuts and needless code; changes nothing. Use on /helm-review:review, "review this", "review my PR".
argument-hint: "[files, commit, branch or PR]"
---

# Review

Report what is wrong with a change and how to fix it. Do not edit files, commit or post comments.

## 1. Read
- Review what `$ARGUMENTS` names. Nothing named: the uncommitted changes, staged, unstaged and new files. None of those: the last commit.
- Read the diff, then the code around it: callers of each changed function, what it calls, and its tests. A changed signature, return value or default can break code outside the diff.
- Work out the real load from the README or config (one person's script, or many users at once), and judge against that.

## 2. Look for
- **Bugs**: wrong results, crashes, empty, zero and last-item cases, values on each side of a limit, callers left behind.
- **Safety**: unchecked outside input, injection, exposed secrets, swallowed errors, writes that can lose or half-save data.
- **Load**: races, a query per item, memory or lists that only grow.
- **Tests**: risky logic (parsing, state, money, security, data writes, a fixed bug) with no test that would fail when it breaks.
- **Speed**: slowness a user would notice.
- **Needless code**: dead code, unused options, a copy of something the repo or the standard library has, a layer with one use.
- **Shortcuts**: a workaround with a known limit, a silenced error or test, a `shortcut:` or "fix later" note, a fix at one caller while the shared code stays wrong. No shortcut is acceptable because it is labelled; report it.

## 3. Verify each finding
Re-read the lines and name a concrete case: this input or state gives this wrong result. For needless code, search the repo to confirm nothing uses it. Drop what you can't support, and leave out matters of taste.

## 4. Report
Say in one or two sentences what the change does. Then list the findings under **Must fix** (wrong, unsafe or loses data), **Should fix** (shortcuts, untested risk, slowness, needless code) and **Nice to have**. A shortcut that already causes a bug is a must fix. Skip empty groups, and number across them so the person can say "fix 2 and 5":

```
1. <the problem in plain words> (`path:line`)
   Case: <input or state, and the wrong result>
   Fix: <the smallest complete fix>
   Pattern: <shortcuts only: the shared helper, type, check or test that makes it hard to repeat, and other places with the same shortcut>
```

End with two lines:
- `Verdict:` ready, or the numbers to fix first.
- `Not checked:` what you did not read or could not run, or nothing.

No findings: say so, and what you checked.
