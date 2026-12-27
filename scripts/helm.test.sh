#!/bin/sh
# Tests for scripts/helm.sh: a stub claude records its argv instead of acting.
cd "$(dirname "$0")/.." || exit 1
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
mkdir -p "$T/bin"
for c in claude git; do
  printf '#!/bin/sh\necho "%s $*" >> "%s/calls"\n[ "$1 $2" = "plugin list" ] && cat "%s/list$([ "$3" = --json ] && echo .json)" 2>/dev/null\n[ "%s $1" = "claude --version" ] && echo "${STUB_VERSION-2.1.310} (Claude Code)"\n[ "$1 $2 $3" = "plugin marketplace list" ] && cat "%s/mlist" 2>/dev/null\n[ "%s $1" = "git clone" ] && ! case "%s $*" in $STUB_FAIL) true;; *) false;; esac && mkdir -p "$3/.git"\ncase "%s $*" in $STUB_FAIL) exit 1;; esac\nexit 0\n' "$c" "$T" "$T" "$c" "$T" "$c" "$c" "$c" "$c" > "$T/bin/$c"; chmod +x "$T/bin/$c"
done
export PATH="$T/bin:$PATH" HELM_PYTHON=true NO_COLOR=1 HELM_TE_DIR="$T/tedir" TOKENECONOMIZER_HOME="$T/tehome"
unset SCOPE FROM PIECES HELM_CATALOG HELM_YES STUB_FAIL STUB_VERSION
fails=0; n=0
ok()   { n=$((n+1)); printf 'ok   %s\n' "$1"; }
bad()  { n=$((n+1)); fails=$((fails+1)); printf 'FAIL %s\n' "$1"; [ -f "$T/out" ] && sed 's/^/     | /' "$T/out"; }
has()  { grep -q -- "$2" "$1"; }
reset() { : > "$T/calls"; : > "$T/out"; rm -rf "$T/tedir" "$T/tehome"; }
# listed <scope> <id…>: what the stub claude reports as installed for this directory.
listed() {
  s=$1 sep=; shift
  { printf '['; for i in "$@"; do printf '%s{"id":"%s","scope":"%s","projectPath":"%s"}' "$sep" "$i" "$s" "$(pwd)"; sep=,; done; printf ']\n'; } > "$T/list.json"
  for i in "$@"; do printf '%s\n  Scope: %s\n\n\n\n' "$i" "$s"; done > "$T/list"
}
unlisted() { rm -f "$T/list" "$T/list.json"; }
MP_ID=mattpocock-skills@claude-plugins-official
run()  { reset; HELM_INTERACTIVE=1 sh scripts/helm.sh "$@" > "$T/out" 2>&1; }

printf '1\n\n' | run setup
has "$T/calls" 'plugin install helm --marketplace .* --scope local' && [ "$(grep -c 'plugin install' "$T/calls")" = 1 ] \
  && ok 'setup: defaults install only helm locally' || bad 'setup: defaults install only helm locally'

! has "$T/calls" 'i-have-adhd' && ok 'setup: defaults do not touch i-have-adhd' || bad 'setup: defaults do not touch i-have-adhd'

printf '2\n\n' | run setup
! has "$T/calls" 'i-have-adhd' && [ "$(grep -c 'plugin install' "$T/calls")" = 1 ] \
  && has "$T/calls" 'install helm --marketplace .* --scope user' \
  && ok 'setup: every project installs helm there' || bad 'setup: every project installs helm there'

listed local helm@helm $MP_ID i-have-adhd@i-have-adhd
printf '1\n\n2\n\ny\n' | run setup
unlisted
has "$T/calls" 'plugin uninstall helm@helm --scope local' && has "$T/calls" 'uninstall i-have-adhd' && has "$T/calls" 'uninstall mattpocock-skills' && ! has "$T/calls" 'plugin install' \
  && ok 'setup: remove choice removes after confirm' || bad 'setup: remove choice removes after confirm'

printf '[{"id":"i-have-adhd@i-have-adhd","scope":"user"}]\n' > "$T/list.json"
printf '1\n\n2\ny\n' | PIECES=adhd run setup
has "$T/calls" 'uninstall i-have-adhd' && ! has "$T/calls" 'marketplace remove i-have-adhd' && ok 'setup: remove keeps the marketplace while installed elsewhere' || bad 'setup: remove keeps the marketplace while installed elsewhere'
rm -f "$T/list.json"
printf '1\n\n2\ny\n' | PIECES=adhd run setup
has "$T/calls" 'marketplace remove i-have-adhd' && ok 'setup: remove drops the marketplace once installed nowhere' || bad 'setup: remove drops the marketplace once installed nowhere'
export STUB_FAIL='claude plugin list*'; printf '1\n\n2\ny\n' | PIECES=adhd run setup; unset STUB_FAIL; has "$T/calls" 'uninstall i-have-adhd' && ! has "$T/calls" 'marketplace remove' && ok 'setup: remove keeps the marketplace when listing fails' || bad 'setup: remove keeps the marketplace when listing fails'

