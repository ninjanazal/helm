#!/bin/sh
# helm setup script: the make targets call this. Asks where and what when a person is there to answer.
#   sh scripts/helm.sh help|setup|remove|status|check|bench
#   non-interactive (used by the old make names): install|uninstall <piece>, update, enable, disable, test, validate
# Presets, all optional: SCOPE=local|user  PROJECT=<dir>  FROM=here|github  PIECES="helm mattpocock tokeneconomizer"  HELM_YES=1
# What setup and remove offer is in scripts/catalog.txt (HELM_CATALOG=<file> for another list).

ROOT=$(cd "$(dirname "$0")/.." && pwd)
PLUGIN=helm MARKETPLACE=helm GITHUB=ninjanazal/helm
ID=$PLUGIN@$MARKETPLACE
AD=i-have-adhd@i-have-adhd AD_MKT=ayghri/i-have-adhd
TE=tokeneconomizer@tokeneconomizer TE_MKT=tokeneconomizer TE_SRC=https://github.com/microsoft/TokenEconomizer.git
TE_DIR=${HELM_TE_DIR:-$HOME/.local/share/helm/TokenEconomizer}
TE_HOME=${TOKENECONOMIZER_HOME:-$HOME/.tokeneconomizer}
TE_CC_MIN=300 TE_CC_MAX=329 TE_PY_MIN=10 # supported Claude Code 2.1.<min..max>, Python 3.<min>+
HELM_PYTHON=${HELM_PYTHON:-python3}
CATALOG=${HELM_CATALOG:-$ROOT/scripts/catalog.txt}
DEFAULT="helm mattpocock tokeneconomizer" # what Enter, or nobody to ask, installs
LEGACY=adhd # installed by older helm; remove still cleans it up

if [ -t 1 ] && [ -z "$NO_COLOR" ]; then
  B=$(printf '\033[1m') D=$(printf '\033[2m') R=$(printf '\033[0m') G=$(printf '\033[32m')
  Y=$(printf '\033[33m') C=$(printf '\033[36m') M=$(printf '\033[35m')
else B= D= R= G= Y= C= M=; fi

say()  { printf '%s\n' "$*"; }
done_() { say "${G}✔${R} $*"; }
miss() { say "${D}○ $*${R}"; }
step() { printf '\n%s▸%s %s%s%s\n' "$C" "$R" "$B" "$*" "$R"; }
die()  { say "$*" >&2; exit 1; }
# Ask only when someone can answer: stdin is a terminal (or HELM_INTERACTIVE=1, for tests).
interactive() { [ -n "$HELM_INTERACTIVE" ] || [ -t 0 ]; }
has_claude() { command -v claude >/dev/null 2>&1; }

scope_word() { [ "$1" = user ] && say 'every project' || say "project $(pwd)"; }
source_() { [ "$FROM" = github ] && say "$GITHUB" || say "$ROOT"; }

# load_list: read the installed plugins once, for a menu; drop_list goes back to asking claude. Fails when claude does.
load_list() {
  LISTED=1
  if command -v jq >/dev/null 2>&1; then LIST=$(claude plugin list --json 2>/dev/null); else LIST=$(claude plugin list 2>/dev/null); fi
}
drop_list() { LISTED= LIST=; }
plugin_list() { if [ -n "$LISTED" ]; then printf '%s\n' "$LIST"; else claude plugin list "$@" 2>/dev/null; fi; }

# plugin_scopes <id>: the scopes it is installed at, space separated (empty when none or no claude).
plugin_scopes() {
  has_claude || return 0
  if command -v jq >/dev/null 2>&1; then
    # local installs belong to one project: count only the ones for the current directory.
    plugin_list --json | jq -r --arg id "$1" --arg cwd "$(pwd)" \
      '[.[] | select(.id == $id) | select(.scope != "local" or .projectPath == $cwd) | .scope] | unique | join(" ")'
  else
    plugin_list | grep -A3 "$1" | sed -n 's/.*Scope: *//p' | sort -u | tr '\n' ' '
  fi
}
at_scope() { case " $(plugin_scopes "$1") " in *" $SCOPE "*) return 0;; esac; return 1; }

