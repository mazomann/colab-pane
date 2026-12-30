import { expect, test } from 'claude-code/testing'

import { cellsOf, emptyNotebook, forPerson, fromPython, joinNotebook, parseNotebook, pictureName, picturesOf, toPython } from './ipynb'
import type { Raw } from './ipynb'
import type { Cell } from '../types'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const pathOf = (base64: string) => `C:/Temp/${pictureName(base64)}.png`
const pictures = new Map([[pathOf(PNG), PNG]])

const FULL = {
  nbformat: 4,
  nbformat_minor: 5,
  metadata: {
    colab: { provenance: [], gpuType: 'T4' },
    kernelspec: { name: 'python3', display_name: 'Python 3' },
    odd: { kept: true },
  },
  cells: [
    { cell_type: 'markdown', id: 'm1', metadata: { id: 'x' }, attachments: { 'a.png': {} }, source: ['# Title\n', 'words'] },
    {
      cell_type: 'code',
      id: 'c1',
      metadata: { collapsed: true, colab: { height: 10 } },
      execution_count: 7,
      source: ['import x\n', '%cd repo'],
      outputs: [
        { output_type: 'stream', name: 'stderr', text: ['\r 10%', '\r100%\n'] },
        { output_type: 'stream', name: 'stdout', text: 'hi\n' },
        { output_type: 'display_data', metadata: { needs_background: 'light' }, data: { 'image/png': `${PNG}\n`, 'text/plain': ['<Figure size 1x1>'] } },
        { output_type: 'execute_result', execution_count: 7, metadata: {}, data: { 'application/vnd.plotly.v1+json': { data: [1] }, 'text/html': '<div>chart</div>' } },
        { output_type: 'error', ename: 'ValueError', evalue: 'no', traceback: ['\x1b[0;31mValueError\x1b[0m: no'] },
        { output_type: 'mystery', secret: 1 },
      ],
    },
    { cell_type: 'raw', id: 'r1', metadata: { format: 'text/x-rst' }, source: 'raw' },
  ],
  made_by: 'someone',
}

const open = (doc: unknown) => {
  const raw = parseNotebook(JSON.stringify(doc))
  if (!raw) throw new Error('not opened')

  return raw
}
const saved = (raw: Raw, cells: Cell[]) =>
  JSON.parse(JSON.stringify(forPerson(joinNotebook(raw, cells, pictures, pathOf))))

test('opened and saved unchanged, nothing is changed', () => {
  const raw = open(FULL)
  expect(saved(raw, cellsOf(raw, pathOf))).toEqual(FULL)
})

test('what a file holds is drawn', () => {
  const [title, code] = cellsOf(open(FULL), pathOf)
  expect(title).toMatchObject({ type: 'markdown', source: '# Title\nwords' })
  expect(code).toMatchObject({ type: 'code', source: 'import x\n%cd repo', state: 'idle', count: null })
  expect(code?.outputs).toEqual([
    { kind: 'text', text: '100%\nhi\n' },
    { kind: 'image', path: pathOf(PNG) },
    { kind: 'text', text: '(This output shows only in Colab.)\n' },
    { kind: 'error', text: 'ValueError: no' },
    { kind: 'text', text: '(This output shows only in Colab.)\n' },
  ])
  expect(picturesOf(open(FULL))).toEqual([{ base64: PNG, isJpeg: false }])
})

test('a 4.0 notebook has no ids, and is saved without', () => {
  const old = {
    nbformat: 4,
    nbformat_minor: 0,
    metadata: {},
    cells: [
      { cell_type: 'code', metadata: {}, execution_count: null, source: 'a', outputs: [] },
      { cell_type: 'code', metadata: {}, execution_count: null, source: 'b', outputs: [] },
    ],
  }
  const raw = open(old)
  const cells = cellsOf(raw, pathOf)
  expect(new Set(cells.map(({ id }) => id)).size).toBe(2)
  expect(saved(raw, cells)).toEqual(old)

  // The working copy keeps them, so its cells are still told apart when it is read back.
  const working = open(JSON.parse(JSON.stringify(joinNotebook(raw, cells, pictures, pathOf))))
  expect(cellsOf(working, pathOf).map(({ id }) => id)).toEqual(cells.map(({ id }) => id))
})