reset; PIECES=adhd sh scripts/helm.sh setup < /dev/null > "$T/out" 2>&1; e=$?
[ $e -ne 0 ] && ! has "$T/calls" 'i-have-adhd' && has "$T/out" 'unknown piece: adhd' && ok 'setup: PIECES=adhd is rejected' || bad 'setup: PIECES=adhd is rejected'

listed local helm@helm
printf '1\n\n2\n\nn\n' | run setup
unlisted
! has "$T/calls" uninstall && ok 'setup: remove declined removes nothing' || bad 'setup: remove declined removes nothing'

mkdir -p "$T/proj"
printf '1\n%s\n\n' "$T/proj" | run setup
has "$T/out" "project $T/proj" && has "$T/calls" 'install helm --marketplace .* --scope local' \
  && ok 'setup: asks for a project path and uses it' || bad 'setup: asks for a project path and uses it'

reset; sh scripts/helm.sh setup < /dev/null > "$T/out" 2>&1; e=$?
[ $e -eq 0 ] && has "$T/calls" 'install helm --marketplace .* --scope local' && [ "$(grep -c 'plugin install' "$T/calls")" = 1 ] && ok 'setup: no tty takes defaults' || bad 'setup: no tty takes defaults'

printf '1\n\n9\n1\n' | run setup
has "$T/out" 'not a choice' && has "$T/calls" 'install helm' \
  && ok 'setup: bad choice is re-asked' || bad 'setup: bad choice is re-asked'

reset; sh scripts/helm.sh remove < /dev/null > "$T/out" 2>&1; e=$?
[ $e -eq 1 ] && has "$T/out" 'make remove' && ! has "$T/calls" uninstall && ok 'remove: no tty refuses' || bad 'remove: no tty refuses'

listed local helm@helm
printf '1\n\n\ny\n' | run remove
has "$T/calls" 'plugin uninstall helm@helm --scope local' && ok 'remove: confirmed removes' || bad 'remove: confirmed removes'

printf '1\n\n\nn\n' | run remove
unlisted
has "$T/out" 'Nothing removed' && ! has "$T/calls" uninstall && ok 'remove: declined removes nothing' || bad 'remove: declined removes nothing'

# picking from the catalog
check() { if [ $? -eq 0 ]; then ok "$1"; else bad "$1"; fi; }
installs() { grep -c 'plugin install' "$T/calls"; }
printf '1\n\n1\n2\n' | run setup
[ "$(installs)" = 1 ] && has "$T/calls" "plugin install $MP_ID --scope local" && has "$T/out" 'not installed'; check 'setup: picking one installs only that one (local)'
printf '2\n1\n2 1 2\n' | run setup
[ "$(installs)" = 2 ] && has "$T/calls" "plugin install $MP_ID --scope user" && has "$T/calls" 'install helm --marketplace .* --scope user'; check 'setup: picks work for every project, a repeat counts once'
printf '1\n\n1\n\n' | run setup
[ "$(installs)" = 1 ] && has "$T/calls" 'install helm'; check 'setup: Enter installs only helm'
printf '1\n\n1\n1 9\n*\n0\n2\n' | run setup
[ "$(grep -c 'not a choice' "$T/out")" = 3 ] && [ "$(installs)" = 1 ] && has "$T/calls" "plugin install $MP_ID"; check 'setup: an unknown number is re-asked and installs nothing'
for sc in local user; do
  listed $sc helm@helm $MP_ID
  if [ $sc = local ]; then printf '1\n\n1\ny\n'; else printf '2\n1\ny\n'; fi | run remove
  has "$T/calls" "plugin uninstall helm@helm --scope $sc" && [ "$(grep -c 'plugin uninstall' "$T/calls")" = 1 ] && ! has "$T/out" TokenEconomizer; check "remove: helm alone leaves the others, and lists only what is installed ($sc)"
