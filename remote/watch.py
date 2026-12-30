"""colab-watch: runs on the Colab machine, writes status.json every 5 s and does what the pane asks.

A request is a file in/<id>.json, its answer out/<id>.json.
"""

import argparse
import codecs
import contextlib
import copy
import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import threading
import time
from collections import Counter, deque
from dataclasses import dataclass, field
from itertools import islice
from pathlib import Path
from typing import NamedTuple

VERSION = 2  # raise it with every change: a start with another version replaces the running one
PROC = "/proc"
BASH = "/bin/bash"
INTERVAL_S = 5
HISTORY = 120  # readings, ten minutes of them
MAX_JOBS = 6
MAX_FAILURES = 20
MAX_OUTCOMES = 4000
MAX_LINE = 65536
RECENT_LINES = 30  # how far back an error or EXIT line still decides the outcome
MARK_BYTES = 64

LOOK_S = 0.5  # between looks for new requests
HALF_S = 10  # how long a request may stay half written
STALE_S = 30  # an older request is not run: the pane has given up on it
KEPT_S = 600  # how long requests and answers are kept
PART_S = 1  # between two parts of a running command's output
BEAT_S = 10  # a silent command still writes a part this often, to show it lives
DRAIN_S = 1  # for the last output, when a background child holds the pipe open
STOP_S = 5  # between SIGTERM and SIGKILL
KEPT_CHARS = 200_000
PIPE_BYTES = 65536

ANSI = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-_])")
BREAK = re.compile(r"([\r\n])")
NINJA = re.compile(r"^\[(\d{1,9})/(\d{1,9})\] (.+)")
ERROR = re.compile(r"^(?:FAILED: |ninja: build stopped|g?make(?:\[\d+\])?: \*\*\* )")
TRACEBACK = re.compile(r"^Traceback \(most recent call last\):")
EXIT = re.compile(r"^EXIT (-?\d{1,9})$")
GTEST_START = re.compile(r"\[==========\] Running (\d{1,9}) tests? from ")
GTEST_END = re.compile(r"\[==========\] \d+ tests? from .* ran\.")
GTEST_RUN = re.compile(r"\[ RUN      \] (\S+)")
# Only lines with a time are results; the summary repeats them without one.
GTEST_RESULT = re.compile(r"\[ +(OK|FAILED|SKIPPED) +\] (\S+?)(?:, where .*)? \(\d+ ms\)$")
GTEST_SUITE = re.compile(r"\[  FAILED  \] (\S+): SetUpTestSuite or TearDownTestSuite")
CTEST_START = re.compile(r"^\s*Start\s+\d+: (\S+)")
CTEST_RESULT = re.compile(r"^\s*\d+/(\d{1,9}) +Test +#\d+: (\S+) [ .]*(.*?)\s+[\d.]+ sec")
CTEST_END = re.compile(r"^\d+% tests passed\b.*\bout of \d+")
PY_BANNER = re.compile(r"^=+ test session starts =+")
PY_COLLECTED = re.compile(
    r"(?:^|\.\.\. )collected (\d{1,9}) items?(?:.*?/ (\d{1,9}) selected)?"
)
PY_VERBOSE = re.compile(
    r"^(\S+\.py::.+?) (PASSED|FAILED|SKIPPED|ERROR|XFAIL|XPASS)\b(?:.*\[ *(\d{1,3})%\])?"
)
PY_DOTS = re.compile(r"^(\S+\.py +)?([.FEsxX]+)( +\[ *(\d{1,3})%\])?$")
PY_FAILED = re.compile(r"^(?:FAILED|ERROR) (\S+?\.py(?:::.+?)?)(?: - .*)?$")
PY_END = re.compile(r"^(?:=+ )?(\d+ [a-z]+\b.*) in [\d.]+s\b")
PY_COUNT = re.compile(r"(\d{1,9}) (passed|failed|errors?|skipped)\b")
PY_MARKS = {".": "passed", "X": "passed", "PASSED": "passed", "XPASS": "passed"}
PY_MARKS |= {"F": "failed", "E": "failed", "FAILED": "failed", "ERROR": "failed"}
PY_MARKS |= {"s": "skipped", "x": "skipped", "SKIPPED": "skipped", "XFAIL": "skipped"}