test('two cells with one id are told apart', () => {
  const twin = { cell_type: 'markdown', id: 'same', metadata: {}, source: '' }
  const ids = cellsOf(open({ ...FULL, cells: [twin, twin] }), pathOf).map(({ id }) => id)
  expect(new Set(ids).size).toBe(2)
})

test('an edit changes that source alone', () => {
  const raw = open(FULL)
  const cells = cellsOf(raw, pathOf).map(one => (one.id === 'c1' ? { ...one, source: 'y = 1\nz' } : one))
  const after = saved(raw, cells)
  expect(after.cells[1]).toEqual({ ...FULL.cells[1], source: ['y = 1\n', 'z'] })
  expect(after.cells[0]).toEqual(FULL.cells[0])
})

test('moved and deleted cells take their fields along', () => {
  const raw = open(FULL)
  const [title, code] = cellsOf(raw, pathOf)
  if (!title || !code) throw new Error('no cells')
  expect(saved(raw, [code, title]).cells).toEqual([FULL.cells[1], FULL.cells[0]])
})

test('new outputs are written by the nbformat rules, a picture inside the file', () => {
  const raw = open(emptyNotebook())
  const cell: Cell = {
    id: 'n1',
    type: 'code',
    source: 'plot()',
    state: 'failed',
    count: 2,
    seconds: 1,
    outputs: [
      { kind: 'text', text: 'a\nb' },
      { kind: 'image', path: pathOf(PNG) },
      { kind: 'error', text: 'NameError  Traceback\nNameError: name: x' },
    ],
  }
  expect(saved(raw, [cell]).cells).toEqual([
    {
      cell_type: 'code',
      id: 'n1',
      metadata: {},
      execution_count: 2,
      source: ['plot()'],
      outputs: [
        { output_type: 'stream', name: 'stdout', text: ['a\n', 'b'] },
        { output_type: 'display_data', metadata: {}, data: { 'image/png': PNG } },
        { output_type: 'error', ename: 'NameError', evalue: 'name: x', traceback: ['NameError  Traceback', 'NameError: name: x'] },
      ],
    },
  ])
})

test('cleared outputs are gone from the file, the count too', () => {
  const raw = open(FULL)
  const cells = cellsOf(raw, pathOf).map(one => ({ ...one, outputs: [] }))
  expect(saved(raw, cells).cells[1]).toMatchObject({ outputs: [], execution_count: null })
})

test('what is no notebook of format 4 is refused', () => {
  for (const text of ['', '{', '[]', '{"nbformat":3,"worksheets":[]}', '{"nbformat":4,"cells":3}']) {
    expect(parseNotebook(text)).toBeNull()
  }
  expect(parseNotebook(`\uFEFF${JSON.stringify(FULL)}`)).not.toBeNull()
})

test('as .py and back: cells, text cells and magics stay', () => {
  const sources = [
    ['markdown', '# Title\n\nwords'],
    ['code', '!pip install x\n%cd repo\nif a:\n    !ls\nb = (1\n  % 2)'],
    ['code', '%%bash\nls -la\ncd x'],
    ['code', 'x = 1\n\n# a note\ny = 2'],
  ] as const
  const cells = sources.map(([type, source], n): Cell => ({
    id: `c${n}`, type, source, state: 'idle', count: null, seconds: null, outputs: [],
  }))
  const text = toPython(cells)
  expect(text).toContain('# %% [markdown]\n# # Title\n#\n# words\n')
  expect(text).toContain('# !pip install x\n# %cd repo\nif a:\n    # !ls\nb = (1\n  % 2)')
  expect(text).toContain('# %%bash\n# ls -la\n# cd x')
  expect(cellsOf(fromPython(text), pathOf).map(one => [one.type, one.source])).toEqual(sources.map(one => [...one]))
})

test('a plain .py is one cell', () => {
  const cells = cellsOf(fromPython('import os\r\nprint(1)\r\n'), pathOf)
  expect(cells.map(one => one.source)).toEqual(['import os\nprint(1)'])
})