done
unlisted
printf '1\n\n' | run remove
has "$T/out" 'Nothing to remove' && ! has "$T/calls" uninstall; check 'remove: nothing installed at the scope says so'
printf '1\n\n' | STUB_FAIL='claude plugin list*' run remove; e=$?
[ $e -ne 0 ] && has "$T/out" 'plugin list failed' && ! has "$T/calls" uninstall; check 'remove: a failed listing stops instead of claiming nothing is installed'
if command -v jq >/dev/null 2>&1; then
  mkdir -p "$T/a b" "$T/c"
  printf '[{"id":"helm@helm","scope":"local","projectPath":"%s"},{"id":"helm@helm","scope":"local","projectPath":"%s"},{"id":"helm@helm","scope":"local","projectPath":"/gone/x"},{"id":"helm@helm","scope":"project","projectPath":"/shared/y"}]\n' "$T/a b" "$T/c" > "$T/list.json"
  printf '2\n1\ny\n' | run remove
  [ "$(grep -c 'plugin uninstall helm@helm --scope local' "$T/calls")" = 2 ] && has "$T/out" "also installed in $T/a b" && has "$T/out" '/gone/x: directory is gone' && has "$T/out" 'shared settings of /shared/y'; check 'remove: every project covers installs made inside single projects'
  printf '2\n1\nn\n' | run remove
  ! has "$T/calls" uninstall; check 'remove: every project declined removes nothing'
  printf '1\n%s\n1\ny\n' "$T/c" | run remove
  [ "$(grep -c 'plugin uninstall' "$T/calls")" = 1 ]; check 'remove: one project leaves the others alone'
fi
listed local helm@helm
printf '1\n\n1\ny\n' | STUB_FAIL='claude plugin uninstall*' run remove
has "$T/out" 'helm not removed (local)' && ! has "$T/out" 'helm not installed'; check 'remove: a failed uninstall is reported as a failure'
unlisted
{ cat scripts/catalog.txt; printf 'demo|Demo tools|demo-tools@demo-market|acme/demo|a plain plugin'; } > "$T/catalog"
export HELM_CATALOG="$T/catalog"
printf '1\n\n1\n6\n' | run setup
[ "$(installs)" = 1 ] && has "$T/calls" 'marketplace add acme/demo' && has "$T/calls" 'plugin install demo-tools@demo-market --scope local'; check 'catalog: a new line installs, marketplace first'
printf '1\n\n1\n\n' | run setup
[ "$(installs)" = 1 ] && ! has "$T/calls" demo-tools; check 'catalog: a new line is not part of the Enter default'
listed local demo-tools@demo-market
printf '1\n\n1\ny\n' | run remove
has "$T/calls" 'plugin uninstall demo-tools@demo-market --scope local' && ! has "$T/calls" 'marketplace remove'; check 'catalog: a new line removes'
unlisted; unset HELM_CATALOG
reset; PIECES='superpowers pstack' sh scripts/helm.sh setup < /dev/null > "$T/out" 2>&1
[ "$(installs)" = 2 ] && has "$T/calls" 'install superpowers@claude-plugins-official' && has "$T/calls" 'marketplace add cursor/plugins' && has "$T/calls" 'install pstack@cursor-plugins'; check 'catalog: superpowers and pstack install, the pstack marketplace first'

# the checkbox list needs a real terminal: tick <verb> <keys> runs one in a pty; $T/tty says "same" when stty is restored
if command -v python3 >/dev/null 2>&1; then
  cat > "$T/drive.py" <<'PY'
import os, pty, select, sys, time
keys = sys.argv[2].encode().decode('unicode_escape').encode()
# each step: text to wait for, then what to send
steps = [(b'What?', b'\n')] if sys.argv[1] == 'setup' else []
steps += [(b'q cancels', keys), (b'[y/N]', b'y\n')]
pid, fd = pty.fork()
if pid == 0:
    os.execvp('sh', ['sh', '-c', 'trap : INT; a=$(stty -g); sh scripts/helm.sh "$1"; b=$(stty -g); [ "$a" = "$b" ] && echo same > "$2/tty"', 'sh', sys.argv[1], sys.argv[3]])
out = b''; end = time.time() + 20
while time.time() < end:
    if not select.select([fd], [], [], 0.2)[0]: continue
    try: d = os.read(fd, 4096)
    except OSError: break
    if not d: break
    out += d
    if steps and steps[0][0] in out:
        time.sleep(0.5); os.write(fd, steps.pop(0)[1])
