// What a command Claude ran on Colab looks like as a cell in the chat. Pure.
import type { ChatRun } from '../types'

const LINES = 6
const OUTPUT_LINES = 14
const VERBS = /(?:^|[\s"'\\/])colab(?:\.exe)?["']?\s+(new|exec|run|install|stop)\b/

/** The lines of a shell command that run something on Colab, as a notebook would show them. */
export function colabLines(command: string): string[] {
  return command
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2(?=\n|$)/g, '')
    .split(/\n|;|&&|\|\||\s&\s/)
    .filter(one => VERBS.test(one))
    .map(one => {
      const from = one.search(/(?:["']?[^\s"']*[\\/])?colab(?:\.exe)?["']?\s+(?:new|exec|run|install|stop)\b/)

      return `!${one
        .slice(from)
        .replace(/^\S*colab(?:\.exe)?["']?/, 'colab')
        .replace(/\s*(?:\d?>{1,2}|\|).*$/, '')
        .replace(/"[^"]*[\\/]([^"\\/]+)"|'[^']*[\\/]([^'\\/]+)'|[^\s"']*[\\/]([^\s"'\\/]+)/g, '$1$2$3')
        .trim()}`
    })
}

const isRecord = (one: unknown): one is Record<string, unknown> =>
  typeof one === 'object' && one !== null

/** The cell a tool call becomes, or null when it runs nothing on Colab. */
export function cellOf(tool: string, input: unknown): { title: string; code: string[] } | null {
  if ((tool !== 'Bash' && tool !== 'PowerShell') || !isRecord(input)) return null
  const { command, description } = input
  if (typeof command !== 'string') return null
  const lines = colabLines(command)
  if (lines.length === 0) return null

  return {
    title: typeof description === 'string' ? description : 'Runs on Colab',
    code: lines.length > LINES ? [...lines.slice(0, LINES - 1), `# and ${lines.length - LINES + 1} more`] : lines,
  }
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g

/** The end of what a call printed, and how many lines stand before it. */
export function outputOf(output: unknown): { lines: string[]; hidden: number } {
  const text =
    typeof output === 'string'
      ? output
      : isRecord(output)
        ? [output.stdout, output.stderr].filter(one => typeof one === 'string' && one !== '').join('\n')
        : ''
  const all = text
    .replace(ANSI, '')
    .split('\n')
    .map(line => line.split('\r').at(-1)!.trimEnd())
  while (all.length > 0 && all.at(-1) === '') all.pop()
  while (all.length > 0 && all[0] === '') all.shift()
  const hidden = Math.max(0, all.length - OUTPUT_LINES)

  return { lines: all.slice(hidden), hidden }
}

export const isInBackground = (output: unknown) =>
  isRecord(output) && typeof output.backgroundTaskId === 'string'

const MOST_RUNS = 60

export const started = (runs: ChatRun[], id: string, at: number): ChatRun[] =>
  [...runs.filter(one => one.id !== id), { id, count: (runs.at(-1)?.count ?? 0) + 1, startedAt: at, endedAt: null }].slice(
    -MOST_RUNS,
  )

export const ended = (runs: ChatRun[], id: string, at: number): ChatRun[] =>
  runs.map(one => (one.id === id ? { ...one, endedAt: at } : one))

/** Whether a tool call runs Python on a machine that is already on. */
export const takesPython = (input: unknown) =>
  isRecord(input) &&
  typeof input.command === 'string' &&
  colabLines(input.command).some(line => /^!colab (exec|install)\b/.test(line))
