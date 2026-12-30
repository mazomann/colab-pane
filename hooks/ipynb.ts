// Notebook files: .ipynb by the nbformat 4 rules, and .py with `# %%` cells.
// The parsed file is kept beside the drawn cells, so what the pane does not draw is saved back.
import { capped, errorText, newCell, plain } from './notebook-model'
import type { Cell, CellOutput } from '../types'

type Fields = Record<string, unknown>
type RawCell = Fields & { cell_type: string; id: string }
export type Raw = Fields & { nbformat_minor: number; metadata: Fields; cells: RawCell[] }

/** Marks an id this pane gave, which a file older than format 4.5 may not hold. */
const OURS = 'pane-'
export const newId = () => `${OURS}${crypto.randomUUID()}`

const NOT_DRAWN = '(This output shows only in Colab.)\n'

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const fieldsOf = (value: unknown) => (isFields(value) ? value : {})

/** nbformat holds a text as one string or as a list of its lines. */
const textOf = (value: unknown) =>
  Array.isArray(value) ? value.join('') : typeof value === 'string' ? value : ''
const linesOf = (text: string) => (text === '' ? [] : text.split(/(?<=\n)/))

export const emptyNotebook = () => ({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: {
    kernelspec: { name: 'python3', display_name: 'Python 3' },
    language_info: { name: 'python' },
  },
  cells: [] as RawCell[],
})

