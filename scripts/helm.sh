#!/bin/sh
# helm setup script: the make targets call this. Asks where and what when a person is there to answer.
#   sh scripts/helm.sh help|setup|remove|status|check|bench
#   non-interactive (used by the old make names): install|uninstall <piece>, update, enable, disable, test, validate
# Presets, all optional: SCOPE=local|user  PROJECT=<dir>  FROM=here|github  PIECES="helm lean mattpocock"  HELM_YES=1
# On a terminal setup opens the screen in scripts/tui.py, which calls back here for each change; HELM_PLAIN=1 asks in plain text instead.
# What setup and remove offer is in scripts/catalog.txt (HELM_CATALOG=<file> for another list).

ROOT=$(cd "$(dirname "$0")/.." && pwd)
PLUGIN=helm MARKETPLACE=helm GITHUB=ninjanazal/helm
ID=$PLUGIN@$MARKETPLACE
AD=i-have-adhd@i-have-adhd AD_MKT=ayghri/i-have-adhd
TE=tokeneconomizer@tokeneconomizer TE_MKT=tokeneconomizer
TE_DIR=${HELM_TE_DIR:-$HOME/.local/share/helm/TokenEconomizer}
TE_HOME=${TOKENECONOMIZER_HOME:-$HOME/.tokeneconomizer}
HELM_PYTHON=${HELM_PYTHON:-python3}
CATALOG=${HELM_CATALOG:-$ROOT/scripts/catalog.txt}
DEFAULT=helm # ticked at the start of setup, and what a run with nobody to ask installs
REMOVE="helm lean review mattpocock adhd tokeneconomizer" # what HELM_YES=1 remove takes when PIECES is empty
LEGACY="adhd tokeneconomizer ponytail pstack" # offered by older helm; remove still lists them. A plugin dropped from the catalog goes here, in entry and in tui.py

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
# entry <piece>: its catalog line, in c_label c_id c_src c_desc; 1 when there is none. (c_more: link, cost and group, for the screen)
entry() {
  [ "$1" = adhd ] && { c_label=i-have-adhd c_id=$AD c_src=$AD_MKT c_desc='installed by older helm'; return 0; }
  [ "$1" = tokeneconomizer ] && { c_label=TokenEconomizer c_id=$TE c_src=- c_desc='installed by older helm'; return 0; }
  while IFS='|' read -r c_name c_label c_id c_src c_desc c_more || [ -n "$c_name" ]; do
    [ "$c_name" = "$1" ] && return 0
  done < "$CATALOG"
  c_src=- c_desc='offered by older helm'
  case $1 in
    ponytail) c_label=Ponytail c_id=ponytail@ponytail;;
    pstack) c_label=pstack c_id=pstack@cursor-plugins;;
    *) return 1;;
  esac
}
# catalog: every piece name, in file order.
catalog() { while IFS='|' read -r c_name _ || [ -n "$c_name" ]; do case $c_name in ''|'#'*) ;; *) say "$c_name";; esac; done < "$CATALOG"; }
piece_id() { entry "$1" && say "$c_id"; }
piece_label() { entry "$1" && say "$c_label"; }
# check_pieces <allowed…>: stop on a name in PIECES that is not one of them.
check_pieces() { for p in $PIECES; do case " $* " in *" $p "*) ;; *) die "usage: make help  (unknown piece: $p)";; esac; done; }

