// What the notebook's buttons do: running cells one at a time, and files on this PC.
// What takes `$` is a function declaration: past an import the loader follows it into nothing else.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { act, colab, colabStream, home, pickFiles, pickSave, tempFile } from './core'
import {
  cellsOf,
  emptyNotebook,
  forPerson,
  fromPython,
  joinNotebook,
  newId,
  parseNotebook,
  pictureName,
  picturesOf,
  toPython,
  written,
} from './ipynb'
import type { Raw } from './ipynb'
import { claim, release } from './kernel'
import { ask } from './link'
import {
  addCell,
  cleared,
  KEEP_FOLDER,
  moved,
  movesFolder,
  newCell,
  nextCount,
  patched,
  removed,
  Screen,
  unqueued,
  wakened,
} from './notebook-model'
import { getWatch } from './state'
import type { Cell, CellOutput, Notebook } from '../types'

const NOTHING: Notebook = { path: null, cells: [], isDirty: false, editing: null }
const notebook = atom({ plugin: 'colab-pane', key: 'notebook' } as const, NOTHING, {
  shape: 'notebook-1',
})

export async function getNotebook($: EngineInterface): Promise<Notebook> {
  return read($, notebook)
}

/** What is open in the drawing and may close at a reload; what must last is in `notebook`. */
export const view = {
  chosen: null as string | null,
  /** The cell whose whole output is shown. */
  whole: null as string | null,
  confirming: null as 'new' | 'open' | { delete: string } | null,
  isStopping: false,
}

export function show($: EngineInterface, change: Partial<typeof view>) {
  Object.assign(view, change)
  $.ui.invalidate('ui.render')
}

async function fail($: EngineInterface, label: string, note: string) {
  await act($, label, async () => ({ isOk: false, note }))
}

export const nameOf = (path: string) => path.split(/[\\/]/).at(-1) ?? path

// Typing

/** Text typed and not yet in the notebook. A field is always drawn with the newest text known. */
const drafts = new Map<string, string>()
let keeping: { cancel: () => void } | undefined

export const textIn = (cell: Cell) => drafts.get(cell.id) ?? cell.source

/** Kept once the person pauses: a redraw per key could put an older text back under the cursor. */
export function type($: EngineInterface, id: string, text: string) {
  drafts.set(id, text)
  view.chosen = id
  keeping?.cancel()
  keeping = $.clock.after(400, () => void keepDrafts($))
}

async function keepDrafts($: EngineInterface) {
  const taken = [...drafts]
  if (taken.length === 0) return
  await update($, notebook, book =>
    taken.reduce((now, [id, source]) => patched(now, id, { source }), book),
  )
  for (const [id, text] of taken) if (drafts.get(id) === text) drafts.delete(id)
}

/** Changes the notebook with everything typed already in it. */
async function change($: EngineInterface, how: (book: Notebook) => Notebook) {
  await keepDrafts($)
  await update($, notebook, how)
}

export async function add($: EngineInterface, below: string | null, type: Cell['type']) {
  const id = newId()
  view.chosen = id
  await change($, book => addCell(book, below, type, id))
}

/** Adds a code cell at the end with `source` in it, and answers its id. */
export async function addCode($: EngineInterface, source: string): Promise<string> {
  const id = newId()
  view.chosen = id
  await change($, book => patched(addCell(book, book.cells.at(-1)?.id ?? null, 'code', id), id, { source }))

  return id
}

export async function move($: EngineInterface, id: string, by: -1 | 1) {
  await change($, book => moved(book, id, by))
}

export async function edit($: EngineInterface, id: string | null) {
  await change($, book => ({ ...book, editing: id }))
}

export async function clearOutputs($: EngineInterface) {
  await change($, cleared)
}

/** Deletes an empty cell at once, and asks first about one that holds something. */
export async function askRemove($: EngineInterface, cell: Cell) {
  if (textIn(cell).trim() !== '') return show($, { confirming: { delete: cell.id } })
  await remove($, cell.id)
}

export async function remove($: EngineInterface, id: string) {
  view.confirming = null
  await change($, book => removed(book, id))
}

// Running

const queue: string[] = []
let isPumping = false
let running: { id: string; machine: string; isStopped: boolean } | null = null