# projects_with <id> [scope]: the projects that have it at local (or the given) scope, one path per line. Needs jq.
projects_with() {
  has_claude && command -v jq >/dev/null 2>&1 || return 0
  plugin_list --json | jq -r --arg id "$1" --arg s "${2:-local}" \
    '[.[] | select(.id == $id and .scope == $s) | .projectPath // empty] | unique | .[]' 2>/dev/null
}
# removable <id>: installed at SCOPE; every project also counts the installs made inside single projects.
removable() { at_scope "$1" || { [ "$SCOPE" = user ] && [ -n "$(projects_with "$1")" ]; }; }

# piece_state <piece>: one short word for the menus.
piece_state() {
  if [ "$ACTION" = remove ]; then
    n=0; [ "$SCOPE" != user ] || n=$(projects_with "$(piece_id "$1")" | grep -c .)
    at_scope "$(piece_id "$1")" && w="installed ($SCOPE)" || w=installed
    [ "$n" -eq 0 ] || w="$w, in $n project(s)"
    say "$w"; return
  fi
  case $1 in
    helm) at_scope "$ID" && say "installed ($SCOPE) → update" || say 'not installed' ;;
    *) at_scope "$(piece_id "$1")" && say "installed ($SCOPE)" || say 'not installed' ;;
  esac
}
# entry <piece>: its catalog line, in c_label c_id c_src c_desc; 1 when there is none.
entry() {
  [ "$1" = adhd ] && { c_label=i-have-adhd c_id=$AD c_src=$AD_MKT c_desc='installed by older helm'; return 0; }
  while IFS='|' read -r c_name c_label c_id c_src c_desc || [ -n "$c_name" ]; do
    [ "$c_name" = "$1" ] && return 0
  done < "$CATALOG"
  return 1
}
# catalog: every piece name, in file order.
catalog() { while IFS='|' read -r c_name _ || [ -n "$c_name" ]; do case $c_name in ''|'#'*) ;; *) say "$c_name";; esac; done < "$CATALOG"; }
piece_id() { entry "$1" && say "$c_id"; }
piece_label() { entry "$1" && say "$c_label"; }
# check_pieces <allowed…>: stop on a name in PIECES that is not one of them.
check_pieces() { for p in $PIECES; do case " $* " in *" $p "*) ;; *) die "usage: make help  (unknown piece: $p)";; esac; done; }

# ask_pieces <default> <piece…>: a numbered list to pick from; sets PIECES. Empty takes the default.
ask_pieces() {
  default=$1; shift
  say ''; say "${B}Which?${R} ${D}(numbers separated by spaces; empty: $default)${R}"
  i=0
  for p in "$@"; do
    i=$((i+1)); entry "$p"
    printf '  %s) %-20s %s%s%s\n     %s\n' "$i" "$c_label" "$D" "$(piece_state "$p")" "$R" "$c_desc"
  done
  while :; do
    printf '> '; read -r a || a=
    PIECES= bad=
    set -f
    for k in $a; do
      i=0 hit=
      for p in "$@"; do i=$((i+1)); [ "$k" = "$i" ] && hit=$p; done
      [ -n "$hit" ] || { bad=$k; break; }
      case " $PIECES " in *" $hit "*) ;; *) PIECES="$PIECES $hit";; esac
    done
    set +f
    [ -n "$bad" ] && { say "${Y}not a choice:${R} $bad"; continue; }
    PIECES=${PIECES:-$default}
    return
  done
}

# ask_scope: sets SCOPE unless preset or nobody to ask.
ask_scope() {
  case $SCOPE in global) SCOPE=user;; local|user) return;; esac
  SCOPE=local
  interactive || return 0
  say ''; say "${B}Where?${R}"
  say '  1) this project only   (default)'
  say '  2) every project'
  while :; do
    printf '> '; read -r a || a=
    case $a in ''|1) SCOPE=local; break;; 2) SCOPE=user; return;; *) say "${Y}not a choice:${R} $a";; esac
  done
  ask_project
}