REQUEST_ID = re.compile(r"[\w-]{1,100}")
KERNEL_FILE = re.compile(r"kernel-[\w-]+\.json")


@dataclass
class Tally:
    """Running counts for one test framework across every run in a log."""

    total: int = 0
    passed: int = 0
    failed: int = 0
    skipped: int = 0
    open: int = 0  # runs started and not yet summarised
    closed: bool = False  # at least one summary seen
    failures: list = field(default_factory=list)
    outcomes: bytearray = field(default_factory=bytearray)  # p, f or s per finished test
    first: int = 0  # pytest: where the current run's outcomes begin
    base: tuple = (0, 0, 0)  # counts before the current run (ctest: its total)
    session_total: int = 0  # pytest
    progress: int = 0  # pytest: done according to the percentage

    @property
    def count(self):
        return self.passed + self.failed + self.skipped

    def add(self, outcome):
        setattr(self, outcome, getattr(self, outcome) + 1)
        self.outcomes += outcome[0].encode()

    def name_failure(self, name):
        if len(self.failures) < MAX_FAILURES and name not in self.failures:
            self.failures.append(name)

    def end(self):
        self.open -= 1
        self.closed = True


class LogParser:
    """Pure: feed it text, ask it for a report."""

    def __init__(self):
        self.buffer = ""
        self.overwrite = False
        self.lines = 0
        self.tail = deque(maxlen=12)
        self.kind = "other"
        self.build_done = self.build_total = None
        self.build_now = self.test_now = None
        self.tallies = {}
        self.error_line = None
        self.in_traceback = False
        self.exit = None  # (code, line number)

    def feed(self, text):
        parts = BREAK.split(self.buffer + text)
        self.buffer = parts.pop()[-MAX_LINE:]
        for raw, end in zip(parts[::2], parts[1::2]):
            line = ANSI.sub("", raw).rstrip()
            if line:
                self._line(line)
            if end == "\n":
                self.overwrite = False
            elif line:
                self.overwrite = True

    def _line(self, line):
        if self.overwrite and self.tail:
            self.tail[-1] = line[:200]
        else:
            self.tail.append(line[:200])
            self.lines += 1
        self._errors(line)
        ninja = NINJA.match(line)
        if ninja:
            self._restart()
            self.kind = "build"
            self.build_done, self.build_total = int(ninja[1]), int(ninja[2])
            self.build_now = ninja[3].split()[-1].rstrip("/").rsplit("/", 1)[-1]
            return
        self._gtest(line) or self._ctest(line) or self._pytest(line)

    def _errors(self, line):
        if TRACEBACK.match(line):
            self.in_traceback = True
            self.error_line = self.lines
        elif self.in_traceback:
            # frames are indented; the first line that is not ends the traceback
            self.in_traceback = line[0].isspace()
            self.error_line = self.lines
        elif ERROR.match(line):
            self.error_line = self.lines
        elif found := EXIT.match(line):
            self.exit = (int(found[1]), self.lines)

    def _restart(self):
        """A new build step or test run makes earlier errors history."""
        self.error_line = self.exit = None

    def _tally(self, name):
        self.kind = "tests"
        return self.tallies.setdefault(name, Tally())

    def _gtest(self, line):
        if "[" not in line:
            return False
        if found := GTEST_RESULT.search(line):
            tally = self._tally("gtest")
            outcome = {"OK": "passed", "FAILED": "failed", "SKIPPED": "skipped"}[found[1]]
            tally.add(outcome)
            if outcome == "failed":
                tally.name_failure(found[2])
        elif found := GTEST_RUN.search(line):
            self._tally("gtest")
            self.test_now = found[1]
        elif found := GTEST_START.search(line):
            self._restart()
            tally = self._tally("gtest")
            tally.total += int(found[1])
            tally.open += 1
        elif GTEST_END.search(line):
            self._tally("gtest").end()
        elif found := GTEST_SUITE.search(line):
            tally = self._tally("gtest")
            tally.add("failed")
            tally.name_failure(found[1])
        else:
            return False
        return True

    def _ctest(self, line):
        if found := CTEST_START.match(line):
            self._ctest_open()
            self.test_now = found[1]
        elif found := CTEST_RESULT.match(line):
            tally = self._ctest_open(int(found[1]))
            status = found[3]
            if status == "Passed":
                tally.add("passed")
            elif "Skipped" in status or "Disabled" in status:
                tally.add("skipped")
            else:
                tally.add("failed")
                tally.name_failure(found[2])
        elif CTEST_END.match(line):
            self._tally("ctest").end()
        else:
            return False
        return True

    def _ctest_open(self, total=None):
        if not self.tallies.get("ctest") or not self.tallies["ctest"].open:
            self._restart()
        tally = self._tally("ctest")
        if not tally.open:
            tally.open = 1
            tally.base = (tally.total, 0, 0)
        if total:
            tally.total = tally.base[0] + total
        return tally

    def _pytest(self, line):
        if PY_BANNER.match(line):
            self._restart()
            self._pytest_open(new=True)
        elif found := PY_COLLECTED.search(line):
            tally = self._pytest_open()
            tally.session_total = int(found[2] or found[1])
            tally.total += tally.session_total
        elif found := PY_VERBOSE.match(line):
            tally = self._pytest_open()
            tally.add(PY_MARKS[found[2]])
            if PY_MARKS[found[2]] == "failed":
                tally.name_failure(found[1])
            self._pytest_percent(tally, found[3])
        elif (found := PY_DOTS.match(line)) and (found[1] or found[3]):
            tally = self._pytest_open()
            for mark in found[2]:
                tally.add(PY_MARKS[mark])
            self._pytest_percent(tally, found[4])
        elif found := PY_FAILED.match(line):
            self._pytest_open().name_failure(found[1])
        elif (found := PY_END.match(line)) and PY_COUNT.search(found[1]):
            self._pytest_end(found[1])
        else:
            return False
        return True

    def _pytest_open(self, new=False):
        tally = self._tally("pytest")
        if new or not tally.open:
            tally.open += 1
            tally.base = (tally.passed, tally.failed, tally.skipped)
            tally.session_total = 0
            tally.first = len(tally.outcomes)
        return tally

    def _pytest_percent(self, tally, percent):
        if percent and tally.session_total:
            done = round(int(percent) * tally.session_total / 100)
            tally.progress = sum(tally.base) + done

    def _pytest_end(self, summary):
        """The final line is the truth: it replaces what the markers counted."""
        tally = self._pytest_open()
        tally.passed, tally.failed, tally.skipped = tally.base
        unplaced = Counter()
        for number, word in PY_COUNT.findall(summary):
            outcome = "failed" if word.startswith("error") else word
            setattr(tally, outcome, getattr(tally, outcome) + int(number))
            unplaced[ord(outcome[0])] += int(number)
        marked = tally.outcomes[tally.first :]
        del tally.outcomes[tally.first :]
        for letter in marked:
            if unplaced[letter] > 0:
                unplaced[letter] -= 1
                tally.outcomes.append(letter)
        tally.outcomes.extend(islice(unplaced.elements(), MAX_OUTCOMES))
        tally.progress = 0
        tally.end()

    def _recent(self, line_number):
        return line_number is not None and self.lines - line_number < RECENT_LINES

    def report(self, running):
        parser = self
        if not running and self.buffer:  # the last line may lack a newline
            parser = copy.deepcopy(self)
            parser.feed("\n")
        return parser._report(running)

    def _report(self, running):
        out = {
            "kind": self.kind,
            "done": None,
            "total": None,
            "passed": None,
            "failed": None,
            "skipped": None,
            "failures": [],
            "now": None,
            "tail": list(self.tail),
            "outcomes": "",
        }
        complete = False
        if self.kind == "build":
            out.update(done=self.build_done, total=self.build_total)
            complete = self.build_done == self.build_total
            now = self.build_now
        else:
            now = self.test_now
        if self.kind == "tests":
            # under ctest, gtest output is ctest's own tests again
            counted = [
                t for n, t in self.tallies.items() if n != "gtest" or "ctest" not in self.tallies
            ]
            for key in ("passed", "failed", "skipped"):
                out[key] = sum(getattr(t, key) for t in counted)
            out["done"] = sum(max(t.count, t.progress) for t in counted)
            out["total"] = sum(t.total for t in counted) or None
            names = dict.fromkeys(n for t in self.tallies.values() for n in t.failures)
            out["failures"] = list(names)[:MAX_FAILURES]
            letters = b"".join(t.outcomes[-MAX_OUTCOMES:] for t in counted)
            out["outcomes"] = letters[-MAX_OUTCOMES:].decode()
            complete = all(t.closed and t.open <= 0 for t in counted)
        out["now"] = now if running else None
        out["state"] = "running" if running else self._outcome(out["failed"], complete)
        return out

    def _outcome(self, failed, complete):
        code = self.exit[0] if self.exit and self._recent(self.exit[1]) else None
        if failed or self._recent(self.error_line) or code not in (None, 0):
            return "failed"
        return "done" if code == 0 or complete else "ended"