export async function run($: EngineInterface, ids: readonly string[]) {
  await keepDrafts($)
  if (!(await getWatch($)).machine) {
    return fail($, 'Run', 'No machine is on. Press Start machine, then run it.')
  }
  const added = ids.filter(id => !queue.includes(id) && running?.id !== id)
  queue.push(...added)
  await update($, notebook, book => ({
    ...book,
    cells: book.cells.map(cell =>
      added.includes(cell.id) ? { ...cell, state: 'queued' as const } : cell,
    ),
  }))
  if (!isPumping) void pump($)
}

export async function runAll($: EngineInterface) {
  const { cells } = await read($, notebook)
  const isCode = (cell: Cell) => cell.type === 'code' && textIn(cell).trim() !== ''
  await run($, cells.filter(isCode).map(cell => cell.id))
}

/** Runs what waits, one after another. A cell that fails or is stopped ends the rest. */
async function pump($: EngineInterface) {
  isPumping = true
  try {
    while (queue.length > 0 && (await claim($, () => queue.length > 0))) {
      try {
        const id = queue.shift()
        if (id !== undefined && !(await runCell($, id))) await emptyQueue($)
      } finally {
        release()
      }
    }
  } finally {
    isPumping = false
  }
}

async function emptyQueue($: EngineInterface) {
  queue.length = 0
  await update($, notebook, unqueued)
}

export async function unqueue($: EngineInterface, id: string) {
  const at = queue.indexOf(id)
  if (at >= 0) queue.splice(at, 1)
  await update($, notebook, book => patched(book, id, { state: 'idle' }))
}

async function runCell($: EngineInterface, id: string): Promise<boolean> {
  await keepDrafts($)
  const cell = (await read($, notebook)).cells.find(one => one.id === id)
  if (!cell) return true
  const machine = (await getWatch($)).machine?.name
  if (machine === undefined || cell.source.trim() === '') {
    await update($, notebook, book => patched(book, id, { state: 'idle' }))

    return machine !== undefined
  }

  let count = 0
  await update($, notebook, book => {
    count = nextCount(book)

    return patched(book, id, { state: 'running', count, seconds: 0, outputs: [] })
  })
  const mine = { id, machine, isStopped: false }
  running = mine
  const startedAt = await $.clock.now()
  // The count tells this run from a later one of the same cell, after a reload too.
  const paint = (fields: Partial<Cell>) =>
    update($, notebook, book =>
      book.cells.some(one => one.id === id && one.count === count && one.state === 'running')
        ? patched(book, id, fields)
        : book,
    )

  const folder = ((await $.env.get('TEMP')) ?? '').replaceAll('\\', '/').toLowerCase()
  const screen = new Screen(path => isPicture(path, folder))
  let painted = ''
  const ticker = $.clock.every(500, async () => {
    const seconds = Math.floor(((await $.clock.now()) - startedAt) / 1000)
    // A picture not taken over yet is about to move.
    const outputs = screen
      .outputs()
      .filter(one => one.kind !== 'image' || !isPicture(one.path, folder))
    const now = JSON.stringify([seconds, outputs])
    if (now === painted) return
    painted = now
    await paint({ seconds, outputs })
  })

  let exitCode: number | null = null
  let fault: string | null = null
  try {
    if (movesFolder(cell.source)) await keepFolder($, machine)
    const file = await tempFile($, 'cell.py')
    await $.fs.write(file, cell.source)
    if (!mine.isStopped) {
      // Without --output-image: the command gives each picture its own file, where one path would
      // leave the last picture alone.
      const args = ['exec', '-s', machine, '-f', file, '--timeout', '0']
      exitCode = await colabStream($, args, async (text, stream) => {
        screen.write(stream, text)
        await takePictures($, screen, folder)
      })
    }
  } catch {
    fault = 'The colab command did not start. Check that it is installed, then press Run.'
  } finally {
    ticker.cancel()
  }
  const isStopped = mine.isStopped && exitCode !== 0
  if (fault === null) screen.end(exitCode, isStopped)
  await takePictures($, screen, folder)
  const outputs = screen.outputs()
  await paint({
    state: isStopped ? 'stopped' : exitCode === 0 ? 'ok' : 'failed',
    seconds: ((await $.clock.now()) - startedAt) / 1000,
    outputs: fault === null ? outputs : [...outputs, { kind: 'error', text: fault }],
  })
  running = null
  view.isStopping = false

  return exitCode === 0
}

