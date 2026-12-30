// The notebook as plain data: what its buttons change, and how a run's text becomes outputs.
import type { Cell, CellOutput, Notebook } from '../types'

/** The most characters of output kept of one cell. */
export const LIMIT = 60_000
// Head, tail and the note between them stay under the limit together.
const HALF = 29_950

const inCell = (id: string, change: (cell: Cell) => Cell) => (cell: Cell) =>
  cell.id === id ? change(cell) : cell

export const patched = (book: Notebook, id: string, fields: Partial<Cell>): Notebook => ({
  ...book,
  isDirty: true,
  cells: book.cells.map(inCell(id, cell => ({ ...cell, ...fields }))),
})

export const newCell = (type: Cell['type'], id: string, source = ''): Cell => ({
  id,
  type,
  source,
  state: 'idle',
  count: null,
  seconds: null,
  outputs: [],
})

/** Adds an empty cell below `below`, or at the end when that is null. */
export function addCell(book: Notebook, below: string | null, type: Cell['type'], id: string): Notebook {
  const at = below === null ? book.cells.length : book.cells.findIndex(cell => cell.id === below) + 1

  return {
    ...book,
    isDirty: true,
    cells: book.cells.toSpliced(at, 0, newCell(type, id)),
    editing: type === 'markdown' ? id : book.editing,
  }
}

export function moved(book: Notebook, id: string, by: -1 | 1): Notebook {
  const from = book.cells.findIndex(cell => cell.id === id)
  const cell = book.cells[from]
  const to = from + by
  if (!cell || to < 0 || to >= book.cells.length) return book

  return { ...book, isDirty: true, cells: book.cells.toSpliced(from, 1).toSpliced(to, 0, cell) }
}

export const removed = (book: Notebook, id: string): Notebook => ({
  ...book,
  isDirty: true,
  cells: book.cells.filter(cell => cell.id !== id),
  editing: book.editing === id ? null : book.editing,
})

export const cleared = (book: Notebook): Notebook => ({
  ...book,
  isDirty: true,
  cells: book.cells.map(cell =>
    cell.state === 'running'
      ? cell
      : {
          ...cell,
          state: cell.state === 'queued' ? 'queued' : 'idle',
          count: null,
          seconds: null,
          outputs: [],
        },
  ),
})

/** Cells that waited for their turn wait no more. */
export const unqueued = (book: Notebook): Notebook => ({
  ...book,
  cells: book.cells.map(cell => (cell.state === 'queued' ? { ...cell, state: 'idle' } : cell)),
})

/** After a reload no run is attached to this copy of the mod any more. */
export const wakened = (book: Notebook): Notebook => ({
  ...book,
  cells: unqueued(book).cells.map(cell =>
    cell.state === 'running' ? { ...cell, state: 'stopped' } : cell,
  ),
})

export const nextCount = (book: Notebook) =>
  Math.max(0, ...book.cells.map(cell => cell.count ?? 0)) + 1

export function took(seconds: number) {
  const whole = Math.round(seconds)
  if (whole < 60) return `${whole}s`
  if (whole < 3600) return `${Math.floor(whole / 60)}m ${whole % 60}s`

  return `${Math.floor(whole / 3600)}h ${Math.floor((whole % 3600) / 60)}m`
}

