# colab-pane

Google Colab as a pane beside the chat, in the look of Colab's own page. Start and stop machines, run notebook cells, browse and edit files, use a terminal, install packages, and watch builds and tests live.

**Unofficial.** Not made by, connected to or endorsed by Google.

## Install

It runs on Windows, in the Claude desktop app and in the terminal. It needs [Google's `colab` command line tool](https://github.com/googlecolab/google-colab-cli), installed with `uv tool install google-colab-cli` and signed in.

In the desktop app: click **+** next to the message box, then **Plugins**, **Add marketplace** with `mazomann/colab-pane`, then **Add plugin**.

In a terminal session, then `y` and a scope:

```
/plugin install colab-pane --marketplace mazomann/colab-pane
```

From a shell:

```
claude plugin install colab-pane --marketplace mazomann/colab-pane
```

Type `/colab` to open the pane.

## What it does

In the chat itself:

- **A strip above the message box** while a machine is on: what runs, how far it is, and Stop.
- **Cells:** a command Claude runs on Colab is drawn as a notebook cell with its output, and the newest shows its job live. The three dots show the full command.
- **Messages** when a machine turns on, at a job's first failure, when it ends, and when the machine goes away.
- **Right-click** on code: Run on Colab, or add it to the notebook.
- **The app's look** follows Colab. `/colab look off` takes it away.

Commands: `/colab start T4`, `/colab stop`, `/colab run <code>`, `/colab look on`, `/colab look off`.

The page has a header with menus, a toolbar, a rail of tabs at the left, and a bottom bar that says what runs now. Tools > Site theme switches between dark and light.

- **Notebook:** opens first. Cells that run on the machine, `.ipynb` files opened from and saved to this PC. Work is saved every 30 seconds in `colab-notebooks` in your user folder.
- **Monitor:** the running job, a square per test, charts of the last 10 minutes, the log. A job shows up when it writes to a `.log` file directly in `/content`.
- **Files** and **Terminal:** work while a cell runs.
- **Machine:** type, restart, packages, variables, Google Drive, saving the session. The arrow at the right of the toolbar opens it.

To stop the machine: Runtime > Disconnect and delete runtime, or **Stop machine** on the Machine tab.

## How it works

The colab tool keeps one connection per machine, so the pane and Claude take turns running Python there (`hooks/kernel.ts`).

`remote/watch.py` runs on the machine and answers the pane. Raise its `VERSION` with every change. `remote/bridge.py` runs on this PC and moves files through the CLI's own code.

## License

MIT, in `LICENSE`. The letters, the icons and the color tool are by others: see `THIRD-PARTY.md`.