/** Null when the text is no notebook of format 4. Every cell of the answer has its own id. */
export function parseNotebook(text: string): Raw | null {
  let doc: unknown
  try {
    doc = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
  if (!isFields(doc) || doc.nbformat !== 4 || !Array.isArray(doc.cells)) return null
  const seen = new Set<string>()
  const cells = doc.cells.filter(isFields).map((cell): RawCell => {
    const id = typeof cell.id === 'string' && !seen.has(cell.id) ? cell.id : newId()
    seen.add(id)

    return { ...cell, id, cell_type: textOf(cell.cell_type) }
  })

  return {
    ...doc,
    nbformat_minor: Number(doc.nbformat_minor ?? 0),
    metadata: fieldsOf(doc.metadata),
    cells,
  }
}

type Picture = { base64: string; isJpeg: boolean }

function pictureOf(output: unknown): Picture | null {
  const data = fieldsOf(fieldsOf(output).data)
  const [png, jpeg] = [textOf(data['image/png']), textOf(data['image/jpeg'])]
  if (png === '' && jpeg === '') return null

  return { base64: (png || jpeg).replace(/\s/g, ''), isJpeg: png === '' }
}

/** A name that says what is in the picture, so the same one is the same file. */
export function pictureName(base64: string) {
  let [a, b] = [0xdeadbeef, 0x41c6ce57]
  for (let at = 0; at < base64.length; at++) {
    const code = base64.charCodeAt(at)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }

  return [a, b, base64.length].map(part => (part >>> 0).toString(36)).join('-')
}

const outputsOf = (cell: RawCell) => (Array.isArray(cell.outputs) ? cell.outputs : [])

export const picturesOf = (raw: Raw) =>
  raw.cells.flatMap(outputsOf).flatMap(output => pictureOf(output) ?? [])

function drawnOf(output: unknown, pathOf: (base64: string) => string): CellOutput {
  const fields = fieldsOf(output)
  const picture = pictureOf(output)
  if (picture) return { kind: 'image', path: pathOf(picture.base64) }
  if (fields.output_type === 'stream') return { kind: 'text', text: plain(textOf(fields.text)) }
  if (fields.output_type === 'error') {
    const lines = Array.isArray(fields.traceback) ? fields.traceback : []
    const text = errorText(plain(lines.join('\n')))

    return { kind: 'error', text: text || `${textOf(fields.ename)}: ${textOf(fields.evalue)}` }
  }
  const text = plain(textOf(fieldsOf(fields.data)['text/plain']))

  return { kind: 'text', text: text === '' ? NOT_DRAWN : text.replace(/\n?$/, '\n') }
}

const drawnOutputs = (cell: RawCell, pathOf: (base64: string) => string) =>
  capped(outputsOf(cell).map(output => drawnOf(output, pathOf)))

export const cellsOf = (raw: Raw, pathOf: (base64: string) => string) =>
  raw.cells.map(
    (cell): Cell => ({
      ...newCell(cell.cell_type === 'code' ? 'code' : 'markdown', cell.id, textOf(cell.source)),
      outputs: drawnOutputs(cell, pathOf),
    }),
  )

function rawOutput(output: CellOutput, pictures: ReadonlyMap<string, string>): Fields[] {
  if (output.kind === 'text') {
    return [{ output_type: 'stream', name: 'stdout', text: linesOf(output.text) }]
  }
  if (output.kind === 'image') {
    const png = pictures.get(output.path)

    return png === undefined
      ? []
      : [{ output_type: 'display_data', metadata: {}, data: { 'image/png': png } }]
  }
  const traceback = output.text.split('\n')
  const [, ename = 'Error', evalue = output.text] =
    /^([\w.]+)(?:: ?(.*))?$/.exec(traceback.at(-1) ?? '') ?? []

  return [{ output_type: 'error', ename, evalue, traceback }]
}

/**
 * The file to write: `raw` with what the person changed in `cells`. A cell's outputs are taken
 * from `raw` as they were while they still draw the same.
 */
export function joinNotebook(
  raw: Raw,
  cells: readonly Cell[],
  pictures: ReadonlyMap<string, string>,
  pathOf: (base64: string) => string,
): Raw {
  const known = new Map(raw.cells.map(cell => [cell.id, cell]))

  return {
    ...raw,
    cells: cells.map((cell): RawCell => {
      const was = known.get(cell.id) ?? { cell_type: cell.type, id: cell.id, metadata: {} }
      const isSame = 'source' in was && textOf(was.source) === cell.source
      const now = { ...was, source: isSame ? was.source : linesOf(cell.source) }
      if (cell.type !== 'code') return now
      const isKept =
        'outputs' in was &&
        JSON.stringify(drawnOutputs(was, pathOf)) === JSON.stringify(cell.outputs)

      return {
        ...now,
        execution_count: isKept ? (cell.count ?? was.execution_count ?? null) : cell.count,
        outputs: isKept ? was.outputs : cell.outputs.flatMap(one => rawOutput(one, pictures)),
      }
    }),
  }
}

/** As the person's own file: without ids where its format has none. */
export const forPerson = (raw: Raw) => ({
  ...raw,
  cells: raw.cells.map(cell => {
    if (raw.nbformat_minor >= 5 || !cell.id.startsWith(OURS)) return cell
    const { id: _, ...rest } = cell

    return rest
  }),
})

/** As nbformat itself writes it. */
export const written = (doc: unknown) => `${JSON.stringify(doc, null, 1)}\n`

const MAGIC = /^(\s*)((?:!(?!=)|%[A-Za-z_]).*)$/
const HIDDEN_MAGIC = /^(\s*)# ((?:!(?!=)|%[A-Za-z_]).*)$/
const comment = (line: string) => (line === '' ? '#' : `# ${line}`)
const uncomment = (line: string) => line.replace(/^# ?/, '')

/** Cells marked `# %%`, as editors read them; what only a notebook understands is commented. */
export const toPython = (cells: readonly Cell[]) =>
  cells
    .map(({ type, source }) => {
      const lines = source.split('\n')
      if (type === 'markdown') return ['# %% [markdown]', ...lines.map(comment)]
      if (/^%%\S/.test(source)) return ['# %%', ...lines.map(comment)]

      return ['# %%', ...lines.map(line => line.replace(MAGIC, '$1# $2'))]
    })
    .map(lines => `${lines.join('\n')}\n`)
    .join('\n')

export function fromPython(text: string): Raw {
  const parts = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/^(?=# ?%%(?:\s|$))/m)
  const cells = parts.flatMap((part, at): RawCell[] => {
    const [first = '', ...rest] = part.split('\n')
    const isMarked = /^# ?%%(?:\s|$)/.test(first)
    const body = (isMarked ? rest : [first, ...rest]).join('\n').replace(/^\n+|\s+$/g, '')
    if (!isMarked && body === '' && (at > 0 || parts.length > 1)) return []
    const isText = isMarked && /\[markdown\]/i.test(first)
    const isAllMagic = /^# %%\S/.test(body)
    const lines = body.split('\n')
    const source = (
      isText || isAllMagic
        ? lines.map(uncomment)
        : lines.map(line => line.replace(HIDDEN_MAGIC, '$1$2'))
    ).join('\n')
    const own = isText ? {} : { execution_count: null, outputs: [] }

    return [
      { cell_type: isText ? 'markdown' : 'code', id: newId(), metadata: {}, ...own, source },
    ]
  })

  return { ...emptyNotebook(), cells }
}
