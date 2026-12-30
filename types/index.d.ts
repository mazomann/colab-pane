/** A job in status.json, as remote/watch.py writes it. Unknown numbers are null. */
export type Job = {
  name: string
  state: 'running' | 'done' | 'failed' | 'ended'
  kind: 'build' | 'tests' | 'other'
  started: number
  updated: number
  done: number | null
  total: number | null
  passed: number | null
  failed: number | null
  skipped: number | null
  failures: string[]
  now: string | null
  tail: string[]
  /** One letter per finished test, oldest first: p, f or s. At most 4000; empty when not tests. */
  outcomes: string
}

/** One status.json. `t` and the job times are the machine's clock, in seconds. */
export type Reading = {
  t: number
  up_s: number
  gpu: { name: string; util: number; mem_used_mb: number; mem_total_mb: number } | null
  cpu: { util: number }
  ram: { used_mb: number; total_mb: number }
  disk: { used_gb: number; total_gb: number }
  /** The last 10 minutes, one number per 5 s, oldest first, 0 to 100. `gpu` lists are empty without one. */
  hist: { gpu: number[]; gpu_mem: number[]; cpu: number[]; ram: number[] }
  /** Newest activity first. */
  jobs: Job[]
}

/** A command in the chat that ran on Colab, drawn as a cell. Times are this PC's clock, in ms. */
export type ChatRun = { id: string; count: number; startedAt: number; endedAt: number | null }

export type Machine = {
  name: string
  hardware: string
  isBusy: boolean
  /** When someone's code last started there, this PC's clock, in ms. */
  lastRunAt: number | null
}

export type Usage = { balance: number; rate: number }

/** What the pane draws from. Every `...At` is this PC's clock, in ms. */
export type Watch = {
  cli: 'unasked' | 'ok' | 'missing' | 'signed-out'
  statusAt: number | null
  statusMisses: number
  machine: Machine | null
  /** Machines that are on besides the one shown. */
  others: number
  goneAt: number | null
  /** The last moment something is known to have run on the machine. */
  activeAt: number | null
  reading: Reading | null
  /** When `reading.t` last moved. */
  movedAt: number | null
  readMisses: number
  usage: Usage | null
}

/** When each command was last tried, and until when one may still be running. */
export type Plan = {
  statusAt: number | null
  usageAt: number | null
  readAt: number | null
  startAt: number | null
  heldUntil: number
}

export type Tab = 'now' | 'notebook' | 'files' | 'terminal' | 'machine'

/** One thing the person started with a button that is still going, or how it ended. */
export type Action = {
  id: string
  /** What the person pressed, in words: `Starting a T4`. */
  label: string
  state: 'running' | 'done' | 'failed'
  /** Plain words on how it ended, never raw output. */
  note: string | null
  startedAt: number
}

export type CellOutput =
  | { kind: 'text'; text: string }
  | { kind: 'error'; text: string }
  /** A picture on this PC, already saved as a PNG. */
  | { kind: 'image'; path: string }

export type Cell = {
  id: string
  type: 'code' | 'markdown'
  source: string
  state: 'idle' | 'queued' | 'running' | 'ok' | 'failed' | 'stopped'
  /** The order it ran in on this machine, as Colab's `[3]`; null before it ran. */
  count: number | null
  seconds: number | null
  outputs: CellOutput[]
}

export type Notebook = {
  /** Where it is saved on this PC. */
  path: string | null
  cells: Cell[]
  isDirty: boolean
  /** The markdown cell being edited, if any. */
  editing: string | null
}

export type RemoteFile = { name: string; isFolder: boolean; size: number | null; changed: number | null }

export type Files = {
  /** The folder on show, absolute on the machine. */
  folder: string
  entries: RemoteFile[] | null
  /** The file open in the panel. `text` is null for a picture. */
  open: { path: string; text: string | null; image: string | null; isDirty: boolean } | null
  /** The path that a pressed Delete waits to be confirmed for. */
  deleting: string | null
  note: string | null
}

export type TerminalRun = {
  id: string
  command: string
  output: string
  state: 'running' | 'done' | 'failed' | 'stopped'
  exitCode: number | null
}

export type Terminal = { folder: string; runs: TerminalRun[] }

/** The machine-type picker, and what a pressed button waits to be confirmed. */
export type Controls = {
  tab: Tab
  pick: string
  isHighMemory: boolean
  confirming: 'stop' | 'restart' | 'change' | null
}

declare module 'claude-code' {
  interface PluginState {
    'colab-pane': {
      watch: Shaped<Watch>
      plan: Shaped<Plan>
      isLogOpen: Shaped<boolean>
      controls: Shaped<Controls>
      actions: Shaped<Action[]>
      notebook: Shaped<Notebook>
      files: Shaped<Files>
      terminal: Shaped<Terminal>
      runs: Shaped<ChatRun[]>
      openedRun: Shaped<string | null>
    }
  }
}