/** Whether the code moves to another folder, which later cells then expect to be in. */
export const movesFolder = (source: string) =>
  /^\s*%(cd|pushd|popd)\b|\bchdir\s*\(/m.test(source)

/**
 * `colab exec` goes back to /content before every run, so `%cd` would last one cell alone. This
 * has the kernel undo that step, once per kernel, and leaves no name behind.
 */
export const KEEP_FOLDER = `def _colab_pane(shell, os):
    kept = [os.getcwd()]
    def after(result):
        code = getattr(result.info, 'raw_cell', '') or ''
        try:
            if code.startswith('import os') and code.rstrip().endswith("os.chdir('/content')"):
                os.chdir(kept[0])
            else:
                kept[0] = os.getcwd()
        except OSError:
            pass
    after.is_colab_pane = True
    known = shell.events.callbacks['post_run_cell']
    if not any(getattr(one, 'is_colab_pane', False) for one in known):
        shell.events.register('post_run_cell', after)
_colab_pane(get_ipython(), __import__('os'))
del _colab_pane
`

/** Outputs in order, text beside text joined, the middle of what is too long left out. */
class Kept {
  #head: CellOutput[] = []
  #headSize = 0
  #tail: CellOutput[] = []
  #tailSize = 0
  #gone = 0

  add(output: CellOutput) {
    if (output.kind === 'image') {
      join(this.#tail.length > 0 ? this.#tail : this.#head, output)

      return
    }
    const room = this.#tail.length > 0 ? 0 : HALF - this.#headSize
    const [first, rest] = [output.text.slice(0, room), output.text.slice(room)]
    if (first !== '') join(this.#head, { ...output, text: first })
    if (rest !== '') join(this.#tail, { ...output, text: rest })
    this.#headSize += first.length
    this.#tailSize += rest.length
    if (this.#tailSize > LIMIT - HALF) this.#trim()
  }

  #trim() {
    while (this.#tailSize > HALF) {
      const at = this.#tail.findIndex(one => one.kind !== 'image')
      const one = this.#tail[at]
      if (!one || one.kind === 'image') return
      const cut = Math.min(this.#tailSize - HALF, one.text.length)
      if (cut === one.text.length) this.#tail.splice(at, 1)
      else this.#tail[at] = { ...one, text: one.text.slice(cut) }
      this.#tailSize -= cut
      this.#gone += cut
    }
  }

  list(): CellOutput[] {
    if (this.#gone > 0) this.#trim()
    const all: CellOutput[] = [...this.#head]
    if (this.#gone > 0) {
      const count = this.#gone.toLocaleString('en-US')
      join(all, { kind: 'text', text: `\n[${count} characters left out here]\n` })
    }
    for (const one of this.#tail) join(all, one)

    return all
  }

  replace(from: string, to: CellOutput) {
    const swap = (one: CellOutput) => (one.kind === 'image' && one.path === from ? to : one)
    this.#head = this.#head.map(swap)
    this.#tail = this.#tail.map(swap)
  }

  /** Takes the end of the last text off when it matches. */
  strip(end: RegExp) {
    const list = this.#tail.length > 0 ? this.#tail : this.#head
    const last = list.at(-1)
    if (last?.kind !== 'text') return
    const text = last.text.replace(end, '')
    if (list === this.#tail) this.#tailSize -= last.text.length - text.length
    else this.#headSize -= last.text.length - text.length
    if (text === '') list.pop()
    else list[list.length - 1] = { kind: 'text', text }
  }

  copy() {
    const twin = new Kept()
    twin.#head = [...this.#head]
    twin.#headSize = this.#headSize
    twin.#tail = [...this.#tail]
    twin.#tailSize = this.#tailSize
    twin.#gone = this.#gone

    return twin
  }
}

function join(list: CellOutput[], output: CellOutput) {
  const last = list.at(-1)
  if (last?.kind === 'text' && output.kind === 'text') {
    list[list.length - 1] = { kind: 'text', text: last.text + output.text }
  } else {
    list.push(output)
  }
}

/** The same outputs under the limit. */
export function capped(outputs: readonly CellOutput[]) {
  const kept = new Kept()
  for (const one of outputs) kept.add(one)

  return kept.list()
}

const ERASES_LINE = /\r\x1b\[[02]?K|\x1b\[2K/g
const ESCAPES = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g
const CUT_ESCAPE = /\x1b[^a-zA-Z]*$/
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f]/g

/** One line as a terminal shows it once its overwriting is done, and where its cursor stands. */
function settle(raw: string) {
  const text = raw.replace(ERASES_LINE, '\f').replace(ESCAPES, '').replace(CUT_ESCAPE, '')
  if (!/[\r\b\f]/.test(text)) return { line: text.replace(CONTROLS, ''), at: null }
  const cells: string[] = []
  let at = 0
  for (const one of text) {
    if (one === '\r') at = 0
    else if (one === '\b') at = Math.max(0, at - 1)
    else if (one === '\f') at = cells.length = 0
    else cells[at++] = one
  }
  const line = cells.join('')

  return { line: line.replace(CONTROLS, ''), at }
}

/** Text of a finished output, as a terminal would show it. */
export const plain = (text: string) =>
  text
    .split('\n')
    .map(line => settle(line.replace(/\r+$/, '')).line)
    .join('\n')

/** A growing progress line keeps what it shows, not everything it ever showed. */
function shortened(raw: string) {
  if (raw.length < 2_000 || !raw.includes('\r')) return raw
  const pending = CUT_ESCAPE.exec(raw)?.[0] ?? ''
  const { line, at } = settle(raw)

  return `${line}\r${line.slice(0, at ?? line.length)}${pending}`
}

const RULER = /^-{20,}/
const HEADER = 'Traceback (most recent call last)'
const CHAINED =
  /(?:During handling of the above exception, another exception occurred|The above exception was the direct cause of the following exception):\s*$/

/** A traceback for reading in a narrow pane: no ruler, no padding in its first line. */
export const errorText = (text: string) =>
  text
    .split('\n')
    .filter(line => !/^-{20,}$/.test(line))
    .map(line => (line.endsWith(HEADER) ? line.replace(/ {2,}/, '  ') : line))
    .join('\n')
    .trimEnd()

function tracebackStart(text: string) {
  const last = (pattern: RegExp, before = text.length) =>
    [...text.slice(0, before).matchAll(pattern)].at(-1)?.index ?? -1
  const start = (before?: number) => {
    const ruled = last(/^-{20,}$/gm, before)

    return ruled >= 0 ? ruled : last(/^.*Traceback \(most recent call last\):?$/gm, before)
  }
  let at = start()
  while (at > 0 && CHAINED.test(text.slice(0, at))) {
    const earlier = start(at)
    if (earlier < 0) break
    at = earlier
  }

  return at >= 0 ? at : last(/^ *(?:File|Cell In)\b.*, line \d+.*$/gm)
}

/** How the lines begin that are not the code's own words; one half written is not shown yet. */
const OWN_LINES = ['[colab] ', '[Image saved to: ', HEADER, '\u256d']

const SHORT = { lines: 20, characters: 1_500 }

/** The end of a long output, which says how it went, and how many lines it has in all. */
export function glimpse(text: string) {
  const lines = text.trimEnd().split('\n')
  const end = lines.slice(-SHORT.lines).join('\n')

  return {
    text: end.slice(-SHORT.characters),
    isCut: lines.length > SHORT.lines || end.length > SHORT.characters,
    lines: lines.length,
  }
}

type Stream = 'stdout' | 'stderr'

const LOST = 'The link to the machine broke before this finished. Press Run to try again.'
const NOT_RUN = 'It did not run. Check that the machine is on, then press Run.'

/** What one run of a cell has shown so far. */
export class Screen {
  #tails: Record<Stream, string> = { stdout: '', stderr: '' }
  #kept = new Kept()
  #isPicture: (path: string) => boolean
  /** A traceback's first line, until the next one tells whose it is. */
  #held: string | null = null
  /** The command itself failed: what it says from here on can hold its link and token. */
  #isPrivate = false
  #hasOwnLines = false

  constructor(isPicture: (path: string) => boolean) {
    this.#isPicture = isPicture
  }

  write(stream: Stream, text: string) {
    const raw = this.#tails[stream] + text
    const cut = raw.lastIndexOf('\n') + 1
    if (cut > 0) {
      for (const line of raw.slice(0, cut - 1).split('\n')) this.#line(stream, line, '\n')
    }
    this.#tails[stream] = shortened(raw.slice(cut))
  }

  #line(stream: Stream, raw: string, end: string) {
    const { line } = settle(raw.replace(/\r+$/, ''))
    if (line.startsWith('[colab] ')) {
      this.#hasOwnLines = true

      return
    }
    if (stream === 'stderr') return this.#errorLine(line, end)
    const path = /^\[Image saved to: (.+)\]$/.exec(line)?.[1]
    if (path === undefined || !this.#isPicture(path)) return this.#text(line + end)
    // Its caption stands above it: the figure's name, then an empty line.
    this.#kept.strip(/\n$/)
    this.#kept.strip(/(?<=^|\n)<(?:Figure size|PIL\.|IPython\.core\.display\.Image)[^\n]*\n?$/)
    this.#kept.add({ kind: 'image', path })
  }

  #errorLine(line: string, end: string) {
    if (this.#isPrivate) return
    if (line.startsWith('\u256d') && line.includes('Traceback')) {
      this.#isPrivate = true

      return
    }
    if (this.#held !== null) {
      const held = this.#held
      this.#held = null
      // The machine runs Linux: a path of this PC means the command's own fault.
      if (/File "[A-Za-z]:[\\/]/.test(line)) {
        this.#isPrivate = true

        return
      }
      this.#text(held)
    }
    if (line === `${HEADER}:`) {
      this.#held = line + end

      return
    }
    // The command writes the parts of a kernel's traceback with nothing between them.
    const apart = line
      .replace(/^(-{20,})(?=[^-\s])/, '$1\n')
      .replace(/(Traceback \(most recent call last\))(?=[^:\s])/, '$1\n')
    this.#text(apart + end)
  }

  #text(text: string) {
    this.#kept.add({ kind: 'text', text })
  }

  /** Everything so far, a line still being written included. */
  outputs(): CellOutput[] {
    const now = this.#kept.copy()
    for (const stream of ['stdout', 'stderr'] as const) {
      const { line } = settle(this.#tails[stream].replace(/\r+$/, ''))
      const isTold = !OWN_LINES.some(own => line.startsWith(own) || own.startsWith(line))
      const isFault = stream === 'stderr' && (this.#isPrivate || this.#held !== null)
      if (isTold && !isFault) now.add({ kind: 'text', text: line })
    }

    return now.list()
  }

  replacePicture(from: string, to: CellOutput) {
    this.#kept.replace(from, to)
  }

  /** The run is over: its last line counts, and a failure's traceback becomes the error. */
  end(exitCode: number | null, isStopped: boolean) {
    for (const stream of ['stdout', 'stderr'] as const) {
      if (this.#tails[stream] !== '') this.#line(stream, this.#tails[stream], '')
      this.#tails[stream] = ''
    }
    if (this.#held !== null) this.#text(this.#held)
    this.#held = null
    if (exitCode === 0) return

    const outputs = this.#kept.list()
    const at = outputs.findLastIndex(one => one.kind === 'text')
    const last = outputs[at]
    const start = last?.kind === 'text' ? tracebackStart(last.text) : -1
    let error: string | null = null
    if (last?.kind === 'text' && start >= 0) {
      error = errorText(last.text.slice(start))
      const before = last.text.slice(0, start)
      outputs.splice(at, 1, ...(before === '' ? [] : [{ kind: 'text' as const, text: before }]))
    }
    this.#kept = new Kept()
    for (const one of outputs) this.#kept.add(one)
    if (isStopped) return
    if (this.#isPrivate) error = LOST
    else if (exitCode === null) error ??= 'It was cut off before it finished.'
    else error ??= this.#hasOwnLines ? NOT_RUN : `It ended with exit code ${exitCode}.`
    this.#kept.add({ kind: 'error', text: error })
  }
}
