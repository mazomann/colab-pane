"""Moves files for the pane through the colab CLI's own code. Runs on this PC, in the CLI's Python.

In, a line each: {"id", "do": "get" or "put", "machine", "remote", "local"}.
Out, a line each, in any order: {"id", "ok"}, and "why" when not ok: "missing" or "failed".
On "failed" the pane runs the plain `colab` command, which also renews an old session.
It says nothing else, so no token, link or machine id leaves it, and it never signs in.
It ends when its input closes.
"""

import json
import os
import sys
import threading
from datetime import UTC, datetime, timedelta

MARGIN = timedelta(minutes=1)


def main():
    answers = sys.stdout
    sys.stdin.reconfigure(encoding="utf-8")
    # The CLI's code may print, and what it prints may hold a link.
    sys.stdout = sys.stderr = open(os.devnull, "w")  # noqa: SIM115 - open to the end
    from colab_cli.contents import ContentsClient
    from colab_cli.state import StateStore

    store = StateStore()
    reading, writing = threading.Lock(), threading.Lock()

    def move(request):
        """None when done, else why not."""
        with reading:
            session = store.get(request["machine"])
        expires = session.token_expires_at
        if expires and expires - datetime.now(UTC) < MARGIN:
            return "failed"
        client = ContentsClient(session)
        if request["do"] == "put":
            client.upload(request["local"], request["remote"])
        elif request["do"] == "get":
            try:
                client.download(request["remote"], request["local"])
            except FileNotFoundError:
                return "missing"
        else:
            return "failed"
        return None

    def answer(request):
        try:
            why = move(request)
        except (Exception, SystemExit):  # noqa: BLE001 - the CLI's code may raise or exit anyhow
            why = "failed"
        reply = {"id": request["id"], "ok": True}
        if why:
            reply = {"id": request["id"], "ok": False, "why": why}
        with writing:
            answers.write(json.dumps(reply) + "\n")
            answers.flush()

    for line in sys.stdin:
        try:
            request = json.loads(line)
        except ValueError:
            continue
        if isinstance(request, dict) and "id" in request:
            threading.Thread(target=answer, args=(request,), daemon=True).start()
    os._exit(0)  # at once, a transfer in the middle or not


if __name__ == "__main__":
    main()
