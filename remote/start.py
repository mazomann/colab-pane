"""Run with `colab exec -f`: starts the watcher detached from the kernel.

Safe to run again: a watcher of the same version stays, one of another version is replaced.
"""


def _start():
    import contextlib
    import os
    import subprocess
    import sys

    # The notebook kernel runs this, so its own command line names the kernel `interrupt` means.
    with contextlib.suppress(OSError, ValueError, IndexError):
        with open("/proc/self/cmdline") as line:
            words = line.read().split("\0")
        name = os.path.basename(words[words.index("-f") + 1])
        os.makedirs("/content/.colab-watch", exist_ok=True)
        with open("/content/.colab-watch/kernel", "w") as file:
            file.write(name)
    subprocess.Popen(
        [sys.executable, "/content/.colab-watch-watch.py"],
        start_new_session=True,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    print("watch started")


_start()
del _start  # this ran in the person's notebook: leave no names there
