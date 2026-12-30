// The Terminal tab apart from its drawing: what a run's answers make of it.
import { ROOT } from './core'
import type { Reply } from './link'
import type { Terminal, TerminalRun } from '../types'

export const FRESH_TERMINAL: Terminal = { folder: ROOT, runs: [] }
/** Together under the 100,000 characters the engine draws of one tab. */
export const OUTPUT_MAX = 30_000
export const OLD_OUTPUT_MAX = 3_000
export const RUNS_MAX = 20

/** Output as a screen would end up showing it: no colors, each line as last written over. */
export const clean = (text: string) =>
  text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]/g, '')
    .replace(/\r+\n/g, '\n')
    .replace(/\r+$/gm, '')
    .replace(/^.*\r/gm, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')

/** The end of a text, cut at a line where there is one. */
export function tail(text: string, room: number) {
  if (text.length <= room) return text
  const end = text.slice(-room)

  return `(earlier output left out)\n${end.slice(end.indexOf('\n') + 1)}`
}

const added = (output: string, text: string) =>
  output === '' ? text : `${output.replace(/\n$/, '')}\n${text}`

const change = (terminal: Terminal, id: string, to: (run: TerminalRun) => TerminalRun) => ({
  ...terminal,
  runs: terminal.runs.map(run => (run.id === id ? to(run) : run)),
})

export function started(terminal: Terminal, id: string, command: string): Terminal {
  const run: TerminalRun = { id, command, output: '', state: 'running', exitCode: null }
  const extra = terminal.runs.length + 1 - RUNS_MAX
  const oldest = terminal.runs.filter(one => one.state !== 'running').slice(0, Math.max(0, extra))

  return { ...terminal, runs: [...terminal.runs.filter(one => !oldest.includes(one)), run] }
}

/** `from` is the folder the command started in: only one that moved carries its folder over. */
export function answered(terminal: Terminal, id: string, from: string, reply: Reply): Terminal {
  const after = change(terminal, id, run => {
    const text = tail(clean(reply.output ?? ''), OUTPUT_MAX)
    const output = reply.error ? added(text, reply.error) : text
    if (!reply.isLast || run.state !== 'running') return { ...run, output }
    const exitCode = reply.exitCode ?? null

    return { ...run, output, exitCode, state: reply.isOk && exitCode === 0 ? 'done' : 'failed' }
  })
  if (reply.error === `There is no folder ${from}.`) return { ...after, folder: ROOT }
  const hasMoved = reply.isLast && reply.cwd !== undefined && reply.cwd !== from

  return hasMoved ? { ...after, folder: reply.cwd ?? from } : after
}

const say = (run: TerminalRun, state: TerminalRun['state'], text: string): TerminalRun => ({
  ...run,
  state,
  output: added(run.output, text),
})

const ifRunning = (to: (run: TerminalRun) => TerminalRun) => (run: TerminalRun) =>
  run.state === 'running' ? to(run) : run

export const unanswered = (terminal: Terminal, id: string, hasBegun: boolean) =>
  change(
    terminal,
    id,
    ifRunning(run =>
      say(
        run,
        'failed',
        hasBegun
          ? 'The machine stopped answering. This may still be running.'
          : 'The machine did not answer. Run it again.',
      ),
    ),
  )

export const stopped = (terminal: Terminal, id: string) =>
  change(
    terminal,
    id,
    ifRunning(run => ({ ...run, state: 'stopped' })),
  )

export const RELOADED = 'The pane restarted and no longer follows this. It may still be running.'
export const MACHINE_GONE = 'The machine went away.'

/** Ends every command that nothing listens to any more, saying `why`. */
export const lost = (terminal: Terminal, why: string): Terminal => ({
  ...terminal,
  runs: terminal.runs.map(ifRunning(run => say(run, 'stopped', why))),
})

export const cleared = (terminal: Terminal): Terminal => ({
  ...terminal,
  runs: terminal.runs.filter(run => run.state === 'running'),
})