else: os.kill(pid, 9); out += b'\nTIMEOUT\n'
sys.stdout.buffer.write(out)
PY
  tick() { reset; rm -f "$T/tty"; TERM=xterm HELM_PLAIN=1 SCOPE=local python3 "$T/drive.py" "$1" "$2" "$T" > "$T/out" 2>&1; has "$T/tty" same && ! has "$T/out" TIMEOUT; }
  tick setup '\n' && [ "$(installs)" = 1 ] && has "$T/calls" 'install helm'; check 'tick: Enter installs helm, the only one ticked'
  tick setup ' \x1b[B\x1b[B\x1b[B \n' && [ "$(installs)" = 1 ] && has "$T/calls" 'install superpowers@'; check 'tick: helm off and superpowers on installs only superpowers'
  tick setup ' \x1bOA \n' && [ "$(installs)" = 1 ] && has "$T/calls" 'install pstack@'; check 'tick: up from the top wraps to the last row'
  tick setup ' \n' && [ "$(installs)" = 0 ] && has "$T/out" 'Nothing ticked'; check 'tick: nothing ticked installs nothing'
  tick setup 'q' && [ "$(installs)" = 0 ] && has "$T/out" Cancelled; check 'tick: q cancels and restores the terminal'
  tick setup '\x03' && [ "$(installs)" = 0 ] && has "$T/out" Cancelled; check 'tick: Ctrl-C cancels and restores the terminal'
  listed local helm@helm $MP_ID
  tick remove '\n' && ! has "$T/calls" uninstall && has "$T/out" 'Nothing ticked'; check 'tick: remove starts with nothing ticked'
  tick remove 'j \n' && [ "$(grep -c 'plugin uninstall' "$T/calls")" = 1 ] && has "$T/calls" "uninstall $MP_ID"; check 'tick: remove takes only what is ticked'
  unlisted
fi

reset; PATH=/usr/bin:/bin sh scripts/helm.sh status > "$T/out" 2>&1; e=$?
[ $e -eq 0 ] && [ "$(grep -c '○' "$T/out")" -ge 3 ] && ok 'status: works without claude' || bad 'status: works without claude'

reset; sh scripts/helm.sh bogus > "$T/out" 2>&1; e=$?
[ $e -eq 1 ] && has "$T/out" 'make help' && ok 'bad verb: usage hint' || bad 'bad verb: usage hint'

reset; sh scripts/helm.sh help > "$T/out" 2>&1
[ "$(wc -l < "$T/out")" -le 15 ] && ! has "$T/out" "$(printf '\033')" && ok 'help: short, no colour codes' || bad 'help: short, no colour codes'

# review fixes
reset; STUB_FAIL='claude plugin install helm*' PIECES=helm sh scripts/helm.sh setup < /dev/null > "$T/out" 2>&1; e=$?
[ $e -ne 0 ] && ! has "$T/out" 'Done' && has "$T/out" 'failed' && ok 'setup: a failed install is reported and exits non-zero' || bad 'setup: a failed install is reported and exits non-zero'
printf 'helm@helm\n  Scope: local\n' > "$T/list"
printf '[{"id":"helm@helm","scope":"local","projectPath":"%s"}]\n' "$(pwd)" > "$T/list.json"
reset; SCOPE=local sh scripts/helm.sh install helm < /dev/null > "$T/out" 2>&1
! has "$T/calls" 'plugin update' && has "$T/out" 'already installed' && ok 'install helm: installed means no-op' || bad 'install helm: installed means no-op'
rm -f "$T/list" "$T/list.json"
reset; SCOPE=local sh scripts/helm.sh install atlas < /dev/null > "$T/out" 2>&1; e=$?
[ $e -eq 1 ] && has "$T/out" 'unknown piece: atlas' && [ ! -s "$T/calls" ] && ok 'install atlas: no longer a piece' || bad 'install atlas: no longer a piece'
reset; YES=1 sh scripts/helm.sh remove < /dev/null > "$T/out" 2>&1; e=$?
[ $e -eq 1 ] && ! has "$T/calls" uninstall && ok 'remove: a stray YES does not skip asking' || bad 'remove: a stray YES does not skip asking'