class Log:
    """One log file, read incrementally."""

    def __init__(self, started):
        self.started = started
        self.reset()

    def reset(self):
        self.offset = 0
        self.mark = b""  # last bytes read, to notice a rewrite that grew past offset
        self.parser = LogParser()
        self.decoder = codecs.getincrementaldecoder("utf-8")("replace")

    def read(self, path):
        """Read what is new. True when the file was truncated and started over."""
        with open(path, "rb") as f:
            size = os.fstat(f.fileno()).st_size
            f.seek(self.offset - len(self.mark))
            restarted = size < self.offset or f.read(len(self.mark)) != self.mark
            if restarted:
                self.reset()
                f.seek(0)
            while chunk := f.read(1 << 20):
                self.parser.feed(self.decoder.decode(chunk))
                self.offset += len(chunk)
                self.mark = (self.mark + chunk[-MARK_BYTES:])[-MARK_BYTES:]
        return restarted


class Watcher:
    def __init__(self, root):
        self.root = Path(root)
        self.logs = {}  # inode -> Log
        self.first_pass = True
        self.cpu = None
        self.samples = deque(maxlen=HISTORY)  # ((gpu, gpu memory) or None, cpu, ram)

    def jobs(self, holders):
        """holders: real path -> start time of the oldest process holding it open."""
        found = []
        for path in self.root.glob("*.log"):
            with contextlib.suppress(OSError):
                if path.is_file():
                    found.append((os.path.realpath(path), path.stat(), path))
        found.sort(key=lambda f: (f[0] in holders, f[1].st_mtime), reverse=True)
        inodes = {stat.st_ino for _, stat, _ in found}
        self.logs = {k: v for k, v in self.logs.items() if k in inodes}
        jobs = []
        for real, stat, path in found[:MAX_JOBS]:
            with contextlib.suppress(Exception):  # one odd log must not stop the rest
                jobs.append(self._job(real, stat, path, holders))
        self.first_pass = False
        return sorted(jobs, key=lambda j: j["updated"], reverse=True)

    def _job(self, real, stat, path, holders):
        log = self.logs.get(stat.st_ino)
        if log is None:
            started = stat.st_mtime
            # a job already going when the watcher starts began before its last write
            if self.first_pass and real in holders:
                started = min(holders[real], started)
            log = self.logs[stat.st_ino] = Log(started)
        if log.read(path):
            log.started = stat.st_mtime
        return {
            "name": path.stem,
            "started": log.started,
            "updated": stat.st_mtime,
            **log.parser.report(real in holders),
        }

    def tick(self):
        if self.cpu is None:
            self.cpu = cpu_times()
            time.sleep(0.2)
        before, self.cpu = self.cpu, cpu_times()
        jobs = self.jobs(holders())
        disk = shutil.disk_usage(self.root)
        card, util, memory = gpu(), cpu_util(before, self.cpu), ram()
        self.samples.append(
            (
                card and (card["util"], percent(card["mem_used_mb"], card["mem_total_mb"])),
                util,
                percent(memory["used_mb"], memory["total_mb"]),
            )
        )
        return {
            "v": 1,
            "t": time.time(),
            "up_s": int(float(read_proc("uptime").split()[0])),
            "gpu": card,
            "cpu": {"util": util, "cores": os.cpu_count()},
            "ram": memory,
            "disk": {"used_gb": disk.used >> 30, "total_gb": disk.total >> 30},
            "hist": self.hist(),
            "jobs": jobs,
        }

    def hist(self):
        cards = []
        if self.samples[-1][0]:
            for card, _, _ in self.samples:  # a missed reading repeats the one before it
                cards.append(card or (cards[-1] if cards else (0, 0)))
        return {
            "gpu": [util for util, _ in cards],
            "gpu_mem": [memory for _, memory in cards],
            "cpu": [cpu for _, cpu, _ in self.samples],
            "ram": [memory for _, _, memory in self.samples],
        }


