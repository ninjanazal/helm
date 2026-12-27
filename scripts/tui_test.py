"""Tests for scripts/tui.py: the model directly, the screen in a pseudo-terminal with a stub claude."""
import concurrent.futures
import fcntl
import json
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import tui  # noqa: E402

# A stub claude that remembers what is installed, so the screen can check its work.
STUB = r'''#!%s
import json, os, sys, time
d = os.environ["STUB_DIR"]; a = sys.argv[1:]; f = d + "/state.json"
open(d + "/calls", "a").write(" ".join(a) + "\n")
if a[:1] == ["--version"]: print("2.1.310 (Claude Code)"); sys.exit()
state = json.load(open(f)) if os.path.exists(f) else []
if a[:2] == ["plugin", "list"]:
    if os.path.exists(d + "/nolist"): print("broken", file=sys.stderr); sys.exit(1)
    print(json.dumps(state)); sys.exit()
scope = a[a.index("--scope") + 1] if "--scope" in a else ""
if a[1] in ("install", "uninstall"):
    pid = a[2] if "@" in a[2] else a[2] + "@helm"
    if pid in os.environ.get("STUB_FAIL", ""): print("no network"); sys.exit(1)
    if pid in os.environ.get("STUB_SLOW", ""): time.sleep(30)
    state = [r for r in state if not (r["id"] == pid and r["scope"] == scope and r.get("projectPath") in (None, os.getcwd()))]
    if a[1] == "install": state.append({"id": pid, "scope": scope, "enabled": True, **({} if scope == "user" else {"projectPath": os.getcwd()})})
    json.dump(state, open(f, "w"))
''' % sys.executable

UP, DOWN = "\x1b[A", "\x1b[B"
HOME = "Quit"


class Run:
    """Run `./helm` in a pseudo-terminal. steps: (text to wait for, keys to send) in order."""

    def __init__(self, steps, state=(), size=(30, 100), args=(), sig=None, cwd=None, files=(), **env):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = os.path.realpath(tmp)
            self.proj = os.path.join(tmp, "proj")
            os.makedirs(self.proj)
            os.makedirs(tmp + "/bin")
            with open(tmp + "/bin/claude", "w") as f:
                f.write(STUB)
            os.chmod(tmp + "/bin/claude", 0o755)
            for name in files:
                open(os.path.join(tmp, name), "w").close()
            with open(tmp + "/state.json", "w") as f:
                json.dump([dict(r, projectPath=self.proj) if r["scope"] == "local" else r for r in state], f)
            full = {k: v for k, v in os.environ.items() if k not in ("SCOPE", "PIECES", "PROJECT", "HELM_YES", "HELM_PLAIN", "HELM_CATALOG", "FROM", "LC_ALL", "CLAUDE_CONFIG_DIR")}
            full.update(PATH=tmp + "/bin:" + os.environ["PATH"], STUB_DIR=tmp, TERM="xterm-256color", LANG="C.UTF-8", HOME=tmp,
                        HELM_PYTHON=sys.executable, HELM_TE_DIR=tmp + "/te", TOKENECONOMIZER_HOME=tmp + "/tehome")
            full.update(env)
            script = 'trap : INT; a=$(stty -g); "$0" "$@"; echo "exit=$?"; [ "$a" = "$(stty -g)" ] && echo tty=same'
            pid, fd = pty.fork()
            if pid == 0:
                os.chdir(self.proj)
                time.sleep(0.1)  # until the size is set
                os.execvpe("sh", ["sh", "-c", script, os.path.join(os.path.dirname(HERE), "helm")] + list(args), full)
            fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", size[0], size[1], 0, 0))
            raw, mark, steps, end = b"", 0, list(steps), time.time() + 12
            while time.time() < end:
                if select.select([fd], [], [], 0.05)[0]:
                    try:
                        data = os.read(fd, 65536)
                    except OSError:
                        break
                    if not data:
                        break
                    raw += data
                if steps and steps[0][0].encode() in raw[mark:]:
                    mark = len(raw)
                    time.sleep(0.15)
                    if steps[0][1] is None:
                        subprocess.run(["pkill", "-%d" % sig, "-g", str(os.tcgetpgrp(fd)), "-f", "tui.py"], check=True)
                    else:
                        os.write(fd, steps[0][1].encode())
                    steps.pop(0)
            else:
                os.kill(pid, signal.SIGKILL)
                raw += b"\nTIMEOUT waiting for " + repr(steps[:1]).encode()
            os.close(fd)
            os.waitpid(pid, 0)
            self.out = raw.decode(errors="replace")
            self.unsent = steps
            self.calls = []
            if os.path.exists(tmp + "/calls"):
                with open(tmp + "/calls") as f:
                    self.calls = f.read().splitlines()
            with open(tmp + "/state.json") as f:
                self.state = sorted((r["id"], r["scope"]) for r in json.load(f))

    def changes(self):
        return [c for c in self.calls if c.split()[1:2] and c.split()[1] in ("install", "uninstall", "update")]