# can_tick <n>: a real terminal, with room for a checkbox list of n pieces (0 rows: size unknown).
can_tick() {
  [ -t 0 ] && [ -t 1 ] && command -v stty >/dev/null 2>&1 || return 1
  case $TERM in ''|dumb) return 1;; esac
  size=$(stty size 2>/dev/null); size=${size%% *}
  [ "${size:-0}" -eq 0 ] || [ "$size" -gt $(($1 * 2 + 4)) ]
}
# tick_end: give the terminal back as it was: line input, cursor, line wrap.
tick_end() { stty "$tty_was" 2>/dev/null; printf '\033[?25h\033[?7h'; trap - INT TERM HUP; }
tick_stop() { tick_end; say ''; say 'Cancelled. Nothing changed.'; exit "$1"; }
# tick_draw <piece…>: the rows; long lines are clipped (wrap is off), so the height stays fixed.
tick_draw() {
  i=0
  for p in "$@"; do
    i=$((i+1)); at=' ' box='[ ]'
    [ $i -eq $cur ] && at="${C}›${R}"
    case " $PIECES " in *" $p "*) box="${G}[x]${R}";; esac
    eval "row=\$row_$i desc=\$desc_$i"
    printf '\r\033[K%s %s %s\n\r\033[K        %s%s%s\n' "$at" "$box" "$row" "$D" "$desc" "$R"
  done
}
# tick_pieces <ticked> <piece…>: a checkbox list; sets PIECES, which may end up empty.
tick_pieces() {
  PIECES=$1; shift
  i=0
  for p in "$@"; do
    i=$((i+1)); entry "$p"
    row=$(printf '%-20s %s%s%s' "$c_label" "$D" "$(piece_state "$p")" "$R")
    eval "row_$i=\$row desc_$i=\$c_desc"
  done
  tty_was=$(stty -g)
  trap 'tick_stop 130' INT; trap 'tick_stop 143' TERM; trap 'tick_stop 129' HUP
  # Ctrl-C and Ctrl-Z arrive as keys; reads give up after a second, so a signal or a closed terminal is noticed without a key
  stty -icanon -echo min 0 time 10 -isig
  say ''; say "${B}Which?${R} ${D}(up/down move, space ticks, Enter confirms, q cancels)${R}"
  [ "$ACTION" = remove ] || say "${D}Unticked plugins are left as they are; make remove uninstalls.${R}"
  cur=1 esc=0
  printf '\033[?25l\033[?7l'
  tick_draw "$@"
  while :; do
    key=$(dd bs=1 count=1 2>/dev/null | od -An -tu1 | tr -d ' \n')
    case $esc:$key in
      *:) esc=0; [ -t 0 ] || tick_stop 1; continue;;
      *:27) esc=1; continue;;
      1:91|1:79) esc=2; continue;;                              # ESC [ or ESC O: an arrow follows
      2:65|0:107) [ $cur -gt 1 ] && cur=$((cur-1)) || cur=$#;;  # up, k
      2:66|0:106) [ $cur -lt $# ] && cur=$((cur+1)) || cur=1;;  # down, j
      0:32)
        i=0 kept=
        for p in "$@"; do
          i=$((i+1)); was=
          case " $PIECES " in *" $p "*) was=1;; esac
          [ $i -eq $cur ] && { [ -n "$was" ] && was= || was=1; }
          [ -n "$was" ] && kept="$kept $p"
        done
        PIECES=${kept# };;
      0:10|0:13) break;;
      0:113|0:81) tick_stop 0;;
      *:3) tick_stop 130;;                                      # Ctrl-C
    esac
    esc=0
    printf '\033[%sA' $(($# * 2)); tick_draw "$@"
  done
  tick_end
}

# ask_pieces <default> <piece…>: sets PIECES. Checkboxes on a terminal (remove starts with none ticked);
# otherwise a numbered list, where empty takes the default.
ask_pieces() {
  default=$1; shift
  if can_tick $#; then
    [ "$ACTION" = remove ] && ticked= || ticked=$default
    tick_pieces "$ticked" "$@"
    return 0
  fi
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

# install_ours <piece>: a plugin of helm's own marketplace, from this clone or GitHub (FROM).
install_ours() {
  need_claude; entry "$1"
  if at_scope "$c_id"; then done_ "$c_label already installed ($SCOPE)"
  else claude plugin install "${c_id%@*}" --marketplace "$(source_)" --scope "$SCOPE" && done_ "$c_label installed ($SCOPE)"; fi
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
# ours: the pieces that come from helm's own marketplace.
ours() { for o in $(catalog); do ! is_ours "$o" || say "$o"; done; }
is_ours() { case $(piece_id "$1") in *"@$MARKETPLACE") return 0;; esac; return 1; }
install_piece() {
  if is_ours "$1"; then install_ours "$1"; else install_plain "$1"; fi || return 1
  [ "$1" != helm ] || add_statusline
}

# installed_anywhere <marketplace>: 0 when any scope or project has a plugin from it. A failed listing counts as installed.
installed_anywhere() {
  has_claude || return 1
  if command -v jq >/dev/null 2>&1; then
    out=$(claude plugin list --json 2>/dev/null) || return 0
    r=$(printf '%s' "$out" | jq -r --arg m "@$1" 'any(.[]; .id | endswith($m))' 2>/dev/null) || return 0
    [ "$r" = true ]
  else
    out=$(claude plugin list 2>/dev/null) || return 0
    printf '%s\n' "$out" | grep -qE "@$1([[:space:]]|\$)"
  fi
}
# drop_marketplace <name> <label>: unregister a marketplace once none of its plugins is installed anywhere.
drop_marketplace() {
  if installed_anywhere "$1"; then miss "$2 marketplace kept: a plugin from it is still installed"
  elif ! has_claude; then miss "$2 marketplace not removed: claude not found"
  elif claude plugin marketplace remove "$1" >/dev/null 2>&1; then done_ "$2 marketplace removed"
  else miss "$2 marketplace not registered"; fi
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
  drop_marketplace "$TE_MKT" TokenEconomizer
  say "  ~/.tokeneconomizer and $TE_DIR kept."
}
uninstall_adhd() { uninstall_plugin "$AD" i-have-adhd; drop_marketplace i-have-adhd i-have-adhd; }

SETTINGS=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json
# add_statusline: point the user settings at helm's status line, unless a status line is set. Never fails the install.
add_statusline() {
  f=$SETTINGS
  command -v jq >/dev/null 2>&1 || { miss 'status line not added: it needs jq'; return 0; }
  mkdir -p "${f%/*}" && { [ -e "$f" ] || printf '{}\n' > "$f"; } || { say "${Y}✘${R} status line not added: cannot write $f"; return 0; }
  if ! has_line=$(jq -r 'has("statusLine")' "$f" 2>/dev/null) || [ -z "$has_line" ]; then say "${Y}✘${R} status line not added: $f is not a JSON object"; return 0; fi
  if [ "$has_line" = true ]; then
    jq -e --arg own "$ROOT/scripts/statusline.sh" '.statusLine.command // "" | contains($own)' "$f" >/dev/null 2>&1 || miss "status line not added: $f already has one"
    return 0
  fi
  # write through the file, not over it: it may be a symlink
  if new=$(jq --arg own "$ROOT/scripts/statusline.sh" '.statusLine = {type: "command", command: ("sh " + ($own | @sh)), refreshInterval: 1}' "$f") \
    && cp -p "$f" "$f.helm-bak" && printf '%s\n' "$new" > "$f"; then done_ "status line added (backup: $f.helm-bak)"
  else say "${Y}✘${R} status line not added: cannot write $f"; fi
}
# drop_statusline: take helm's status line out of the user settings once helm is installed nowhere. Any other line stays.
drop_statusline() {
  f=$SETTINGS
  [ -f "$f" ] && grep -q 'scripts/statusline\.sh' "$f" || return 0
  command -v jq >/dev/null 2>&1 || { miss "status line kept: jq not found; delete statusLine from $f"; return 0; }
  jq -e --arg own "$ROOT/scripts/statusline.sh" '.statusLine.command // "" | contains($own) or test("helm[^/]*/scripts/statusline\\.sh")' "$f" >/dev/null 2>&1 || return 0
  left=$(claude plugin list --json 2>/dev/null | jq -r --arg id "$ID" 'any(.[]; .id == $id)' 2>/dev/null)
  # no answer counts as installed
  [ "$left" = false ] || { miss 'status line kept: helm is still installed somewhere, or the plugin list failed'; return 0; }
  # write through the file, not over it: it may be a symlink
  if new=$(jq 'del(.statusLine)' "$f") && cp -p "$f" "$f.helm-bak" && printf '%s\n' "$new" > "$f"; then done_ "status line removed (backup: $f.helm-bak)"
  else say "${Y}✘${R} status line not removed: delete statusLine from $f"; fi
}

# uninstall_piece <piece>: a plain entry leaves its marketplace registered, since other plugins may come from it.
uninstall_piece() {
  case $1 in tokeneconomizer|adhd) "uninstall_$1"; return;; esac
  entry "$1"; uninstall_plugin "$c_id" "$c_label"
  ! is_ours "$1" || drop_marketplace "$MARKETPLACE" "$MARKETPLACE"
  [ "$1" != helm ] || drop_statusline
}

# helm already installed: update it; otherwise install it.
helm_action() { if at_scope "$ID"; then cmd_update; else install_piece helm; fi; }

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

# can_screen: a terminal big enough for scripts/tui.py, and a Python that can draw.
can_screen() {
  [ -z "$HELM_PLAIN$PIECES" ] && [ -t 0 ] && [ -t 1 ] || return 1
  case $TERM in ''|dumb) return 1;; esac
  size=$(stty size 2>/dev/null); lines=${size%% *} cols=${size##* }
  [ "${lines:-0}" -ge 20 ] && [ "${cols:-0}" -ge 64 ] || return 1
  "$HELM_PYTHON" -c 'import curses, sys; sys.exit(sys.version_info < (3, 8))' >/dev/null 2>&1
}

cmd_setup() {
  if can_screen; then
    need_claude
    SCOPE=$SCOPE "$HELM_PYTHON" -B "$ROOT/scripts/tui.py"; rc=$?
    [ $rc -eq 3 ] || exit $rc # 3: it could not draw, so ask in plain text
  fi
  printf '\n  %s⎈ %shelm setup%s\n' "$M" "$B" "$R"
  ask_scope; ask_action
  [ "$ACTION" = remove ] && { do_remove; return; }
  if [ -z "$PIECES" ] && interactive; then
    load_list; ask_pieces "$DEFAULT" $(catalog); drop_list
    [ -n "$PIECES" ] || { say 'Nothing ticked. Nothing installed.'; return 0; }
  fi
  PIECES=${PIECES:-$DEFAULT}
  check_pieces $(catalog)
  for p in $PIECES; do
    step "$(piece_label $p) · $(scope_word $SCOPE)"
    case $p in helm) helm_action;; *) install_piece "$p";; esac || failed="$failed $p"
  done
  [ -n "$failed" ] && die "${Y}✘${R} failed:$failed (see above)"
  next=; case " $PIECES " in *' helm '*) next=", then $B/helm:brief$R";; esac
  printf '\n%s✔ Done.%s In Claude Code: %s/reload-plugins%s%s.\n' "$G" "$R" "$B" "$R" "$next"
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
    [ -n "$PIECES" ] || { say 'Nothing ticked. Nothing removed.'; return 0; }
  fi
  PIECES=${PIECES:-$REMOVE}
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