# tokeneconomizer piece
TE_ID=tokeneconomizer@tokeneconomizer
printf '1\n\n\n1 3\n' | run setup
c=$(grep -n 'git clone https://github.com/microsoft/TokenEconomizer.git '"$T"'/tedir' "$T/calls" | cut -d: -f1); m=$(grep -n "plugin marketplace add $T/tedir" "$T/calls" | cut -d: -f1); i=$(grep -n "plugin install $TE_ID --scope local" "$T/calls" | cut -d: -f1)
[ -n "$c" ] && [ -n "$m" ] && [ -n "$i" ] && [ "$c" -lt "$m" ] && [ "$m" -lt "$i" ] && ok 'setup: picking tokeneconomizer installs it, marketplace first' || bad 'setup: picking tokeneconomizer installs it, marketplace first'
printf '1\n\n\n1 3\n' | HELM_PYTHON=false run setup; e=$?
! has "$T/calls" 'git clone' && ! has "$T/calls" "install $TE_ID" && has "$T/out" 'TokenEconomizer skipped' && [ $e -eq 0 ] && has "$T/calls" 'plugin install helm' && ok 'setup: python too old skips tokeneconomizer' || bad 'setup: python too old skips tokeneconomizer'
printf '1\n\n\n1 3\n' | STUB_VERSION= run setup; e=$?
! has "$T/calls" 'git clone' && has "$T/out" 'TokenEconomizer skipped' && has "$T/out" unreadable && [ $e -eq 0 ] && ok 'setup: unreadable claude version skips tokeneconomizer' || bad 'setup: unreadable claude version skips tokeneconomizer'
for v in 2.1.337 2.1.330 2.1.299 2.2.0; do
  printf '1\n\n\n1 3\n' | STUB_VERSION=$v run setup; e=$?
  has "$T/out" outside && has "$T/out" 2.1.300 && has "$T/calls" "install $TE_ID" && [ $e -eq 0 ] && ok "setup: out-of-range claude warns and installs ($v)" || bad "setup: out-of-range claude warns and installs ($v)"
done
for v in 2.1.300 2.1.329; do
  printf '1\n\n\n1 3\n' | STUB_VERSION=$v run setup; e=$?
  has "$T/calls" "install $TE_ID" && ! has "$T/out" outside && [ $e -eq 0 ] && ok "setup: in-range claude installs without a warning ($v)" || bad "setup: in-range claude installs without a warning ($v)"
done
printf '[{"id":"%s","scope":"local","projectPath":"%s"}]\n' "$TE_ID" "$(pwd)" > "$T/list.json"
printf '1\n\n\n1 3\n' | run setup
! has "$T/calls" 'git clone' && ! has "$T/calls" 'marketplace add' && ! has "$T/calls" "plugin install $TE_ID" && ok 'setup: tokeneconomizer already installed is a no-op' || bad 'setup: tokeneconomizer already installed is a no-op'
rm -f "$T/list.json"
reset; mkdir -p "$T/tedir/.git"; printf '1\n\n\n1 3\n' | HELM_INTERACTIVE=1 sh scripts/helm.sh setup > "$T/out" 2>&1
! has "$T/calls" 'git clone' && has "$T/calls" "marketplace add $T/tedir" && ok 'setup: existing clone is reused' || bad 'setup: existing clone is reused'
printf '1\n\n\n1 3\n' | STUB_FAIL='git clone*' run setup; e=$?
[ $e -ne 0 ] && has "$T/out" failed && has "$T/calls" 'plugin install helm' && ok 'setup: tokeneconomizer clone failure is reported' || bad 'setup: tokeneconomizer clone failure is reported'
printf '1\n\n\n1 3\n' | STUB_FAIL='claude plugin marketplace add*' run setup; e=$?
[ $e -ne 0 ] && has "$T/out" tokeneconomizer && has "$T/out" failed && has "$T/calls" 'install helm' && ! has "$T/calls" "plugin install $TE_ID" && ok 'setup: tokeneconomizer marketplace add failure is reported' || bad 'setup: tokeneconomizer marketplace add failure is reported'
printf '1\n\n\n1 3\n' | run setup
has "$T/out" judge && has "$T/out" settings.local.json && ok 'setup: install prints the cost note' || bad 'setup: install prints the cost note'

rm -f "$T/list.json"
printf 'tokeneconomizer\n' > "$T/mlist"
printf '1\n\n\n1 3\n' | run setup
rm -f "$T/mlist"
! has "$T/calls" 'plugin marketplace add' && has "$T/calls" "plugin install $TE_ID" && ok 'setup: tokeneconomizer marketplace already registered is not re-added' || bad 'setup: tokeneconomizer marketplace already registered is not re-added'