# ask_project: local scope works on the current directory; let the person pick another. Empty keeps it.
ask_project() {
  [ -n "$PROJECT" ] && return
  interactive || return 0
  say ''; say "${B}Project path?${R} ${D}(empty: $(pwd))${R}"
  while :; do
    printf '> '; read -r a || a=
    case $a in '~') a=$HOME;; '~/'*) a=$HOME/${a#\~/};; esac
    [ -z "$a" ] && return
    [ -d "$a" ] && { PROJECT=$a; use_project; return; }
    say "${Y}not a directory:${R} $a"
  done
}
# use_project: claude's local scope follows the working directory, so move there.
use_project() { [ -n "$PROJECT" ] && [ "$SCOPE" != user ] && { cd "$PROJECT" || die "${Y}○${R} cannot enter $PROJECT"; }; return 0; }

need_claude() { has_claude || die "${Y}○${R} claude not found: install Claude Code first."; }

install_helm() {
  need_claude
  if at_scope "$ID"; then
    done_ "helm already installed ($SCOPE)"
  else
    claude plugin install "$PLUGIN" --marketplace "$(source_)" --scope "$SCOPE" && done_ "helm installed ($SCOPE)"
  fi
}
# install_plugin <id> <label>: install a plugin at SCOPE unless it is already there.
install_plugin() { need_claude; if at_scope "$1"; then done_ "$2 already installed ($SCOPE)"; else claude plugin install "$1" --scope "$SCOPE" && done_ "$2 installed ($SCOPE)"; fi; }
# uninstall_plugin <id> <label>: remove a plugin from SCOPE.
uninstall_plugin() {
  has_claude || { miss "$2 not removed: claude not found"; return 0; }
  if err=$(claude plugin uninstall "$1" --scope "$SCOPE" 2>&1 </dev/null); then done_ "$2 removed ($SCOPE)"
  elif at_scope "$1"; then say "${Y}✘${R} $2 not removed ($SCOPE): $err"
  else miss "$2 not installed at $SCOPE scope"; fi
}
# sweep_projects <piece>: uninstall it from each project that has its own local install.
sweep_projects() {
  entry "$1"
  projects_with "$c_id" | while IFS= read -r d; do
    [ -d "$d" ] || { say "${Y}✘${R} $c_label not removed from $d: directory is gone"; continue; }
    (
      cd "$d" || exit 0
      SCOPE=local
      if [ "$1" = tokeneconomizer ]; then
        t=$(te_cmd); [ -z "$t" ] || "$t" --host claude toolprune restore </dev/null || miss "TokenEconomizer restore failed in $d"
      fi
      say "  $d"; uninstall_plugin "$c_id" "$c_label"
    )
  done
  projects_with "$c_id" project | while IFS= read -r d; do
    say "${Y}○${R} $c_label is in the shared settings of $d: run (cd \"$d\" && claude plugin uninstall $c_id --scope project)"
  done
}
# install_plain <piece>: a catalog entry without steps of its own; registers its marketplace first when it names one.
install_plain() {
  need_claude; entry "$1"
  [ "$c_src" = - ] || at_scope "$c_id" || claude plugin marketplace list 2>/dev/null | grep -qwF -- "${c_id#*@}" \
    || claude plugin marketplace add "$c_src" || return 1
  install_plugin "$c_id" "$c_label"
}
install_piece() { case $1 in helm|tokeneconomizer) "install_$1";; *) install_plain "$1";; esac; }