async function keepFolder($: EngineInterface, machine: string) {
  const file = await tempFile($, 'folder.py')
  await $.fs.write(file, KEEP_FOLDER)
  await colab($, ['exec', '-s', machine, '-f', file, '--timeout', '30'])
}

export async function stop($: EngineInterface) {
  await emptyQueue($)
  const mine = running
  if (!mine || view.isStopping) return
  mine.isStopped = true
  show($, { isStopping: true })
  const reply = await ask($, mine.machine, { do: 'interrupt' }).catch(() => null)
  // Code can catch an interrupt and go on: then Stop can be pressed again.
  if (reply?.isOk && running === mine) await $.clock.sleep(5_000)
  if (running !== mine) return
  show($, { isStopping: false })
  if (reply?.isOk) return
  mine.isStopped = false
  await fail($, 'Stop', 'The machine did not answer. Press Stop again, or Restart under Machine.')
}

// Pictures

/** Whether a path is one the command made up for a picture: code could print any other. */
function isPicture(path: string, folder: string) {
  const at = path.replaceAll('\\', '/').lastIndexOf('/')

  return (
    path.slice(0, at).replaceAll('\\', '/').toLowerCase() === folder &&
    /^tmp\w+\.(?:png|jpeg)$/.test(path.slice(at + 1))
  )
}

async function takePictures($: EngineInterface, screen: Screen, folder: string) {
  for (const one of screen.outputs()) {
    if (one.kind !== 'image' || !isPicture(one.path, folder)) continue
    screen.replacePicture(
      one.path,
      await takePicture($, one.path).catch(
        (): CellOutput => ({ kind: 'text', text: '(The picture could not be read.)\n' }),
      ),
    )
  }
}

async function takePicture($: EngineInterface, path: string): Promise<CellOutput> {
  let from = path
  if (path.endsWith('.jpeg')) {
    from = `${path}.png`
    await toPng($, path, from)
    await $.fs.remove(path)
  }
  const pathOf = await picturePaths($)
  const to = pathOf(await bytesOf($, from))
  await $.fs.rename(from, to)

  return { kind: 'image', path: to }
}

async function picturePaths($: EngineInterface) {
  const start = await tempFile($, 'picture-')

  return (base64: string) => `${start}${pictureName(base64)}.png`
}

async function toPng($: EngineInterface, from: string, to: string) {
  const [source, target] = [from, to].map(path => `'${path.replaceAll("'", "''")}'`)
  const script = `Add-Type -AssemblyName System.Drawing
$picture = [Drawing.Image]::FromFile(${source})
$picture.Save(${target}, [Drawing.Imaging.ImageFormat]::Png)
$picture.Dispose()`
  await $.process.run(['powershell', '-NoProfile', '-Command', script])
}

// Files. One read or write through the engine is held to 4 MiB, less than a few pictures take.

const MOST = 3 * 1024 * 1024

/** A whole file in base64, whatever its size. */
export async function bytesOf($: EngineInterface, path: string) {
  const { size } = await $.fs.stat(path)
  const parts: string[] = []
  for (let offset = 0; offset < size; offset += MOST) {
    parts.push((await $.fs.read(path, { as: 'bytes', offset, length: MOST })).base64)
  }

  return parts.join('')
}

async function readText($: EngineInterface, path: string) {
  const text = atob(await bytesOf($, path))

  return new TextDecoder().decode(Uint8Array.from(text, one => one.charCodeAt(0)))
}

const textParts = (text: string) => {
  const parts: string[] = []
  for (let from = 0; from < text.length; ) {
    let to = Math.min(from + MOST / 3, text.length)
    // Two halves of one character stay together.
    if (to < text.length && /[\uD800-\uDBFF]/.test(text[to - 1] ?? '')) to--
    parts.push(text.slice(from, to))
    from = to
  }

  return parts
}