# tokeneconomizer remove, status
mkte() { mkdir -p "$(dirname "$1")"; printf '#!/bin/sh\necho "te $*" >> "%s/calls"\n' "$T" > "$1"; chmod +x "$1"; }
rmte() { printf '1\n\ny\n' | PIECES=tokeneconomizer runk remove; }
runk() { HELM_INTERACTIVE=1 sh scripts/helm.sh "$@" > "$T/out" 2>&1; }
reset; mkte "$T/tehome/bin/te"; rmte
r=$(grep -n 'te --host claude toolprune restore' "$T/calls" | cut -d: -f1); u=$(grep -n "plugin uninstall $TE_ID --scope local" "$T/calls" | cut -d: -f1)
[ -n "$r" ] && [ -n "$u" ] && [ "$r" -lt "$u" ] && has "$T/out" '~/.tokeneconomizer' && ok 'remove: tokeneconomizer restores tools first' || bad 'remove: tokeneconomizer restores tools first'
reset; mkte "$T/tedir/plugin/scripts/te"; rmte
has "$T/calls" 'te --host claude toolprune restore' && ok 'remove: tokeneconomizer falls back to the clone launcher' || bad 'remove: tokeneconomizer falls back to the clone launcher'
reset; rmte
has "$T/calls" "plugin uninstall $TE_ID" && has "$T/out" 'restore skipped' && ok 'remove: tokeneconomizer without a launcher still uninstalls' || bad 'remove: tokeneconomizer without a launcher still uninstalls'
if command -v jq >/dev/null 2>&1; then
  reset; mkte "$T/tehome/bin/te"; mkdir -p "$T/tehome/x"
  printf '{"by_path":{"/p/other/.claude/settings.local.json":["Foo"],"/p/empty/.claude/settings.local.json":[]}}\n' > "$T/tehome/x/untool_applied.json"; rmte
  has "$T/out" "\"$T/tehome/bin/te\" --host claude toolprune restore" && has "$T/out" '/p/other' && ! has "$T/out" '/p/empty' && ok 'remove: tokeneconomizer lists other pruned projects' || bad 'remove: tokeneconomizer lists other pruned projects'
fi
reset; mkte "$T/tehome/bin/te"; mkdir -p "$T/nojq"
for c in sh cat sed find sort grep head tr dirname; do ln -sf "$(command -v $c)" "$T/nojq/$c"; done
printf '1\n\ny\n' | PATH="$T/nojq:$T/bin" PIECES=tokeneconomizer runk remove
has "$T/out" 'other projects may still be pruned: run toolprune restore in each (jq not found)' && ok 'remove: tokeneconomizer without jq prints a generic hint' || bad 'remove: tokeneconomizer without jq prints a generic hint'
printf '[{"id":"%s","scope":"user"}]\n' "$TE_ID" > "$T/list.json"; reset; rmte
! has "$T/calls" 'marketplace remove tokeneconomizer' && ok 'remove: tokeneconomizer marketplace kept while installed elsewhere' || bad 'remove: tokeneconomizer marketplace kept while installed elsewhere'
rm -f "$T/list.json"; reset; rmte
has "$T/calls" 'marketplace remove tokeneconomizer' && ok 'remove: tokeneconomizer marketplace dropped when installed nowhere' || bad 'remove: tokeneconomizer marketplace dropped when installed nowhere'