# update [piece]: that piece, or every plugin of helm's marketplace installed at SCOPE (helm itself when none is found).
cmd_update() {
  need_claude; SCOPE=${SCOPE:-local} ids=
  for u in ${1:-$(ours)}; do
    is_ours "$u" || die "usage: make help  (cannot update: $u)"
    i=$(piece_id "$u"); if [ -n "$1" ] || at_scope "$i"; then ids="$ids $i"; fi
  done
  claude plugin marketplace update "$MARKETPLACE" || return 1
  rc=0; for i in ${ids:-$ID}; do claude plugin update "$i" --scope "$SCOPE" || rc=1; done
  [ $rc -eq 0 ] && say "${G}✔${R} Updated. Run ${B}/reload-plugins${R} to load it."
}
cmd_enable() { need_claude; claude plugin enable "$ID" --scope "${SCOPE:-local}" && say "${G}✔${R} Enabled. Run ${B}/reload-plugins${R} in Claude Code."; }
cmd_disable() { need_claude; claude plugin disable "$ID" --scope "${SCOPE:-local}"; }
cmd_validate() { need_claude; for d in "$ROOT" "$ROOT"/plugins/*/; do claude plugin validate "$d" || return 1; done; }
# tailed <n> <cmd…>: run it, show the last n lines (all of it on failure), keep its exit status.
tailed() {
  n=$1; shift; out=$("$@" 2>&1); rc=$?
  [ $rc -eq 0 ] && printf '%s\n' "$out" | tail -"$n" || printf '%s\n' "$out"
  return $rc
}
cmd_test() {
  tailed 1 sh "$ROOT/scripts/helm.test.sh" || return 1
  if "$HELM_PYTHON" -c 'import curses, pty' >/dev/null 2>&1; then tailed 3 "$HELM_PYTHON" -B "$ROOT/scripts/tui_test.py" || return 1
  else miss 'setup screen tests skipped: no Python with curses'; fi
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
  printf '    %smake setup%s    install, update or remove helm and the plugins in scripts/catalog.txt %s(same as ./helm)%s\n' "$C" "$R" "$D" "$R"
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
  help|setup|remove|status|check|bench|update|enable|disable|test|validate) "cmd_$verb" "$@" ;;
  install|uninstall)
    PIECES=${1:-?}; [ "$verb" = install ] && LEGACY=
    check_pieces $(catalog) $LEGACY
    SCOPE=${SCOPE:-local}; "${verb}_piece" "$1" ;;
  *) die "unknown: $verb · usage: make help" ;;
esac
