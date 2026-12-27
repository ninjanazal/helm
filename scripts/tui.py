#!/usr/bin/env python3
"""The setup screen: a menu, then one question at a time. Standard library only.

It draws and collects choices; every install, update and removal is a call to scripts/helm.sh.
Started by `./helm` or `make setup`. Exit status: 0 fine, 1 something failed, 3 no usable screen (helm.sh then asks in plain text).
"""
import glob
import json
import locale
import os
import re
import signal
import subprocess
import sys
import textwrap
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HELM_SH = os.path.join(ROOT, "scripts", "helm.sh")
CATALOG = os.environ.get("HELM_CATALOG") or os.path.join(ROOT, "scripts", "catalog.txt")
MIN_ROWS, MIN_COLS = 20, 64
ESCAPES = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|[\x00-\x08\x0b-\x1f\x7f]")
DOING = {"install": "installing", "update": "updating", "remove": "removing"}
DONE = {"install": "installed", "update": "updated", "remove": "removed"}


class Entry:
    """One catalog line: name|label|plugin id|source|description, then optional |link|cost|group."""

    def __init__(self, line):
        f = [x.strip() for x in line.split("|")] + [""] * 8
        self.name, self.label, self.id, self.source, self.desc, self.link, self.cost, self.group = f[:8]


# offered by older helm; listed only for removal (keep in step with LEGACY in helm.sh)
LEGACY = [Entry("adhd|i-have-adhd|i-have-adhd@i-have-adhd|-|installed by older helm"),
          Entry("tokeneconomizer|TokenEconomizer|tokeneconomizer@tokeneconomizer|-|installed by older helm"),
          Entry("ponytail|Ponytail|ponytail@ponytail|-|offered by older helm"),
          Entry("pstack|pstack|pstack@cursor-plugins|-|offered by older helm")]


def read_catalog(path):
    with open(path, encoding="utf-8") as f:
        return [Entry(line) for line in f if line.strip() and not line.startswith("#")]


def short(path):
    home = os.path.expanduser("~")
    return "~" + path[len(home):] if path == home or path.startswith(home + os.sep) else path


def complete(text):
    """Tab in the path field: extend to the longest folder prefix that matches."""
    hits = [p for p in glob.glob(glob.escape(os.path.expanduser(text)) + "*") if os.path.isdir(p)]
    if not hits:
        return text
    return hits[0] + os.sep if len(hits) == 1 else os.path.commonprefix(hits)


class Model:
    """What is installed, where we are working, and what is ticked. No screen, no processes."""

    def __init__(self, entries, project, scope="local"):
        self.entries = entries
        self.project = os.path.realpath(project)
        self.scope = scope
        self.mode = "install"
        self.records = []
        self.ticks = set()
        self.cursor = 0

    def here(self, record):
        return os.path.realpath(record.get("projectPath") or "/nowhere") == self.project

    def installed(self, entry, scope=None):
        """The record of the entry at the scope (default: the chosen one), or None."""
        scope = scope or self.scope
        for r in self.records:
            if r.get("id") == entry.id and r.get("scope") == scope and (scope == "user" or self.here(r)):
                return r
        return None

    def begin(self, mode):
        """Start a fresh choice. Install starts with helm ticked, unless this project already has it some way."""
        self.mode, self.cursor, self.ticks = mode, 0, set()
        helm = self.find("helm")
        if mode == "update":
            self.ticks = {e.name for e in self.choices()}
        elif mode == "install" and helm and not any(self.installed(helm, s) for s in ("user", "project", "local")):
            self.ticks.add("helm")

    def find(self, name):
        return next((e for e in self.entries + LEGACY if e.name == name), None)

    def choices(self):
        """What the list offers: everything to install, or only what is there to remove or update."""
        if self.mode == "install":
            return self.entries
        there = [e for e in self.entries + LEGACY if self.installed(e)]
        return there if self.mode == "remove" else [e for e in there if e.id.endswith("@helm")]

    def can_tick(self, entry):
        return self.mode != "install" or not self.installed(entry)

    def toggle(self):
        entry = self.choices()[self.cursor]
        if self.can_tick(entry):
            self.ticks ^= {entry.name}

    def plan(self):
        return [(self.mode, e) for e in self.choices() if e.name in self.ticks and self.can_tick(e)]

    def overlap(self):
        """Labels that would end up installed together though they do the same job, or []."""
        if self.mode != "install":
            return []
        groups = {}
        for e in self.entries:
            if e.group and (e.name in self.ticks or self.installed(e)):
                groups.setdefault(e.group, []).append(e)
        for group in groups.values():
            if len(group) > 1 and any(e.name in self.ticks for e in group):
                return [e.label for e in group]
        return []

    def places(self, entry):
        """Every place it is installed, in words."""
        out = []
        for scope, words in (("local", "this project"), ("user", "every project"), ("project", "this project's shared settings")):
            if self.installed(entry, scope):
                out.append(words)
        others = len({r.get("projectPath") for r in self.records
                      if r.get("id") == entry.id and r.get("scope") != "user" and not self.here(r)})
        if others:
            out.append("%d other project%s" % (others, "" if others == 1 else "s"))
        return out