def percent(part, whole):
    return round(100 * part / whole) if whole else 0


def read_proc(name):
    return Path(PROC, name).read_text(errors="replace")


def pids():
    """Every process but this one."""
    with contextlib.suppress(OSError):
        return [int(n) for n in os.listdir(PROC) if n.isdigit() and int(n) != os.getpid()]
    return []


def open_files(pid):
    """What a process holds open. Raises OSError when it is gone."""
    found = []
    for fd in os.listdir(f"{PROC}/{pid}/fd"):
        with contextlib.suppress(OSError):
            found.append(os.readlink(f"{PROC}/{pid}/fd/{fd}"))
    return found


def holding(path):
    found = set()
    for pid in pids():
        with contextlib.suppress(OSError):
            if path in open_files(pid):
                found.add(pid)
    return found


def holders():
    """Which .log files are open in a live process other than this one (Linux)."""
    ticks = os.sysconf("SC_CLK_TCK")
    boot = int(re.search(r"^btime (\d+)", read_proc("stat"), re.MULTILINE)[1])
    open_logs = {}
    for pid in pids():
        with contextlib.suppress(OSError):  # the process or the file can vanish
            targets = [target for target in open_files(pid) if target.endswith(".log")]
            if targets:
                # field 22 of stat; the command name before ")" may hold spaces
                since = int(read_proc(f"{pid}/stat").rsplit(")", 1)[1].split()[19])
                for target in targets:
                    started = boot + since / ticks
                    open_logs[target] = min(started, open_logs.get(target, started))
    return open_logs