# te_prereqs: 1 (with a reason) when TokenEconomizer cannot run here; warns when claude is outside its tested range.
te_prereqs() {
  "$HELM_PYTHON" -c "import sys; sys.exit(sys.version_info < (3, $TE_PY_MIN))" >/dev/null 2>&1 \
    || { miss "TokenEconomizer skipped: needs Python 3.$TE_PY_MIN or newer ($HELM_PYTHON)"; return 1; }
  v=$(claude --version 2>/dev/null | sed -n 's/^\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\).*/\1/p' | head -1)
  [ -n "$v" ] || { miss 'TokenEconomizer skipped: claude version unreadable'; return 1; }
  case $v in 2.1.*) pv=${v#2.1.}; [ "$pv" -ge "$TE_CC_MIN" ] && [ "$pv" -le "$TE_CC_MAX" ] && return 0;; esac
  say "${Y}○${R} Claude Code $v is outside TokenEconomizer's supported 2.1.$TE_CC_MIN to 2.1.$TE_CC_MAX"
}
install_tokeneconomizer() {
  need_claude
  te_prereqs || return 0
  if at_scope "$TE"; then done_ "TokenEconomizer already installed ($SCOPE)"; return 0; fi
  { [ -d "$TE_DIR/.git" ] || git clone "$TE_SRC" "$TE_DIR"; } \
    && { claude plugin marketplace list 2>/dev/null | grep -qw "$TE_MKT" || claude plugin marketplace add "$TE_DIR"; } && install_plugin "$TE" TokenEconomizer || return 1
  t=$(te_cmd); facts=; g=
  [ "$SCOPE" = user ] && g=' --global'
  if [ -z "$t" ]; then miss 'TokenEconomizer facts not turned on: no te launcher found'
  elif "$t" --host claude config$g set microskills=on; then facts=1
  else miss "TokenEconomizer facts not turned on: run $t --host claude config$g set microskills=on"; fi
  say "  ${D}TokenEconomizer makes its own judge model calls (extra cost)${facts:+, including micro-skill facts every 3 sessions (te config set microskills=envfacts stops that)}, and prunes unused tools in this project's .claude/settings.local.json; make remove restores them.${R}"
}

# installed_anywhere <id>: 0 when any scope or project has the plugin. A failed listing counts as installed.
installed_anywhere() {
  has_claude || return 1
  if command -v jq >/dev/null 2>&1; then
    out=$(claude plugin list --json 2>/dev/null) || return 0
    r=$(printf '%s' "$out" | jq -r --arg id "$1" 'any(.[]; .id == $id)' 2>/dev/null) || return 0
    [ "$r" = true ]
  else
    out=$(claude plugin list 2>/dev/null) || return 0
    printf '%s' "$out" | grep -q "$1"
  fi
}
# drop_marketplace <name> <id> <label>: unregister a marketplace once its plugin is installed nowhere.
drop_marketplace() {
  if installed_anywhere "$2"; then miss "$3 marketplace kept: plugin still installed elsewhere"
  elif ! has_claude; then miss "$3 marketplace not removed: claude not found"
  elif claude plugin marketplace remove "$1" >/dev/null 2>&1; then done_ "$3 marketplace removed"
  else miss "$3 marketplace not registered"; fi
}
uninstall_helm() {
  uninstall_plugin "$ID" helm
  drop_marketplace helm "$ID" helm
}
# te_cmd: the first executable te launcher (nothing when there is none).
te_cmd() { for f in "$TE_HOME/bin/te" "$TE_DIR/plugin/scripts/te"; do [ -x "$f" ] && { say "$f"; return 0; }; done; return 0; }
uninstall_tokeneconomizer() {
  t=$(te_cmd)
  if [ -n "$t" ]; then "$t" --host claude toolprune restore || miss 'TokenEconomizer restore failed (see above)'
  else miss 'TokenEconomizer restore skipped: no te launcher found'; fi
  if ! command -v jq >/dev/null 2>&1; then
    miss 'other projects may still be pruned: run toolprune restore in each (jq not found)'
  elif [ -d "$TE_HOME" ]; then
    t=${t:-$TE_DIR/plugin/scripts/te}
    find "$TE_HOME" -name untool_applied.json 2>/dev/null | while read -r f; do
      jq -r '.by_path // {} | to_entries[] | select(.value | length > 0) | .key' "$f" 2>/dev/null
    done | sed 's|/\.claude/settings\.local\.json$||' | sort -u | while read -r d; do
      if [ "$d" = "$(pwd)" ]; then :
      elif [ -x "$t" ]; then say "  still pruned in $d: run (cd \"$d\" && \"$t\" --host claude toolprune restore)"
      else say "  still pruned in $d: (launcher not found: run toolprune restore from TokenEconomizer in $d)"; fi
    done
  fi
  uninstall_plugin "$TE" TokenEconomizer
  drop_marketplace "$TE_MKT" "$TE" TokenEconomizer
  say "  ~/.tokeneconomizer and $TE_DIR kept."
}
uninstall_adhd() { uninstall_plugin "$AD" i-have-adhd; drop_marketplace i-have-adhd "$AD" i-have-adhd; }