class Worker:
    """Runs helm.sh and claude off the screen's thread; the screen only reads the fields."""

    def __init__(self):
        self.busy = ""         # what is running, for the summary line
        self.log = []
        self.status = {}       # entry name -> (state, text); state: wait, run, ok, bad
        self.records = None    # a fresh listing for the screen to pick up
        self.error = ""        # why the listing failed
        self.version = ""
        self.stop = False
        self.leave = False     # a signal asked us to end
        self.proc = None
        self.failed = False    # the last apply or check
        self.history = []      # "label installed" lines for after the screen closes
        self.thread = None

    def start(self, what, job, *args):
        self.busy, self.stop = what, False

        def run():
            try:
                job(*args)
            except Exception as e:  # a crash here must not leave the screen spinning
                self.failed = True
                self.log.append("internal error: %s" % e)
            finally:
                self.busy = ""

        self.thread = threading.Thread(target=run, daemon=True)
        self.thread.start()

    def run(self, args, cwd, **env):
        """Run helm.sh, streaming its output to the log. Returns the exit status and the last line."""
        full = dict(os.environ, NO_COLOR="1", GIT_TERMINAL_PROMPT="0", PWD=cwd, **env)
        for k in ("PIECES", "HELM_YES", "HELM_INTERACTIVE", "PROJECT"):
            full.pop(k, None)
        last = ""
        self.proc = subprocess.Popen(["sh", HELM_SH] + args, cwd=cwd, env=full, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, start_new_session=True, encoding="utf-8", errors="replace")
        for line in self.proc.stdout:
            line = ESCAPES.sub("", line.rstrip()).rstrip()
            self.log.append(line)
            last = line.strip() or last
        rc = self.proc.wait()
        self.proc = None
        return rc, last

    def kill(self):
        p = self.proc
        if p and p.poll() is None:
            try:
                os.killpg(p.pid, signal.SIGTERM)
            except OSError:
                pass

    def list(self, cwd):
        """The installed plugins, or None (with self.error set)."""
        try:
            r = subprocess.run(["claude", "plugin", "list", "--json"], cwd=cwd, stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
            if r.returncode == 0:
                records = json.loads(r.stdout or b"null")
                if isinstance(records, list):
                    self.error = ""
                    return records
            why = r.stderr.decode(errors="replace").strip().splitlines()
            self.error = "claude plugin list failed" + (": " + ESCAPES.sub("", why[-1]) if why else "")
        except (OSError, ValueError, subprocess.TimeoutExpired) as e:
            self.error = "claude plugin list failed: %s" % e
        return None

    def refresh(self, cwd):
        self.records = self.list(cwd)
        if not self.version:
            try:
                out = subprocess.run(["claude", "--version"], stdin=subprocess.DEVNULL, capture_output=True, timeout=20).stdout
                self.version = out.decode(errors="replace").split(" ")[0].strip()
            except (OSError, subprocess.TimeoutExpired):
                pass

    def apply(self, model, plan):
        """Run the plan in order. A step counts as done when the listing agrees, not when a script says so."""
        self.failed, self.status = False, {e.name: ("wait", "waiting") for _, e in plan}
        cwd, records = model.project, None
        probe = Model(model.entries, cwd, model.scope)
        for action, e in plan:
            if self.stop:
                self.status[e.name] = ("bad", "not run")
                self.failed = True
                continue
            self.status[e.name] = ("run", DOING[action])
            self.log += ["", "── %s %s" % (action, e.label)]
            args = {"install": ["install", e.name], "remove": ["uninstall", e.name], "update": ["update", e.name]}[action]
            rc, last = self.run(args, cwd, SCOPE=model.scope)
            if action == "update":
                good = rc == 0
            else:
                records = self.list(cwd)
                probe.records = records or []
                good = records is not None and bool(probe.installed(e)) == (action == "install")
                last = self.error or last
                if not good and last.startswith("✔"):
                    last = "The command reported success, but Claude Code's plugin list does not agree."
            if good:
                self.status[e.name] = ("ok", DONE[action])
                self.history.append("%s %s" % (e.label, DONE[action]))
            else:
                self.failed = True
                self.status[e.name] = ("bad", last or "failed (exit %s)" % rc)
        self.records = self.list(cwd)

    def check(self):
        self.failed = False
        self.log += ["", "── check"]
        rc, _ = self.run(["check"], ROOT)
        self.failed = rc != 0
        self.log.append("── check passed" if rc == 0 else "── check failed (exit %s)" % rc)


LOGO = """\
██╗  ██╗███████╗██╗     ███╗   ███╗
██║  ██║██╔════╝██║     ████╗ ████║
███████║█████╗  ██║     ██╔████╔██║
██╔══██║██╔══╝  ██║     ██║╚██╔╝██║
██║  ██║███████╗███████╗██║ ╚═╝ ██║
╚═╝  ╚═╝╚══════╝╚══════╝╚═╝     ╚═╝""".splitlines()

LOGO_ASCII = r"""
 _   _      _
| | | | ___| |_ __ ___
| |_| |/ _ \ | '_ ` _ \
|  _  |  __/ | | | | | |
|_| |_|\___|_|_| |_| |_|""".splitlines()

MENU = [
    ("install", "Install", "add plugins"),
    ("update", "Update", "get the latest helm plugins"),
    ("remove", "Remove", "uninstall plugins"),
    ("status", "Status", "see what is installed, and where"),
    ("check", "Check", "validate helm and run its tests"),
    ("quit", "Quit", ""),
]


class Screen:
    """One question per page: home, then where, then which, then the result."""

    def __init__(self, win, model, worker, ask_where=True):
        import curses

        self.c, self.win, self.m, self.w = curses, win, model, worker
        self.ask_where = ask_where

        self.page = "home"      # home, where, path, pick, confirm, run, status, log
        self.back_to = "home"   # where the log returns to
        self.drawn = ""         # the page on screen now
        self.row = {"home": 0, "where": 0}
        self.scroll = 0
        self.path = ""
        self.note = ""
        self.loaded = False

        self.set_glyphs()
        self.set_colours()
        win.keypad(True)
        win.timeout(100)

    def set_glyphs(self):
        utf = "utf" in (locale.getpreferredencoding(False) or "").lower()
        if utf:
            self.g = dict(at="›", ok="✔", bad="✘", warn="⚠", spin="⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏", keys="↑↓", dots="…")
        else:
            self.g = dict(at=">", ok="+", bad="x", warn="!", spin="|/-\\", keys="up/down", dots="...")
        self.logo = LOGO if utf else LOGO_ASCII

    def set_colours(self):
        c = self.c
        self.dim, self.bold = c.A_DIM, c.A_BOLD
        self.attr = dict.fromkeys(("accent", "good", "warn", "bad", "logo"), 0)
        try:
            c.curs_set(0)
        except c.error:
            pass
        if not c.has_colors() or os.environ.get("NO_COLOR"):
            return
        c.start_color()
        c.use_default_colors()
        colours = dict(accent=c.COLOR_CYAN, good=c.COLOR_GREEN, warn=c.COLOR_YELLOW, bad=c.COLOR_RED, logo=c.COLOR_MAGENTA)
        for i, (name, colour) in enumerate(colours.items(), 1):
            c.init_pair(i, colour, -1)
            self.attr[name] = c.color_pair(i)

    # ---- drawing: helpers

    def put(self, y, x, text, attr=0, width=None):
        """Write text clipped to the screen (or to width cells); returns the next column."""
        rows, cols = self.win.getmaxyx()
        room = min(cols - x - 1, width if width is not None else cols)
        if not 0 <= y < rows or room <= 0:
            return x
        if len(text) > room:
            dots = self.g["dots"]
            text = text[:max(0, room - len(dots))] + dots if room > len(dots) else text[:room]
        try:
            self.win.addstr(y, x, text, attr)
        except (self.c.error, UnicodeEncodeError):
            pass
        return x + len(text)

    def spin(self):
        return self.g["spin"][int(time.time() * 10) % len(self.g["spin"])]

    def title(self, text, hint=""):
        self.put(1, 3, text, self.bold | self.attr["logo"])
        self.put(2, 3, hint, self.dim)

    def footer(self, *pairs):
        y, x = self.win.getmaxyx()[0] - 2, 3
        for key, what in pairs:
            x = self.put(y, x, key, self.attr["accent"]) + 1
            x = self.put(y, x, what, self.dim) + 3

    def message(self):
        """The line above the footer: a note, or trouble reading the plugin list."""
        y = self.win.getmaxyx()[0] - 4
        if self.note:
            self.put(y, 3, self.note, self.attr["warn"])
        elif self.w.error:
            self.put(y, 3, "%s %s (r tries again)" % (self.g["bad"], self.w.error), self.attr["bad"])
        elif not self.loaded and self.w.busy:
            self.put(y, 3, "%s %s%s" % (self.spin(), self.w.busy, self.g["dots"]), self.attr["accent"])

    def option(self, y, number, chosen, label, text, wide):
        self.put(y, 3, self.g["at"] if chosen else " ", self.attr["accent"] | self.bold)
        self.put(y, 5, "%d" % number, self.dim)
        x = self.put(y, 8, label.ljust(wide), (self.attr["accent"] | self.bold) if chosen else 0)
        self.put(y, x + 2, text, self.dim)

    def place(self):
        """What is happening where, as in "Remove from every project"."""
        where = "every project" if self.m.scope == "user" else short(self.m.project)
        return "%s %s %s" % (self.m.mode.capitalize(), "from" if self.m.mode == "remove" else "in", where)

    # ---- drawing: pages

    def draw(self):
        self.win.erase()
        rows, cols = self.win.getmaxyx()
        if rows < MIN_ROWS or cols < MIN_COLS:
            self.put(0, 0, "Make the window bigger (%dx%d needed), or q to quit." % (MIN_COLS, MIN_ROWS))
        else:
            page = "pick" if self.page == "confirm" else "where" if self.page == "path" else self.page
            if page != self.drawn:  # a new page: repaint every cell, so nothing stray is left behind
                self.win.clear()
                self.drawn = page
            getattr(self, "draw_" + page)()
        self.win.refresh()

    def draw_home(self):
        for i, line in enumerate(self.logo):
            self.put(1 + i, 3, line, self.attr["logo"] | self.bold)
        self.put(8, 3, "plugin setup for Claude Code" + (" " + self.w.version if self.w.version else ""), self.dim)

        for i, (_, label, text) in enumerate(MENU):
            self.option(10 + i, i + 1, i == self.row["home"], label, text, 8)

        self.message()
        self.footer((self.g["keys"], "move"), ("enter", "choose"), ("q", "quit"))

    def draw_where(self):
        self.title(self.m.mode.capitalize(), "Where?")
        options = [("This project", short(self.m.project)), ("Every project", "all projects on this computer"), ("Another folder", "type its path")]
        for i, (label, text) in enumerate(options):
            self.option(4 + i, i + 1, i == self.row["where"], label, text, 14)

        if self.page == "path":
            x = self.put(8, 8, "Path: ")
            room = self.win.getmaxyx()[1] - x - 3
            x = self.put(8, x, self.path[-room:], self.attr["accent"])
            self.put(8, x, " ", self.c.A_REVERSE)

        self.message()
        if self.page == "path":
            self.footer(("enter", "use it"), ("tab", "complete"), ("esc", "back"))
        else:
            self.footer((self.g["keys"], "move"), ("enter", "choose"), ("esc", "back"))

    def draw_pick(self):
        m = self.m
        rows, cols = self.win.getmaxyx()
        self.title(self.place(), "Which plugins?")
        choices = m.choices() if self.loaded else []

        room = rows - 14
        top = max(0, m.cursor - room + 1)
        for i, e in enumerate(choices[top:top + room]):
            y, chosen = 4 + i, top + i == m.cursor
            self.put(y, 3, self.g["at"] if chosen else " ", self.attr["accent"] | self.bold)
            if m.can_tick(e):
                ticked = e.name in m.ticks
                self.put(y, 5, "[x]" if ticked else "[ ]", self.attr["good"] if ticked else self.dim)
                self.put(y, 9, e.label, self.bold if chosen else 0)
            else:
                self.put(y, 6, self.g["ok"], self.dim)
                x = self.put(y, 9, e.label, self.dim)
                self.put(y, x + 2, "already installed", self.dim)

        if choices:
            self.draw_details(choices[m.cursor], 5 + min(room, len(choices)), cols)
        elif self.loaded:
            self.put(4, 3, "Nothing is installed there.")

        if self.page == "confirm":
            names = ", ".join(e.label for _, e in m.plan())
            self.put(rows - 4, 3, "Remove %s?" % names, self.attr["warn"] | self.bold)
            self.footer(("y", "yes, remove"), ("n", "no"))
            return

        both = m.overlap()
        if both and not self.note:
            self.put(rows - 4, 3, "%s %s do the same job: pick one" % (self.g["warn"], " and ".join(both)), self.attr["warn"])
        else:
            self.message()
        if choices:
            self.footer((self.g["keys"], "move"), ("space", "tick"), ("enter", m.mode), ("esc", "back"))
        else:
            self.footer(("esc", "back"))

    def draw_details(self, e, y, cols):
        lines = [(t, 0) for t in textwrap.wrap(e.desc, cols - 8)]
        if e.cost and self.m.mode == "install":
            lines += [(t, self.dim) for t in textwrap.wrap("Cost: " + e.cost, cols - 8)]
        if e.link:
            lines.append((e.link, self.dim))
        for i, (text, attr) in enumerate(lines[:5]):
            self.put(y + i, 5, text, attr)

    def draw_run(self):
        w = self.w
        self.title(self.place(), w.busy + self.g["dots"] if w.busy else "Finished")
        y, cols = 4, self.win.getmaxyx()[1]
        marks = {
            "wait": (" ", self.dim), "run": (self.spin(), self.attr["accent"]),
            "ok": (self.g["ok"], self.attr["good"]), "bad": (self.g["bad"], self.attr["bad"]),
        }
        for name, (state, text) in list(w.status.items()):
            mark, attr = marks[state]
            self.put(y, 3, mark, attr)
            x = self.put(y, 5, self.m.find(name).label, self.bold)
            if state != "bad":
                self.put(y, x + 2, text, self.dim)
            else:
                for line in textwrap.wrap(text, cols - 10)[:3]:
                    y += 1
                    self.put(y, 7, line, self.attr["bad"])
            y += 1

        if w.busy:
            self.footer(("l", "log"), ("q", "stop"))
            return
        if any(state == "ok" for state, _ in w.status.values()):
            self.put(y + 1, 3, "In Claude Code, run /reload-plugins")
        self.footer(("enter", "menu"), ("l", "log"), ("q", "quit"))

    def draw_status(self):
        self.title("Status", "Seen from " + short(self.m.project))
        entries = self.m.entries + [e for e in LEGACY if self.m.places(e)]
        wide = max(len(e.label) for e in entries)
        for i, e in enumerate(entries if self.loaded else []):
            places = self.m.places(e)
            self.put(4 + i, 3, self.g["ok"] if places else " ", self.attr["good"])
            x = self.put(4 + i, 5, e.label.ljust(wide), 0 if places else self.dim)
            self.put(4 + i, x + 2, ", ".join(places) or "not installed", self.dim)
        self.message()
        self.footer(("esc", "back"))

    def draw_log(self):
        self.title("Log", self.w.busy + self.g["dots"] if self.w.busy else "")
        log, room = list(self.w.log), self.win.getmaxyx()[0] - 8
        self.scroll = max(0, min(self.scroll, len(log) - room))
        end = len(log) - self.scroll
        for i, line in enumerate(log[max(0, end - room):end]):
            self.put(4 + i, 3, line, self.attr["accent"] if line.startswith("──") else 0)
        if not log and not self.w.busy:
            self.put(4, 3, "Nothing has run yet.", self.dim)
        self.footer((self.g["keys"], "scroll"), *([("q", "stop")] if self.w.busy else [("esc", "back")]))

    # ---- actions

    def refresh(self):
        self.loaded = False
        self.w.start("Reading installed plugins", self.w.refresh, self.m.project)

    def choose(self, what):
        """An option of the home menu."""
        if what == "quit":
            return False
        if what == "status":
            self.page = "status"
        elif what == "check":
            if self.w.busy:
                self.note = "One moment, still reading the plugin list"
            else:
                self.page, self.back_to, self.scroll = "log", "home", 0
                self.w.start("Checking", self.w.check)
        else:
            self.m.mode = what
            if self.ask_where:
                self.page, self.row["where"] = "where", 0
            else:
                self.pick()
        return True

    def pick(self):
        """The place is known: on to the list. Update has nothing to ask, so it runs."""
        self.m.begin(self.m.mode)
        self.page = "pick"
        if self.m.mode == "update" and self.loaded:
            if self.m.plan():
                self.apply()
            else:
                self.page = "where" if self.ask_where else "home"
                self.note = "No helm plugin is installed there"

    def apply(self):
        self.page = "run"
        self.w.start({"install": "Installing", "update": "Updating", "remove": "Removing"}[self.m.mode], self.w.apply, self.m, self.m.plan())

    def stop(self):
        """q while something runs: finish this step first; a second q ends it now."""
        if self.w.stop:
            self.w.kill()
        else:
            self.w.stop, self.w.busy = True, "Stopping after this step, q again stops it now"

    # ---- keys

    def key(self, k):
        """Handle one key; False ends the program."""
        if k in (-1, self.c.KEY_RESIZE):
            return True
        self.note = ""
        working = self.w.busy and not self.w.busy.startswith("Reading")
        if k == 3:  # Ctrl-C leaves from anywhere
            if not working:
                return False
            self.stop()
            return True
        if self.page == "path":
            self.key_path(k)
            return True
        rows, cols = self.win.getmaxyx()
        if rows < MIN_ROWS or cols < MIN_COLS:
            return working or k not in ("q", "Q")  # nothing is visible, so change nothing
        if k == "r" and not self.w.busy and not self.loaded:
            self.refresh()
            return True
        return getattr(self, "key_" + self.page)(k, working) is not False

    def is_enter(self, k):
        return k in (10, 13, self.c.KEY_ENTER)

    def is_back(self, k):
        return k in (27, "q", "Q", "b", self.c.KEY_LEFT)

    def moved(self, k, at, count):
        """The row after an arrow key; the same row for any other key."""
        step = {self.c.KEY_UP: -1, "k": -1, self.c.KEY_DOWN: 1, "j": 1}.get(k, 0)
        return (at + step) % count if count else 0

    def option_key(self, k, name, count):
        """Move in a numbered menu; the chosen row on Enter or its number, else None."""
        self.row[name] = self.moved(k, self.row[name], count)
        if isinstance(k, str) and k in "123456789"[:count]:
            self.row[name] = int(k) - 1
            return self.row[name]
        return self.row[name] if self.is_enter(k) else None

    def key_home(self, k, working):
        if k in ("q", "Q"):
            return False
        chosen = self.option_key(k, "home", len(MENU))
        return True if chosen is None else self.choose(MENU[chosen][0])

    def key_where(self, k, working):
        if self.is_back(k):
            self.page = "home"
            return
        chosen = self.option_key(k, "where", 3)
        if chosen == 2:
            self.page, self.path = "path", short(self.m.project).rstrip(os.sep) + os.sep
        elif chosen is not None:
            self.m.scope = "user" if chosen == 1 else "local"
            self.pick()

    def key_path(self, k):
        if self.is_enter(k):
            folder = os.path.expanduser(self.path.strip())
            if folder and os.path.isdir(folder):
                self.m.project, self.m.scope = os.path.realpath(folder), "local"
                self.pick()
            else:
                self.note = "Not a folder: " + self.path
        elif k == 27:
            self.page = "where"
        elif k == 9:
            self.path = complete(self.path)
        elif k in (8, 127, self.c.KEY_BACKSPACE):
            self.path = self.path[:-1]
        elif k == 21:  # Ctrl-U
            self.path = ""
        elif isinstance(k, str):
            self.path += k

    def key_pick(self, k, working):
        m = self.m
        if self.is_back(k):
            self.page = "where" if self.ask_where else "home"
        elif not self.loaded or not m.choices():
            return
        elif k == " ":
            m.toggle()
        elif self.is_enter(k):
            if not m.plan():
                self.note = "Nothing is ticked: space ticks the plugin you are on"
            elif m.mode == "remove":
                self.page = "confirm"
            else:
                self.apply()
        else:
            m.cursor = self.moved(k, m.cursor, len(m.choices()))

    def key_confirm(self, k, working):
        if k in ("y", "Y"):
            self.apply()
        elif k in ("n", "N") or self.is_back(k):
            self.page = "pick"

    def key_run(self, k, working):
        if k == "l":
            self.page, self.back_to, self.scroll = "log", "run", 0
        elif working:
            if k in ("q", "Q"):
                self.stop()
        elif k in ("q", "Q"):
            return False
        elif self.is_enter(k) or self.is_back(k):
            self.page = "home"

    def key_status(self, k, working):
        if self.is_back(k) or self.is_enter(k):
            self.page = "home"

    def key_log(self, k, working):
        page = self.win.getmaxyx()[0] - 9
        step = {self.c.KEY_UP: 1, "k": 1, self.c.KEY_DOWN: -1, "j": -1, self.c.KEY_PPAGE: page, self.c.KEY_NPAGE: -page}.get(k)
        if step:
            self.scroll = max(0, self.scroll + step)
        elif working and k in ("q", "Q"):
            self.stop()
        elif (k == "l" or self.is_back(k)) and not (working and self.back_to == "home"):
            self.page = self.back_to

    def read(self):
        """One key: text as str, everything else as a number; -1 when none came."""
        try:
            k = self.win.get_wch()
        except self.c.error:
            return -1
        except KeyboardInterrupt:
            return 3
        if k == "\x1b":
            k = self.escape()
        return ord(k) if isinstance(k, str) and (ord(k) < 32 or ord(k) == 127) else k

    def escape(self):
        """Arrows come as ESC [ A or ESC O A; curses knows only the one the terminal's description names."""
        self.win.nodelay(True)
        try:
            if self.win.get_wch() in ("[", "O"):
                return {"A": self.c.KEY_UP, "B": self.c.KEY_DOWN, "C": self.c.KEY_RIGHT, "D": self.c.KEY_LEFT}.get(self.win.get_wch(), -1)
        except self.c.error:
            pass
        finally:
            self.win.timeout(100)
        return "\x1b"

    def loop(self):
        self.refresh()
        while not self.w.leave:
            # nothing is running once busy is empty, so the listing is complete
            if not self.w.busy and self.w.records is not None:
                self.m.records, self.w.records, self.loaded = self.w.records, None, True
                if self.page == "pick":  # opened before the list was read
                    self.pick()
            self.draw()
            if not self.key(self.read()):
                return


def main():
    try:
        import curses
    except ImportError:
        return 3
    locale.setlocale(locale.LC_ALL, "")
    entries = read_catalog(CATALOG)
    if not entries:
        return 3
    worker = Worker()
    model = Model(entries, os.getcwd(), "user" if os.environ.get("SCOPE") in ("user", "global") else "local")

    def leave(*_):  # a flag, not an exception: one raised inside a callback would be swallowed
        worker.leave = worker.failed = True

    for s in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(s, leave)
    started = []

    def run(win):
        started.append(1)
        curses.raw()  # Ctrl-C and Ctrl-Z arrive as keys, so an install is never cut off by accident
        Screen(win, model, worker, ask_where=not os.environ.get("SCOPE")).loop()

    if hasattr(curses, "set_escdelay"):
        curses.set_escdelay(25)
    try:
        curses.wrapper(run)
    except curses.error:
        if not started:
            return 3
        raise
    finally:
        worker.stop = True
        worker.kill()
    for line in worker.history:
        print("✔ " + line if "utf" in (sys.stdout.encoding or "").lower() else line)
    if worker.history:
        print("In Claude Code, run /reload-plugins.")
    return 1 if worker.failed else 0


if __name__ == "__main__":
    sys.exit(main())