def cpu_times():
    """(total, idle) jiffies since boot."""
    values = [int(v) for v in read_proc("stat").split("\n", 1)[0].split()[1:9]]
    return sum(values), values[3] + values[4]


def cpu_util(before, after):
    total = after[0] - before[0]
    if total <= 0:
        return 0
    return max(0, min(100, round(100 * (1 - (after[1] - before[1]) / total))))


def ram():
    kb = dict(re.findall(r"^(\w+):\s+(\d+)", read_proc("meminfo"), re.MULTILINE))
    total = int(kb["MemTotal"])
    return {
        "used_mb": (total - int(kb["MemAvailable"])) // 1024,
        "total_mb": total // 1024,
    }


def gpu():
    fields = "name,utilization.gpu,memory.used,memory.total,temperature.gpu"
    try:
        out = subprocess.run(
            ["nvidia-smi", f"--query-gpu={fields}", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=4,
            check=True,
        ).stdout
        name, *numbers = [part.strip() for part in out.splitlines()[0].split(",")]
        util, used, total, temp = (int(n) for n in numbers)
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        return None
    return {
        "name": name,
        "util": util,
        "mem_used_mb": used,
        "mem_total_mb": total,
        "temp_c": temp,
    }


class Process(NamedTuple):
    parent: int
    group: int
    argv: list


def processes():
    """Every live process but this one, by id. A dead one nobody has collected is not live."""
    table = {}
    for pid in pids():
        with contextlib.suppress(OSError):
            state, parent, group = read_proc(f"{pid}/stat").rsplit(")", 1)[1].split()[:3]
            if state not in "ZX":
                argv = read_proc(f"{pid}/cmdline").split("\0")
                table[pid] = Process(int(parent), int(group), argv)
    return table


def kernel_files(table):
    """Processes with a notebook kernel's command line, and the connection file each names.

    Jupyter starts a kernel as `python3 -m <launcher> -f .../kernel-<id>.json`.
    Children the kernel forked have the same command line.
    """
    found = {}
    for pid, one in table.items():
        name = os.path.basename(dict(zip(one.argv, one.argv[1:])).get("-f", ""))
        if os.path.basename(one.argv[0]).startswith("python") and KERNEL_FILE.fullmatch(name):
            found[pid] = name
    return found


def kernel(wanted):
    """The kernel with the connection file `wanted`, else the only one. None when unsure."""
    table = processes()
    names = kernel_files(table)
    found = [pid for pid in names if table[pid].parent not in names]
    # Jupyter makes a kernel lead its own group; a forked copy whose kernel died does not.
    found = [pid for pid in found if table[pid].group == pid] or found
    found = [pid for pid in found if names[pid] == wanted] or found
    return found[0] if len(found) == 1 else None


def job_targets(log):
    """What to signal to end the job writing `log`: a group as a negative id, else processes."""
    table = processes()
    apart = {0, 1}  # the notebook's kernels and all above them: never signalled
    for pid in kernel_files(table):
        while pid in table and pid not in apart:
            apart.add(pid)
            pid = table[pid].parent
    groups = {table[pid].group for pid in apart & table.keys()} | {0, 1, os.getpid()}
    holders = holding(log) & table.keys()
    targets = set()
    for pid in holders - apart:
        if table[pid].group not in groups:
            targets.add(-table[pid].group)
            continue
        # Started from the notebook without a group of its own: end its branch alone.
        while table[pid].parent in table.keys() - apart:
            pid = table[pid].parent
        targets |= family(pid, table)
    if not targets and holders:
        raise Refused("The notebook itself writes this log. Stop the cell instead.")
    if not targets:
        raise Refused("That is not running any more.")
    return targets


def family(pid, table):
    found = {pid}
    while more := {p for p, one in table.items() if one.parent in found} - found:
        found |= more
    return found


def end(targets):
    """SIGTERM, then SIGKILL for what is left. True when everything is gone."""
    for number, patience in ((signal.SIGTERM, STOP_S), (signal.SIGKILL, 2)):
        for target in targets:
            with contextlib.suppress(ProcessLookupError):
                os.kill(target, number)
        until = time.monotonic() + patience
        while (targets := living(targets)) and time.monotonic() < until:
            time.sleep(0.1)
        if not targets:
            return True
    return False


def living(targets):
    table = processes()
    groups = {one.group for one in table.values()}
    return {target for target in targets if target in table or -target in groups}


def exit_code(code):
    """As a shell says it: 143 for a command ended by signal 15."""
    return code if code >= 0 else 128 - code


class Refused(Exception):
    """A request not done, and why in words for the person."""


class Output:
    """The end of what a command prints, read for as long as anything holds the pipe."""

    def __init__(self, pipe):
        self.pipe = pipe
        self.kept = bytearray()
        self.count = 0
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()

    def _read(self):
        keep = 4 * KEPT_CHARS  # a character is at most 4 bytes
        while chunk := self.pipe.read(PIPE_BYTES):
            self.kept += chunk
            self.count += len(chunk)
            if len(self.kept) > 2 * keep:
                del self.kept[:-keep]
            if len(chunk) == PIPE_BYTES:
                time.sleep(0.001)  # a command that prints without end must not take a core here

    def text(self, is_last):
        # a character cut in half at the end waits for the next part
        decoder = codecs.getincrementaldecoder("utf-8")("replace")
        return decoder.decode(bytes(self.kept), is_last)[-KEPT_CHARS:]


class Box:
    """The request box. One thread looks for requests; each then runs on its own."""

    def __init__(self, root, folder):
        self.root = Path(os.path.realpath(root))
        self.folder = Path(folder)
        self.inbox = self.folder / "in"
        self.outbox = self.folder / "out"
        self.seen = set()
        self.shells = {}  # request id -> its process, None until it has started

    def open(self):
        for side in (self.inbox, self.outbox):
            side.mkdir(parents=True, exist_ok=True)
        for path in self.outbox.glob("*.json"):  # left open by a watcher that was ended
            with contextlib.suppress(OSError, ValueError):
                reply = json.loads(path.read_text())
                if not reply["isLast"]:
                    error = "The pane's helper on the machine restarted while this ran."
                    self._write(path.stem, {**reply, "isLast": True, "isOk": False, "error": error})

    def run(self):
        swept = time.monotonic()
        while True:
            with contextlib.suppress(Exception):  # never die; look again
                self.scan()
                if time.monotonic() - swept > 60:
                    swept = time.monotonic()
                    self.sweep()
            time.sleep(LOOK_S)

    def scan(self):
        found = []
        for path in self.inbox.glob("*.json"):
            if path.stem not in self.seen and REQUEST_ID.fullmatch(path.stem):
                with contextlib.suppress(OSError):
                    found.append((path.stat().st_mtime, path))
        for changed, path in sorted(found):
            self._take(path, time.time() - changed)

    def _take(self, path, age):
        name = path.stem
        request = None
        with contextlib.suppress(OSError, ValueError):
            request = json.loads(path.read_bytes())
        if request is None and age < HALF_S:
            return
        # The file stays until it is swept, so one sent twice is still seen to be the same.
        self.seen.add(name)
        if (self.outbox / path.name).exists():  # an earlier watcher took it
            return
        if age > STALE_S:
            self._write(name, refusal("The machine got this too late to do it. Try again."))
        elif not isinstance(request, dict):
            self._write(name, refusal("The request arrived broken. Try again."))
        else:
            if request.get("do") == "shell":
                self.shells[name] = None
            threading.Thread(target=self._answer, args=(name, request), daemon=True).start()

    def sweep(self):
        for path in [*self.inbox.iterdir(), *self.outbox.iterdir()]:
            with contextlib.suppress(OSError):
                if time.time() - path.stat().st_mtime > KEPT_S:
                    path.unlink()

    def _write(self, name, reply):
        with contextlib.suppress(OSError):
            write_file(self.outbox / f"{name}.json", json.dumps(reply))

    def _answer(self, name, request):
        try:
            reply = {"isLast": True, "isOk": True, **self._do(name, request)}
        except Refused as why:
            reply = refusal(str(why))
        except OSError as error:
            reply = refusal(f"The machine said: {error.strerror or error}.")
        except Exception:  # noqa: BLE001 - any odd request still gets an answer
            reply = refusal("The machine did not understand this request.")
        self._write(name, reply)

    def _do(self, name, request):
        match request["do"]:
            case "list":
                return {"entries": list_folder(request["path"])}
            case "shell":
                return self._shell(name, request["command"], request["cwd"])
            case "interrupt":
                return self._interrupt()
            case "stop":
                return self._stop(request["target"])
            case "delete":
                return self._delete(request["path"])
            case "mkdir":
                os.makedirs(request["path"])
                return {}
        raise Refused("The machine does not know how to do this.")

    def _shell(self, name, command, cwd):
        note = self.outbox / f"{name}.cwd"  # the shell writes the folder it ended in here
        try:
            self._write(name, {"isLast": False, "isOk": True, "output": ""})  # taken
            if not os.path.isdir(cwd):
                raise Refused(f"There is no folder {cwd}.")
            trap = shlex.quote(f"pwd > {shlex.quote(note.as_posix())}")
            process = subprocess.Popen(
                [BASH, "-c", f"trap {trap} EXIT; {command}"],
                cwd=cwd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                bufsize=0,
                start_new_session=True,
            )
            self.shells[name] = process
            output = Output(process.stdout)
            self._follow(name, process, output)
            with contextlib.suppress(OSError):
                cwd = note.read_text(encoding="utf-8").removesuffix("\n") or cwd
            code = exit_code(process.returncode)
            return {"isOk": code == 0, "output": output.text(True), "exitCode": code, "cwd": cwd}
        finally:
            self.shells.pop(name, None)
            with contextlib.suppress(OSError):
                note.unlink()

    def _follow(self, name, process, output):
        shown, wrote, beat = 0, time.monotonic(), 0
        while True:
            with contextlib.suppress(subprocess.TimeoutExpired):
                process.wait(PART_S)
                break
            if output.count != shown or time.monotonic() - wrote >= BEAT_S:
                shown, wrote, beat = output.count, time.monotonic(), beat + 1
                part = {"isLast": False, "isOk": True, "output": output.text(False), "beat": beat}
                self._write(name, part)
        output.reader.join(DRAIN_S)

    def _interrupt(self):
        wanted = None
        with contextlib.suppress(OSError):
            wanted = (self.folder / "kernel").read_text()
        pid = kernel(wanted)
        if pid is None:
            raise Refused("The machine could not tell which notebook to stop. Restart it instead.")
        os.kill(pid, signal.SIGINT)
        return {}

    def _stop(self, target):
        while self.shells.get(target, False) is None:
            time.sleep(0.05)
        if process := self.shells.get(target):
            targets = {-process.pid}
        elif target != os.path.basename(target):
            raise Refused("That is not running any more.")
        else:
            targets = job_targets(os.path.realpath(self.root / f"{target}.log"))
        if not end(targets):
            raise Refused("It did not stop. Try again.")
        return {}

    def _delete(self, text):
        path = Path(text)
        if not path.is_absolute() or ".." in path.parts:
            raise Refused("Only things inside /content can be deleted here.")
        # Links on the way are resolved, the last name is not: a link itself is removed.
        target = Path(os.path.realpath(path.parent)) / path.name
        if self.root not in target.parents:
            raise Refused("Only things inside /content can be deleted here.")
        if target.is_relative_to(self.root / "drive"):
            raise Refused("Delete files on Drive in Drive itself.")
        if target.is_relative_to(self.root / self.folder.name):
            raise Refused("The pane needs this folder.")
        if target.is_symlink() or not target.is_dir():
            target.unlink()
        elif has_mount(target):
            raise Refused("Another drive is connected inside this folder. Disconnect it first.")
        else:
            shutil.rmtree(target)
        return {}


def refusal(why):
    return {"isLast": True, "isOk": False, "error": why}


def list_folder(path):
    entries = []
    with os.scandir(path) as found:
        for entry in found:
            is_folder, size, changed = False, None, None
            with contextlib.suppress(OSError):  # a link to nothing
                is_folder = entry.is_dir()
                stat = entry.stat()
                size, changed = None if is_folder else stat.st_size, stat.st_mtime
            entries.append(
                {"name": entry.name, "isFolder": is_folder, "size": size, "changed": changed}
            )
    return entries


def has_mount(folder):
    try:
        lines = read_proc("self/mounts").splitlines()
    except OSError:
        return False
    points = [Path(line.split()[1].replace("\\040", " ")) for line in lines]
    return any(point.is_relative_to(folder) for point in points)


def lock(path):
    """The held lock file, or None when another process has it."""
    import fcntl  # Linux only

    handle = open(path, "a")  # noqa: SIM115 - stays open for the life of the process
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        handle.close()
        return None
    return handle


def take_over(folder):
    """The lock, once a watcher of another version is ended. None when this start is not needed."""
    path = folder / "lock"
    held = lock(path)
    if held is None:
        old = holding(os.path.realpath(path))
        if path.read_text() in {f"{VERSION} {pid}" for pid in old}:
            return None
        turn = lock(folder / "lock.next")  # one at a time, or two starts would end each other
        if turn is None:
            return None
        with turn:
            end(old)
            held = lock(path)
    if held:
        held.truncate(0)
        held.write(f"{VERSION} {os.getpid()}")
        held.flush()
    return held


def is_ours(held, path):
    """False once the folder was deleted: a new watcher can then start, and two must not run."""
    with contextlib.suppress(OSError):
        return os.path.samestat(os.fstat(held.fileno()), os.stat(path))
    return False


def write_file(path, text):
    """Whole or not at all."""
    temp = path.with_suffix(f".{os.getpid()}.tmp")
    temp.write_text(text, encoding="utf-8")
    os.replace(temp, path)


def main(argv=None):
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--once", action="store_true", help="one pass, print it, exit")
    args.add_argument("--root", default="/content")
    options = args.parse_args(argv)
    watcher = Watcher(options.root)
    folder = watcher.root / ".colab-watch"
    folder.mkdir(parents=True, exist_ok=True)
    if options.once:
        text = json.dumps(watcher.tick())
        write_file(folder / "status.json", text)
        print(text)
        return 0
    held = take_over(folder)
    if held is None:
        return 0
    os.environ["PYTHONUNBUFFERED"] = "1"  # a Python script in the terminal prints as it goes
    box = Box(options.root, folder)
    box.open()
    threading.Thread(target=box.run, daemon=True).start()
    while is_ours(held, folder / "lock"):
        due = time.monotonic() + INTERVAL_S
        with contextlib.suppress(Exception):  # never die; try again next tick
            write_file(folder / "status.json", json.dumps(watcher.tick()))
        time.sleep(max(0, due - time.monotonic()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