# uninstall_piece <piece>: a plain entry leaves its marketplace registered, since other plugins may come from it.
uninstall_piece() { case $1 in helm|tokeneconomizer|adhd) "uninstall_$1";; *) entry "$1"; uninstall_plugin "$c_id" "$c_label";; esac; }

# helm already installed: update it; otherwise install it.
helm_action() { if at_scope "$ID"; then cmd_update; else install_helm; fi; }

# ask_action: install/update (default) or remove. Sets ACTION.
ask_action() {
  ACTION=install
  interactive || return 0
  say ''; say "${B}What?${R}"
  say '  1) install / update   (default)'
  say '  2) remove'
  while :; do
    printf '> '; read -r a || a=
    case $a in ''|1) return;; 2) ACTION=remove; return;; *) say "${Y}not a choice:${R} $a";; esac
  done
}

cmd_setup() {
  printf '\n  %s⎈ %shelm setup%s\n' "$M" "$B" "$R"
  ask_scope; ask_action
  [ "$ACTION" = remove ] && { do_remove; return; }
  if [ -z "$PIECES" ] && interactive; then load_list; ask_pieces "$DEFAULT" $(catalog); drop_list; fi
  PIECES=${PIECES:-$DEFAULT}
  check_pieces $(catalog)
  for p in $PIECES; do
    step "$(piece_label $p) · $(scope_word $SCOPE)"
    case $p in helm) helm_action;; *) install_piece "$p";; esac || failed="$failed $p"
  done
  [ -n "$failed" ] && die "${Y}✘${R} failed:$failed (see above)"
  printf '\n%s✔ Done.%s In Claude Code: %s/reload-plugins%s, then %s/helm:brief%s.\n' "$G" "$R" "$B" "$R" "$B" "$R"
}

# do_remove: pick from what is installed at SCOPE and confirm (HELM_YES skips both), then uninstall PIECES.
do_remove() {
  ACTION=remove
  if [ -z "$PIECES$HELM_YES" ]; then
    need_claude
    load_list || die "${Y}○${R} claude plugin list failed: cannot tell what is installed."
    here=; for p in $(catalog) $LEGACY; do removable "$(piece_id "$p")" && here="$here $p"; done
    [ -n "$here" ] || { say "Nothing to remove from $(scope_word $SCOPE)."; return 0; }
    ask_pieces "${here# }" $here; drop_list
  fi
  PIECES=${PIECES:-$DEFAULT $LEGACY}
  check_pieces $(catalog) $LEGACY
  if [ -z "$HELM_YES" ]; then
    if [ "$SCOPE" = user ]; then
      say ''; for p in $PIECES; do
        projects_with "$(piece_id "$p")" | while IFS= read -r d; do say "  $(piece_label "$p") is also installed in $d"; done
      done
    fi
    printf '\nRemove%s from %s? [y/N] ' "$(for p in $PIECES; do printf ' %s' "$(piece_label $p)"; done)" "$(scope_word $SCOPE)"
    read -r a || a=
    case $a in y|Y|yes) ;; *) say 'Nothing removed.'; return 0;; esac
  fi
  [ "$SCOPE" != user ] || command -v jq >/dev/null 2>&1 || miss 'installs made inside single projects not checked: jq not found'
  for p in $PIECES; do
    [ "$SCOPE" != user ] || sweep_projects "$p"
    uninstall_piece "$p"
  done
  say "  ${D}.claude/ stays in place.${R}"
}

cmd_remove() {
  if ! interactive && [ -z "$HELM_YES" ]; then
    die "${Y}○${R} make remove asks what to remove; run it in a terminal."
  fi
  printf '\n  %s⎈ %shelm remove%s\n' "$M" "$B" "$R"
  ask_scope; do_remove
}

