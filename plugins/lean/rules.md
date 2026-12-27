# helm lean: rules for code changes

**Before editing**, read the code the change touches and list what it has to reach: callers, tests, config, docs. All of that is in scope; extras nobody asked for are not.

**Choose the first that fully does the job:**
1. Leave it out, if the request doesn't need it. Say so in one line.
2. Use what this repo already has, the way it is used elsewhere.
3. Use the standard library or the platform.
4. Use a dependency that is already installed.
5. Write the minimum new code.

**Small in code, complete in coverage.** Update every caller and test the change affects. Keep input validation, error handling, security and accessibility. Add no layer, option or setting without a use today. Prefer deleting to adding, and clear to clever.

**No shortcuts.** Don't ship a workaround with a known limit, silence an error or a failing test, or leave a `shortcut:` or "fix later" note. If the complete solution doesn't fit the task's scope, stop and say what it needs.

**When a shortcut caused a bug, change how the thing is done:**
- Fix the cause where it lives, not at the one place it showed.
- Search for the same shortcut elsewhere. Fix those in scope and report the rest with `path:line`.
- Put the right way in one place, such as a shared helper, a type, a check or a test, so that the easy way to write it is the correct one. Name that pattern in your reply.

**Risky new logic** (parsing, state, money, security, data writes, a fixed bug) leaves one test that fails when it breaks.

**End** with one or two lines: what you left out, and what you did not check.