HELM = {"id": "helm@helm", "scope": "local"}
LEAN = {"id": "helm-lean@helm", "scope": "local"}
MATT = {"id": "mattpocock-skills@claude-plugins-official", "scope": "local"}
SUPER = "superpowers@claude-plugins-official"
DONE = "reload-plugins"


def install(keys, *rest):
    """Home, Install, this project, then keys in the list."""
    return [(HOME, "\r"), ("Where?", "\r"), ("Cost:", keys)] + list(rest)


def remove(keys, *rest):
    return [(HOME, "3"), ("Where?", "1"), ("Which plugins?", keys)] + list(rest)


# every screen run, started together: most of their time is waiting
RUNS = {
    "enter": dict(steps=install("\r", (DONE, "q"))),
    "swap": dict(steps=install(" " + DOWN * 4 + " \r", (DONE, "q"))),
    "nothing": dict(steps=install(" \r", ("Nothing is ticked", "\x03"))),
    "installed": dict(steps=install(" \r", ("Nothing is ticked", "\x03")), state=[HELM]),
    "remove": dict(steps=remove(DOWN + " \r", ("Remove Matt Pocock skills?", "y"), (DONE, "q")), state=[HELM, MATT]),
    "decline": dict(steps=remove(DOWN + " \r", ("Remove Matt Pocock skills?", "n"), ("space", "\x03")), state=[HELM, MATT]),
    "empty": dict(steps=[(HOME, "3"), ("Where?", "1"), ("Nothing is installed there", "q"), ("Where?", "q"), (HOME, "q")]),
    "update": dict(steps=[(HOME, "2"), ("Where?", "1"), (DONE, "q")], state=[HELM, LEAN]),
    "noupdate": dict(steps=[(HOME, "2"), ("Where?", "1"), ("No helm plugin is installed there", "q"), (HOME, "q")]),
    "user": dict(steps=[(HOME, "1"), ("Where?", "2"), ("Cost:", "\r"), (DONE, "q")]),
    "preset": dict(steps=[(HOME, "1"), ("Cost:", "\r"), (DONE, "q")], SCOPE="user"),
    "again": dict(steps=install("\r", (DONE, "\r"), (HOME, "3"), ("Where?", "1"), ("Which plugins?", " \r"), ("Remove helm plugin?", "y"), (DONE, "q"))),
    "status": dict(steps=[(HOME, "4"), ("this project", "q"), (HOME, "q")], state=[HELM]),
    "quit": dict(steps=[(HOME, "q")]),
    "menuquit": dict(steps=[(HOME, UP + "\r")]),
    "ctrl-c": dict(steps=[(HOME, "\x03")]),
    "sigterm": dict(steps=[(HOME, None)], sig=signal.SIGTERM),
    "failure": dict(steps=install(DOWN * 4 + " \r", ("no network", "l"), ("install Superpowers", "q"), ("Finished", "q")), STUB_FAIL=SUPER),
    "stop": dict(steps=install(DOWN * 4 + " \r", ("Installing", "q"), ("again", "q"), ("not run", "q")), STUB_SLOW="helm@helm"),
    "nolist": dict(steps=[("list failed", "1"), ("Where?", "1"), ("tries again", " \r\x03")], files=["nolist"]),
    "path": dict(steps=[(HOME, "1"), ("Where?", "3"), ("Path:", "\x15/nope\r"), ("Not a folder", "\x15..\r"), ("Cost:", "\r"), (DONE, "q")]),
    "small": dict(steps=[("Where?", "\r"), ("path?", "\r"), ("What?", "\r"), ("Which?", "\r")], size=(12, 100)),
    "plain": dict(steps=[("Where?", "\r"), ("path?", "\r"), ("What?", "\r"), ("q cancels", "q")], HELM_PLAIN="1"),
    "badterm": dict(steps=[("Where?", "\r"), ("path?", "\r"), ("What?", "\r"), ("q cancels", "q")], TERM="no-such-term"),
    "ascii": dict(steps=[(HOME, "q")], LANG="C", PYTHONUTF8="0", PYTHONCOERCECLOCALE="0"),
}


class ScreenTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with concurrent.futures.ProcessPoolExecutor(min(6, os.cpu_count() or 2)) as pool:
            jobs = {k: pool.submit(Run, **v) for k, v in RUNS.items()}
            cls.runs = {k: j.result() for k, j in jobs.items()}

    def get(self, name, code=0):
        r = self.runs[name]
        self.assertEqual(r.unsent, [], r.out[-1500:])
        self.assertIn("exit=%d" % code, r.out, r.out[-1500:])
        self.assertIn("tty=same", r.out)
        return r

    def test_enter_installs_only_helm(self):
        self.assertEqual(self.get("enter").state, [("helm@helm", "local")])

    def test_untick_helm_tick_superpowers(self):
        self.assertEqual(self.get("swap").state, [(SUPER, "local")])

    def test_remove_takes_only_what_is_ticked(self):
        self.assertEqual(self.get("remove").state, [("helm@helm", "local")])

    def test_an_installed_plugin_cannot_be_ticked_for_install(self):
        self.assertEqual(self.get("installed").changes(), [])

    def test_nothing_ticked_does_nothing(self):
        self.assertEqual(self.get("nothing").changes(), [])
        self.assertEqual(self.get("empty").changes(), [])

    def test_update(self):
        self.assertEqual(self.get("update").changes(), ["plugin update helm@helm --scope local", "plugin update helm-lean@helm --scope local"])
        self.assertEqual(self.get("noupdate").changes(), [])

    def test_install_then_remove_in_one_go(self):
        self.assertEqual(self.get("again").state, [])

    def test_status_changes_nothing(self):
        self.assertEqual(self.get("status").changes(), [])

    def test_no_keeps_everything(self):
        self.assertEqual(self.get("decline").changes(), [])

    def test_every_project(self):
        self.assertEqual(self.get("user").state, [("helm@helm", "user")])
        self.assertEqual(self.get("preset").state, [("helm@helm", "user")])

    def test_leaving_changes_nothing(self):
        for name, code in (("quit", 0), ("menuquit", 0), ("ctrl-c", 0), ("sigterm", 1)):
            self.assertEqual(self.get(name, code).changes(), [], name)

    def test_a_failed_install_is_shown_and_the_rest_still_runs(self):
        self.assertEqual(self.get("failure", 1).state, [("helm@helm", "local")])

    def test_stop_ends_the_step_and_skips_the_rest(self):
        r = self.get("stop", 1)
        self.assertEqual((r.state, len(r.changes())), ([], 1))

    def test_unreadable_list_blocks_changes(self):
        self.assertEqual(self.get("nolist").changes(), [])

    def test_path_is_checked_then_used(self):
        self.assertEqual(self.get("path").state, [("helm@helm", "local")])

    def test_falls_back_to_plain_questions(self):
        self.assertEqual(self.get("small").state, [("helm@helm", "local")])
        self.get("plain")
        self.assertEqual(self.runs["badterm"].unsent, [], self.runs["badterm"].out[-1500:])

    def test_ascii_terminal(self):
        self.assertNotRegex(self.get("ascii").out, "[›█]")


def entry(name, group=""):
    return tui.Entry("%s|%s|%s@m|-|does things||cost|%s" % (name, name.title(), name, group))


class ModelTest(unittest.TestCase):
    def setUp(self):
        self.m = tui.Model([entry("helm"), entry("a", "w"), entry("b", "w")], "/tmp")

    def start(self, mode, *records):
        self.m.records = list(records)
        self.m.begin(mode)
        return [e.name for _, e in self.m.plan()]

    def record(self, name, scope="local", path="/tmp"):
        return {"id": name + "@m", "scope": scope, "projectPath": path}

    def test_install_starts_with_helm_only(self):
        self.assertEqual(self.start("install"), ["helm"])

    def test_helm_for_every_project_is_not_offered_again_by_default(self):
        self.assertEqual(self.start("install", self.record("helm", "user", None)), [])

    def test_remove_lists_what_is_there_and_ticks_nothing(self):
        self.assertEqual(self.start("remove", self.record("b")), [])
        self.assertEqual([e.name for e in self.m.choices()], ["b"])

    def test_remove_offers_a_plugin_of_older_helm(self):
        self.start("remove", *({"id": e.id, "scope": "local", "projectPath": "/tmp"} for e in tui.LEGACY))
        self.assertEqual(self.m.choices(), tui.LEGACY)

    def test_another_project_does_not_count(self):
        self.start("remove", self.record("a", path="/usr"), self.record("a", "project", "/tmp"))
        self.assertEqual(self.m.choices(), [])
        self.assertEqual(self.m.places(self.m.entries[1]), ["this project's shared settings", "1 other project"])

    def test_overlap_counts_what_is_installed(self):
        self.start("install", self.record("a"))
        self.assertEqual(self.m.overlap(), [])
        self.m.ticks = {"b"}
        self.assertEqual(self.m.overlap(), ["A", "B"])

    def test_old_catalog_lines_still_read(self):
        e = tui.Entry("demo|Demo|demo@x|acme/demo|a plain plugin\n")
        self.assertEqual((e.desc, e.link, e.group), ("a plain plugin", "", ""))


if __name__ == "__main__":
    unittest.main()