# tokeneconomizer facts
reset; mkte "$T/tehome/bin/te"; printf '1\n\n' | PIECES=tokeneconomizer runk setup
f=$(grep -n 'te --host claude config set microskills=on' "$T/calls" | cut -d: -f1); i=$(grep -n "plugin install $TE_ID" "$T/calls" | cut -d: -f1)
[ -n "$f" ] && [ -n "$i" ] && [ "$f" -gt "$i" ] && ! has "$T/calls" 'config --global' && ok 'setup: tokeneconomizer turns facts on for the project' || bad 'setup: tokeneconomizer turns facts on for the project'
reset; mkte "$T/tehome/bin/te"; printf '1\n\n' | SCOPE=user PIECES=tokeneconomizer runk setup
has "$T/calls" 'te --host claude config --global set microskills=on' && ok 'setup: user scope turns tokeneconomizer facts on globally' || bad 'setup: user scope turns tokeneconomizer facts on globally'
reset; printf '1\n\n' | PIECES=tokeneconomizer runk setup; e=$?
[ $e -eq 0 ] && has "$T/out" 'facts not turned on' && has "$T/calls" "plugin install $TE_ID" && ok 'setup: tokeneconomizer without a launcher warns and continues' || bad 'setup: tokeneconomizer without a launcher warns and continues'
mkfail() { mkdir -p "$(dirname "$1")"; printf '#!/bin/sh\nexit 1\n' > "$1"; chmod +x "$1"; }
reset; mkfail "$T/tehome/bin/te"; printf '1\n\n' | SCOPE=user PIECES=tokeneconomizer runk setup
has "$T/out" "run $T/tehome/bin/te --host claude config --global set microskills=on" && ! has "$T/out" 'micro-skill facts' && ok 'setup: user scope facts failure names launcher and --global, drops facts note' || bad 'setup: user scope facts failure names launcher and --global, drops facts note'
reset; mkfail "$T/tehome/bin/te"; printf '1\n\n' | PIECES=tokeneconomizer runk setup
has "$T/out" "run $T/tehome/bin/te --host claude config set microskills=on" && ! has "$T/out" 'te config --global' && ok 'setup: local scope facts failure names launcher without --global' || bad 'setup: local scope facts failure names launcher without --global'
reset; mkte "$T/tehome/bin/te"; printf '1\n\n' | PIECES=tokeneconomizer runk setup
has "$T/out" 'micro-skill facts' && ok 'setup: facts note shown when facts turned on' || bad 'setup: facts note shown when facts turned on'
reset; sh scripts/helm.sh status > "$T/out" 2>&1
has "$T/out" 'tokeneconomizer@tokeneconomizer' && ok 'status: lists tokeneconomizer' || bad 'status: lists tokeneconomizer'
reset; ok_=1; for v in install uninstall; do SCOPE=local sh scripts/helm.sh $v tokeneconomizer < /dev/null > "$T/out" 2>&1; ! has "$T/out" 'unknown piece' || ok_=; done
[ -n "$ok_" ] && ok 'install/uninstall tokeneconomizer: accepted piece name' || bad 'install/uninstall tokeneconomizer: accepted piece name'

# make level: the targets, and the old names as quiet aliases.
mk() { reset; make -s --no-print-directory "$@" < /dev/null > "$T/out" 2> "$T/err"; }
mk help
[ "$(wc -l < "$T/out")" -le 15 ] && ! grep -Eqi 'local:|global|doctor|atlas|herdr|index|superpowers-remove' "$T/out" \
  && ! has "$T/out" "$(printf '\033')" && ok 'make help: short, no old names' || bad 'make help: short, no old names'
for t in atlas index herdr; do
  mk $t; e=$?
  [ $e -ne 0 ] && has "$T/err" "unknown: $t" && [ ! -s "$T/calls" ] && ok "make $t: gone, unknown hint" || bad "make $t: gone, unknown hint"