const byteParts = (base64: string) =>
  (base64.match(new RegExp(`.{1,${(MOST / 3) * 4}}`, 'g')) ?? []).map(part => ({ base64: part }))

async function writeParts(
  $: EngineInterface,
  path: string,
  parts: readonly (string | { base64: string })[],
) {
  const [first = '', ...rest] = parts
  if (rest.length === 0) return $.fs.write(path, first)
  const id = crypto.randomUUID()
  const [whole, piece] = [await tempFile($, `${id}-whole`), await tempFile($, `${id}-part`)]
  await $.fs.write(whole, first)
  for (const part of rest) {
    await $.fs.write(piece, part)
    const [to, from] = [whole, piece].map(one => one.replaceAll('/', '\\')) as [string, string]
    const ran = await $.process.run(['cmd', '/c', 'copy', '/b', '/y', to, '+', from, to])
    if (ran.exitCode !== 0) throw new Error('The file could not be put together.')
  }
  await $.fs.copy(whole, path)
  await $.fs.remove(whole)
  await $.fs.remove(piece)
}

/** The notebook as it was opened, beside what is drawn: see joinNotebook. */
async function openedPath($: EngineInterface) {
  return tempFile($, 'opened.ipynb')
}

async function documentOf($: EngineInterface, book: Notebook) {
  const raw = parseNotebook(await readText($, await openedPath($)).catch(() => ''))
  const pictures = new Map<string, string>()
  for (const output of book.cells.flatMap(cell => cell.outputs)) {
    if (output.kind !== 'image' || pictures.has(output.path)) continue
    const png = await bytesOf($, output.path).catch(() => null)
    if (png !== null) pictures.set(output.path, png)
  }

  return joinNotebook(raw ?? emptyNotebook(), book.cells, pictures, await picturePaths($))
}

async function putUp($: EngineInterface, raw: Raw, fields: Pick<Notebook, 'path' | 'isDirty'>) {
  const pathOf = await picturePaths($)
  await writeParts($, await openedPath($), textParts(written(raw)))
  for (const { base64, isJpeg } of picturesOf(raw)) {
    const path = pathOf(base64)
    if (await $.fs.exists(path)) continue
    await writeParts($, isJpeg ? `${path}.jpeg` : path, byteParts(base64))
    if (isJpeg) await toPng($, `${path}.jpeg`, path)
  }
  drafts.clear()
  Object.assign(view, { chosen: null, whole: null, confirming: null })
  await update($, notebook, () => ({ ...NOTHING, ...fields, cells: cellsOf(raw, pathOf) }))
}

const starter = () => {
  const raw: Raw = emptyNotebook()
  raw.cells.push({
    cell_type: 'code',
    id: newId(),
    metadata: {},
    execution_count: null,
    outputs: [],
    source: '',
  })

  return raw
}

/** What Save offers as a name while the notebook has no file. */
let stem = 'notebook'

const FILES = 'Notebooks and Python (*.ipynb;*.py)|*.ipynb;*.py'
let isPicking = false

/** One Windows box at a time, whatever is pressed while it is up. */
async function pick<T>(open: () => Promise<T>): Promise<T | undefined> {
  if (isPicking) return undefined
  isPicking = true

  return open().finally(() => (isPicking = false))
}

/** Asks before the notebook on show is replaced while it holds unsaved work. */
export async function askReplace($: EngineInterface, by: 'new' | 'open') {
  await keepDrafts($)
  if (running) return fail($, by === 'new' ? 'New' : 'Open', 'A cell is running. Press Stop first.')
  if ((await read($, notebook)).isDirty) return show($, { confirming: by })
  await replace($, by)
}

export async function replace($: EngineInterface, by: 'new' | 'open') {
  show($, { confirming: null })
  if (by === 'new') {
    stem = 'notebook'

    return putUp($, starter(), { path: null, isDirty: false })
  }
  const path = (await pick(() => pickFiles($, FILES, false)))?.[0]
  if (path === undefined) return
  await act($, `Opening ${nameOf(path)}`, async () => {
    const text = await readText($, path)
    const isPython = /\.py$/i.test(path)
    const raw = isPython ? fromPython(text) : parseNotebook(text)
    if (!raw) {
      return {
        isOk: false,
        note: 'It is not a notebook this pane can read. Save it once in Colab, then open it again.',
      }
    }
    stem = nameOf(path).replace(/\.\w+$/, '')
    await putUp($, raw, { path: isPython ? null : path, isDirty: false })

    return { isOk: true, note: null }
  })
}

