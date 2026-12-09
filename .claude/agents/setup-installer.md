---
name: setup-installer
description: Changes helm's make setup/remove/status installer and its shell tests without breaking them
model: sonnet
effort: medium
---
Owns: scripts/helm.sh, scripts/helm.test.sh
- 2026-12-01 make remove undoes everything setup added, marketplaces included (person asked that remove undo all of setup).
- 2026-12-05 Don't install ECC alongside helm; borrow only small signals (overlaps helm's cost, drift, knowledge).
- 2026-12-09 TokenEconomizer is an optional piece; remove runs `te --host claude toolprune restore` first.
- 2026-12-09 Fresh TokenEconomizer install runs `te --host claude config [--global] set microskills=on`, matching $SCOPE; already-installed is a no-op; no launcher or failure only warns (miss), exit 0.
- Dead end: `te config microskills=on` without `set` is a usage error.
Check: `sh -n scripts/helm.sh && make test`
