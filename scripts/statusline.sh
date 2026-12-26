#!/bin/sh
# Claude Code status line, drawn like helm's old band: model and effort, gauges for context, 5h and week limits,
# tokens in the context, and the pet at the right edge. Also the project's two switches (hooks/auto.ts sets them):
# whether sub agents may run, and the context size at which helm hands off (⟳). With refreshInterval 1 it moves, one frame a second.
# Claude Code pipes the session JSON in after each message and sets COLUMNS; a cell without data is left out.
# Always exits 0, since Claude Code shows nothing otherwise.
command -v jq >/dev/null 2>&1 || { echo 'status line: needs jq'; exit 0; }
case $COLUMNS in ''|*[!0-9]*) w=0;; *) w=$COLUMNS;; esac # 0: width unknown

input=$(cat)
# Nothing says a turn is running, so guess: the transcript was written in the last 20 seconds.
now=$(date +%s) busy=false
f=$(printf '%s' "$input" | sed -n 's/.*"transcript_path" *: *"\([^"]*\)".*/\1/p' | head -1)
if [ -n "$f" ] && t=$(stat -c %Y "$f" 2>/dev/null || stat -f %m "$f" 2>/dev/null); then [ $((now - t)) -ge 20 ] || busy=true; fi
# The project's switches are one-line files at the git top level, else in the session's directory.
dir=$(printf '%s' "$input" | sed -n 's/.*"current_dir" *: *"\([^"]*\)".*/\1/p' | head -1)
root=$dir d=$dir
while [ -n "$d" ]; do [ -e "$d/.git" ] && { root=$d; break; }; case $d in */*) d=${d%/*};; *) d=;; esac; done
target='' agents=''
[ -z "$root" ] || { [ -r "$root/.claude/helm/auto" ] && read -r target < "$root/.claude/helm/auto"; [ -r "$root/.claude/helm/subagents" ] && read -r agents < "$root/.claude/helm/subagents"; }
frame=${HELM_FRAME:-$now} # HELM_FRAME: a fixed frame, for tests

line=$(printf '%s' "$input" | jq -r --argjson w "$w" --argjson f "$frame" --argjson busy "$busy" --arg target "$target" --arg agents "$agents" '
  # a segment is {t: text, c: SGR code}; a cell is a list of them
  def seg($c): {t: ., c: $c};
  def size: map(.t | length) | add // 0;
  def level: if . >= 90 then "31" elif . >= 70 then "33" else "32" end;
  def short: if . >= 10000000 then "\(. / 1000000 | round)M" elif . >= 1000000 then "\(. / 100000 | round / 10)M"
    elif . >= 10000 then "\(. / 1000 | round)k" elif . >= 1000 then "\(. / 100 | round / 10)k" else "\(.)" end;
  # seconds left, in its two largest units
  def left: (. / 60 | floor) as $m
    | if $m >= 1440 then "\($m / 1440 | floor)d \($m % 1440 / 60 | floor)h"
      elif $m >= 60 then "\($m / 60 | floor)h \($m % 60)m" else "\($m)m" end;
  def blocks($ch): . as $n | [range($n) | $ch] | join("");
  # gauge: label, a bar of $n blocks (a light sweeps it when $sweep), an optional figure, the %
  # $lv, the % that picks the color, can differ from the % drawn
  def gauge($label; $n; $fig; $sweep; $lv): round as $v | ([[$v / 100 * $n | round, 0] | max, $n] | min) as $on
    | [("\($label) " | seg("2")), (range($n) as $i | (if $i < $on then "▰" else "▱" end) | seg(if $sweep and $i == $f % $n then "38;5;173;1" elif $i < $on then ($lv | level) else "90" end)),
       (" " + $fig | seg("90")), ("\($v)%" | seg(($lv | level) + (if $lv >= 70 then ";1" else "" end)))];
  def limit($label): select(.used_percentage != null)
    | (.used_percentage | gauge($label; 5; ""; false; round)) + (if (.resets_at // 0) > now then [" ↻\(.resets_at - now | left)" | seg("2")] else [] end);
  def pick: .[($f / 8 | floor) % length]; # a new line every 8 frames
  def pad: . + (8 - length | blocks(" "));
  # the pet: {face, say}. Full and tired come first, then working or asleep.
  def pet: if . >= 90 then {face: ("ʕ×ᴥ×ʔ" | pad | seg("31;1")), say: (["so full…", "/helm:fresh-start?", "send help"] | pick)}
    elif . >= 70 then {face: ((if $f % 2 == 1 then "ʕ°ᴥ°ʔ!" else "ʕ°ᴥ°ʔ" end) | pad | seg("33;1")), say: (["getting cozy in here", "belly: filling up", "wrap up soon?"] | pick)}
    elif $busy then {face: ((["ʕ•ᴥ•ʔ", "ʕ•ᴥ•ʔﾉ", "ʕ^ᴥ^ʔ", "ʕ•ᴥ•ʔ♪"][$f % 4]) | pad | seg("38;5;173;1")), say: (["on it!", "nom nom tokens", "sniffing the code", "beep boop", "digging…"] | pick)}
    else {face: ("ʕ-ᴥ-ʔ" + ["z", "zZ", "zZz"][$f % 3] | pad | seg("94")), say: (["", "", "dreaming of green tests", ""] | pick)} end;
  def arrow: seg(if $busy and $f % 2 == 0 then "38;5;173;1" else "94" end);

  # the handoff target in tokens; null when unset, off or garbage
  ([$target | capture("^(?<n>[0-9]{1,9})(?<k>[kK]?)$") | (.n | tonumber) * (if .k == "" then 1 else 1000 end) | select(. > 0)] | first) as $goal
  | (.context_window // {}) as $c
  | [ {g: 0, l: ([(.model.display_name // empty | seg("38;5;173;1")), (.effort.level // empty | seg("94"))] | select(length > 0)
        | [(if $busy then ["✦", "✧", "✶", "✧"][$f % 4] else "✦" end) + " " | seg("38;5;173")] + (if length == 2 then [.[0], (" · " | seg("94")), .[1]] else . end))},
      {g: 0, agents: true, l: [if $agents == "off" then "agents off" | seg("33") else "agents on" | seg("2") end]},
      {g: 1, l: ($c | select(.used_percentage != null)
        | (if .total_input_tokens and .context_window_size then "\(.total_input_tokens | short)/\(.context_window_size | short) " else "" end) as $fig
        | (.total_input_tokens // 0) as $used
        | (.used_percentage | round) as $lv
        # used_percentage counts towards auto-compact, which can come long before the window is full. Draw the share
        # of the window, to match the figure beside it; the color and the pet still follow auto-compact.
        | (if $fig != "" and .context_window_size > 0 then $used / .context_window_size * 100 else $lv end | gauge("ctx"; 8; $fig; $busy; $lv))
          + (if $goal then [" ⟳\($goal | short)" | seg(if $used >= $goal then "31;1" elif $used >= $goal * 0.8 then "33" else "2" end)] else [] end))},
      {g: 1, l: (.rate_limits.five_hour // {} | limit("5h"))},
      {g: 1, l: (.rate_limits.seven_day // {} | limit("wk"))},
      {g: 2, l: ($c | select(.total_input_tokens != null and .total_output_tokens != null)
        | [("↓ " | arrow), (.total_input_tokens | short | seg("90")), (" in  " | seg("2")),
           ("↑ " | arrow), (.total_output_tokens | short | seg("90")), (" out" | seg("2"))])}
    ] | select(length > 0)
  # cells of one group sit two columns apart, groups five
  | def row: . as $x | [range(length) as $i | (if $i == 0 then empty elif $x[$i].g == $x[$i - 1].g then "  " | seg("") else "     " | seg("") end), $x[$i].l[]];
    ($c.used_percentage // 0 | round | pet) as $p | $p.face as $pet
  # 4 columns stay free, or Claude Code cuts the line; when narrow, cells go from the right,
  # and the agents cell before the 5h limit and the context
  | ($w - 4 - ($pet.t | length)) as $room
  | (if $w > 0 then until(length <= 1 or (row | size) + 2 <= $room; if length <= 4 and any(.[]; .agents) then map(select(.agents | not)) else .[:-1] end) else . end | row) as $r
  | (if $w > 0 then [$room - ($r | size), 2] | max else 5 end) as $gap
  # what the pet says needs room beside it; while working it paces up to 5 columns
  | (if $w > 0 and $p.say != "" and $gap >= ($p.say | length) + 4 then $p.say + " " else "" end) as $say
  | ($gap - ($say | length)) as $free
  | (if $w > 0 and $busy then [($f % 10 | if . > 5 then 10 - . else . end), $free - 2] | min else 0 end) as $step
  | $r + [($free - $step | blocks(" ") | seg("")), ($say | seg("2;3")), $pet, ($step | blocks(" ") | seg(""))]
  | map(select(.t != "") | if .c == "" then .t else "\u001b[\(.c)m\(.t)\u001b[0m" end) | join("")' 2>/dev/null) || line=
printf '%s\n' "${line:-status line: no data}"
exit 0