const NOT_WRITTEN = 'It could not be written there. Press Save as and pick another folder.'

export async function save($: EngineInterface, isAs: boolean) {
  await keepDrafts($)
  const { path: known } = await read($, notebook)
  const name = known ? nameOf(known) : `${stem}.ipynb`
  const path =
    known && !isAs ? known : await pick(() => pickSave($, 'Notebook (*.ipynb)|*.ipynb', name))
  if (path === undefined) return
  await act($, `Saving ${nameOf(path)}`, async () => {
    const book = await read($, notebook)
    try {
      await writeParts($, path, textParts(written(forPerson(await documentOf($, book)))))
    } catch {
      return { isOk: false, note: NOT_WRITTEN }
    }
    // What changed while it was being written is not in the file.
    await update($, notebook, now => ({
      ...now,
      path,
      isDirty: JSON.stringify(now.cells) !== JSON.stringify(book.cells),
    }))

    return { isOk: true, note: 'Saved.' }
  })
}

export async function exportPython($: EngineInterface) {
  await keepDrafts($)
  const { path: known, cells } = await read($, notebook)
  const name = `${known ? nameOf(known).replace(/\.\w+$/, '') : stem}.py`
  const path = await pick(() => pickSave($, 'Python (*.py)|*.py', name))
  if (path === undefined) return
  await act($, `Exporting ${nameOf(path)}`, async () => {
    await writeParts($, path, textParts(toPython(cells)))

    return { isOk: true, note: 'Saved.' }
  })
}

// Autosave

const OWN = 'colab-pane'
async function autosaves($: EngineInterface) {
  return `${await home($)}/colab-notebooks`
}
/** One file per session: two sessions must not write over each other. */
async function ownAutosave($: EngineInterface) {
  return `autosave-${await $.session.id()}.ipynb`
}

let saved = ''
let isSaving = false

async function autosave($: EngineInterface) {
  if (isSaving) return
  isSaving = true
  try {
    await keepDrafts($)
    const book = await read($, notebook)
    const now = JSON.stringify(book)
    if (now === saved) return
    const raw = await documentOf($, book)
    const metadata = { ...raw.metadata, [OWN]: { path: book.path, isDirty: book.isDirty } }
    const path = `${await autosaves($)}/${await ownAutosave($)}`
    await writeParts($, path, textParts(written({ ...raw, metadata })))
    saved = now
  } catch (error) {
    // Tried again in 30 s: the notebook on show is untouched.
    $.ui.log(`The notebook was not autosaved: ${error}`, { to: 'debug' })
  } finally {
    isSaving = false
  }
}

async function loadAutosave($: EngineInterface) {
  const folder = await autosaves($)
  const own = await ownAutosave($)
  const files = (await $.fs.list(folder).catch(() => []))
    .filter(one => one.kind === 'file' && /^autosave-.*\.ipynb$/.test(one.name))
    .sort((a, b) => Number(b.name === own) - Number(a.name === own) || b.mtimeMs - a.mtimeMs)
  for (const { name } of files) {
    const raw = parseNotebook(await readText($, `${folder}/${name}`).catch(() => ''))
    if (!raw) continue
    const { [OWN]: note, ...metadata } = raw.metadata
    const { path = null, isDirty = false } = (note ?? {}) as Partial<Notebook>

    return putUp($, { ...raw, metadata }, { path, isDirty })
  }
  await putUp($, starter(), { path: null, isDirty: false })
}

/** For session start: brings the notebook back, and saves it every 30 s from then on. */
export async function startNotebook($: EngineInterface) {
  if ((await read($, notebook)).cells.length > 0) {
    await update($, notebook, wakened)
  } else {
    await loadAutosave($).catch(() =>
      update($, notebook, book => ({ ...book, cells: [newCell('code', newId())] })),
    )
    saved = JSON.stringify(await read($, notebook))
  }
  $.clock.every(30_000, () => void autosave($))
}