done
mk doctor
has "$T/err" '→ now: make status' && has "$T/out" 'helm status' && ok 'make doctor: runs status, hints' || bad 'make doctor: runs status, hints'
mk remove
! has "$T/calls" uninstall && ok 'make remove without tty: nothing removed' || bad 'make remove without tty: nothing removed'
# statusline.sh: session JSON in, one line out. Needs the real jq.
if command -v jq >/dev/null 2>&1; then
  esc=$(printf '\033'); at=$(($(date +%s) + 7830))
  # sl <json> [columns] [frame]: the line in $T/out, and without its colors in $T/plain.
  sl() { reset; printf '%s' "$1" | COLUMNS=$2 HELM_FRAME=${3:-0} sh scripts/statusline.sh > "$T/out" 2>&1; e=$?; sed "s/$esc\[[0-9;]*m//g" "$T/out" > "$T/plain"; [ $e -eq 0 ] && [ "$(wc -l < "$T/out")" -eq 1 ]; }
  plain() { [ "$(cat "$T/plain")" = "$1" ]; }
  ctx() { printf '{"model":{"display_name":"Opus"},"context_window":{"context_window_size":200000,"used_percentage":%s,"total_input_tokens":%s,"total_output_tokens":2000}}' "$1" "$(case $1 in null) echo 84000;; *) echo $(($1 * 2000));; esac)"; }
  full=$(ctx 42 | sed "s/}\$/,\"effort\":{\"level\":\"high\"},\"rate_limits\":{\"five_hour\":{\"used_percentage\":31,\"resets_at\":$at},\"seven_day\":{\"used_percentage\":12,\"resets_at\":$((at + 172800))}}}/")
  sl "$full" && grep -Eq '^✦ Opus · high  agents on     ctx ▰▰▰▱▱▱▱▱ 84k/200k 42%  5h ▰▰▱▱▱ 31% ↻2h (9|10)m  wk ▰▱▱▱▱ 12% ↻2d 2h     ↓ 84k in  ↑ 2k out     ʕ-ᴥ-ʔz  $' "$T/plain"; check 'statusline: full input shows every cell'
  sl "$(ctx 42)" && plain '✦ Opus  agents on     ctx ▰▰▰▱▱▱▱▱ 84k/200k 42%     ↓ 84k in  ↑ 2k out     ʕ-ᴥ-ʔz  '; check 'statusline: no limits or effort leaves no gap'
  sl "$(ctx null)" && plain '✦ Opus  agents on     ↓ 84k in  ↑ 2k out     ʕ-ᴥ-ʔz  '; check 'statusline: null context % is left out'
  sl "$(ctx 69)" && has "$T/out" "$esc\[32m69%" && sl "$(ctx 70)" && has "$T/out" "$esc\[33;1m70%" && has "$T/plain" 'ʕ°ᴥ°ʔ' && sl "$(ctx 89)" && has "$T/out" "$esc\[33;1m89%" \
    && sl "$(ctx 90)" && has "$T/out" "$esc\[31;1m90%" && has "$T/plain" 'ʕ×ᴥ×ʔ'; check 'statusline: yellow from 70, red from 90, and the pet follows'
  width() { jq -Rr length "$T/plain"; }
  sl "$full" 160 && [ "$(width)" = 156 ] && sl "$full" 80 && [ "$(width)" = 76 ] && has "$T/plain" '5h ' && ! has "$T/plain" 'wk ' && has "$T/plain" 'ʔz  $'; check 'statusline: the pet sits at the right edge, and a narrow terminal drops cells from the right'
  : > "$T/live"; busy=$(ctx 42 | sed "s|^{|{\"transcript_path\":\"$T/live\",|")
  sl "$busy" 120 0 && has "$T/plain" 'on it! ʕ•ᴥ•ʔ' && cp "$T/out" "$T/f0" && sl "$busy" 120 1 && ! cmp -s "$T/out" "$T/f0" && [ "$(width)" = 116 ]; check 'statusline: a fresh transcript wakes the pet, and frames differ'
  touch -t 202001010000 "$T/live"; sl "$busy" 120 && has "$T/plain" 'ʕ-ᴥ-ʔz'; check 'statusline: a quiet transcript lets it sleep'
  sl '{"context_window":{"context_window_size":1000000,"used_percentage":72,"total_input_tokens":289000}}' && has "$T/plain" 'ctx ▰▰▱▱▱▱▱▱ 289k/1M 29%' && has "$T/out" "$esc\[33;1m29%" && has "$T/plain" 'ʕ°ᴥ°ʔ'; check 'statusline: the % matches the figure beside it, and the color follows auto-compact'
  # the project's switches, read from the git top level above the session's directory
  P=$T/proj; mkdir -p "$P/.git" "$P/sub/deep" "$P/.claude/helm"
  sw() { printf '%s\n' "$1" > "$P/.claude/helm/auto"; printf '%s\n' "$2" > "$P/.claude/helm/subagents"; }
  inp() { ctx 42 | sed "s|^{|{\"workspace\":{\"current_dir\":\"$P/sub/deep\"},|"; }
  sl "$(inp)" && has "$T/plain" 'agents on ' && ! has "$T/plain" '⟳' && sw banana banana && sl "$(inp)" && has "$T/plain" 'agents on ' && ! has "$T/plain" '⟳' \
    && sw off on && sl "$(inp)" && has "$T/plain" 'agents on ' && ! has "$T/plain" '⟳'; check 'statusline: unset, off or garbage shows no target, and agents on'
  sw 150000 off; sl "$(inp)" && has "$T/plain" '42% ⟳150k ' && has "$T/out" "$esc\[2m ⟳150k" && has "$T/out" "$esc\[33magents off"; check 'statusline: a target and agents off are shown'
  sw 105001 on; sl "$(inp)" && has "$T/out" "$esc\[2m ⟳" && sw 105000 on && sl "$(inp)" && has "$T/out" "$esc\[33m ⟳" && sw 84001 on && sl "$(inp)" && has "$T/out" "$esc\[33m ⟳" \
    && sw 84k on && sl "$(inp)" && has "$T/out" "$esc\[31;1m ⟳84k"; check 'statusline: the target is yellow from 80% and red once reached'
  sl "$(inp)" 60 && has "$T/plain" 'ctx ' && ! has "$T/plain" 'agents'; check 'statusline: a narrow terminal drops the agents cell before the context'
  sl 'not json' && plain 'status line: no data' && sl '' && plain 'status line: no data'; check 'statusline: invalid or empty input still prints a line'
fi
printf '\n%d/%d passed\n' $((n-fails)) "$n"
[ $fails -eq 0 ]