row_ok()   { printf '  %s✔%s %-36s %s%s%s\n' "$G" "$R" "$1" "$D" "$2" "$R"; }
row_miss() { printf '  %s○%s %-36s %s%s%s\n' "$Y" "$R" "$1" "$D" "$2" "$R"; }

cmd_status() {
  printf '\n  %shelm status%s\n\n' "$B" "$R"
  has_claude || row_miss claude 'not found: install Claude Code'
  load_list
  for p in $(catalog) $LEGACY; do
    p=$(piece_id "$p"); s=$(plugin_scopes "$p"); [ -n "$s" ] && row_ok "$p" "$s" || row_miss "$p" 'not installed · make setup'
  done
  say ''
}

cmd_update() { need_claude; claude plugin marketplace update "$MARKETPLACE" && claude plugin update "$ID" --scope "${SCOPE:-local}" && say "${G}✔${R} Updated. Run ${B}/reload-plugins${R} to load it."; }
cmd_enable() { need_claude; claude plugin enable "$ID" --scope "${SCOPE:-local}" && say "${G}✔${R} Enabled. Run ${B}/reload-plugins${R} in Claude Code."; }
cmd_disable() { need_claude; claude plugin disable "$ID" --scope "${SCOPE:-local}"; }
cmd_validate() { need_claude; claude plugin validate "$ROOT"; }
# tailed <n> <cmd…>: run it, show the last n lines (all of it on failure), keep its exit status.
tailed() {
  n=$1; shift; out=$("$@" 2>&1); rc=$?
  [ $rc -eq 0 ] && printf '%s\n' "$out" | tail -"$n" || printf '%s\n' "$out"
  return $rc
}
cmd_test() {
  tailed 1 sh "$ROOT/scripts/helm.test.sh" || return 1
  # helm.test.sh runs `make` targets against a fake claude; the module tests need the real one
  need_claude; tailed 3 claude plugin test "$ROOT"
}
cmd_check() { cmd_validate && cmd_test; }
# bench: A/B helm vs baseline on the fixture tasks. TASKS= RUNS= MODEL= EFFORT= DRY=1 REPORT=1 (report only).
cmd_bench() {
  [ -n "$REPORT" ] || { sh "$ROOT/bench/run.sh" || exit 1; }
  [ -n "$DRY" ] || sh "$ROOT/bench/report.sh"
}

cmd_help() {
  # Start on a clean screen, but only for a person at a terminal (not pipes or NO_COLOR).
  [ -t 1 ] && [ -z "$NO_COLOR" ] && [ -n "$TERM" ] && printf '\033[H\033[2J'
  version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ROOT/.claude-plugin/plugin.json" | head -1)
  printf '\n  %s⎈ %shelm%s %sv%s · Claude Code plugin%s\n\n' "$M" "$B" "$R" "$D" "$version" "$R"
  printf '    %smake setup%s    install / update or remove helm and the plugins in scripts/catalog.txt %s(asks where, then which)%s\n' "$C" "$R" "$D" "$R"
  printf '    %smake remove%s   uninstall any of them %s(asks where and which, then confirms)%s\n' "$C" "$R" "$D" "$R"
  printf '    %smake status%s   what is installed, and where\n' "$C" "$R"
  printf '    %smake check%s    validate the plugin and run the tests\n' "$C" "$R"
  printf '    %smake bench%s    A/B helm vs baseline on a fixed task suite %s(spends API credits; DRY=1 lists the runs)%s\n' "$C" "$R" "$D" "$R"
  printf '\n  %sThen in Claude Code: /reload-plugins, then /helm:brief%s\n\n' "$D" "$R"
}

verb=${1:-help}; [ $# -gt 0 ] && shift
case $SCOPE in global) SCOPE=user;; esac
use_project
case $verb in
  help|setup|remove|status|check|bench|update|enable|disable|test|validate) "cmd_$verb" ;;
  install|uninstall)
    PIECES=${1:-?}; [ "$verb" = install ] && LEGACY=
    check_pieces $(catalog) $LEGACY
    SCOPE=${SCOPE:-local}; "${verb}_piece" "$1" ;;
  *) die "unknown: $verb · usage: make help" ;;
esac
