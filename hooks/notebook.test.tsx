import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On } from 'claude-code'

import { PALETTE } from './look'
import type { Cell, Notebook } from '../types'

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const NOW = Date.UTC(2026, 11, 30, 18, 0, 0)
const MIB = 1024 * 1024
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const HOME = 'C:/Users/me'
const AUTOSAVE = `${HOME}/colab-notebooks/autosave-session-1.ipynb`

const PANE = {
  plugin: 'colab-pane',
  component: 'Pane',
  requestId: 'colab',
  props: {
    title: 'Colab',
    isFocused: false,
    bodyColumns: 50,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const TRACEBACK = (name: string, message: string) =>
  `${'-'.repeat(75)}${name}      Traceback (most recent call last)Cell In[1], line 1\n----> 1 f()\n\n${name}: ${message}\r\n`

type Step = { out?: string; err?: string; ms?: number; picture?: string }
type Script = { steps: Step[]; code: number }

const tidy = (path: string) => path.replaceAll('\\', '/')
const utf8 = (text: string) => new TextEncoder().encode(text)
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes)
const bytesOf = (base64: string) => Uint8Array.from(atob(base64), one => one.charCodeAt(0))
function base64Of(bytes: Uint8Array) {
  const parts: string[] = []
  for (let at = 0; at < bytes.length; at += 30_000) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + 30_000))))
  }

  return parts.join('')
}

/** This PC, Windows' boxes, and a machine whose kernel does what `script` says of each cell. */
function world(on: On, clock: MockClock) {
  const files = new Map<string, { bytes: Uint8Array; at: number }>()
  const it = {
    machine: 'gpu1' as string | null,
    script: (_source: string): Script => ({ steps: [], code: 0 }),
    /** What each `colab exec` was given to run. */
    ran: [] as string[],
    argv: [] as (readonly string[])[],
    interrupts: 0,
    isDeaf: false,
    picked: [] as string[],
    saveTo: '',
    put: (path: string, body: string) => files.set(path, { bytes: utf8(body), at: clock.now() }),
    get: (path: string) => (files.has(path) ? text(files.get(path)?.bytes) : undefined),
    json: (path: string) => JSON.parse(it.get(path) ?? 'null'),
    names: () => [...files.keys()],
  }
  let isInterrupted = false
  const need = (path: string) => {
    const file = files.get(tidy(path))
    if (!file) throw new Error('fs failed: ENOENT')

    return file
  }
  const set = (path: string, bytes: Uint8Array) => {
    if (bytes.length > 4 * MIB) throw new Error('over 4 MiB')
    files.set(tidy(path), { bytes, at: clock.now() })
  }
  const done = { value: undefined }

  mock.store(on)
  on('env.get', (_, e) => ({ value: e.name === 'TEMP' ? 'C:\\Temp' : HOME }))
  on('session.id', () => ({ value: 'session-1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => done)
  on('ui.status', () => done)
  on('ui.log', () => done)
  on('fs.exists', (_, e) => ({ value: tidy(e.path).endsWith('colab.exe') || files.has(tidy(e.path)) }))
  on('fs.stat', (_, e) => {
    const { bytes, at } = need(e.path)

    return { value: { kind: 'file', size: bytes.length, mtimeMs: at, isLink: false } }
  })
  on('fs.read', (_, e) => {
    const { bytes } = need(e.path)
    const from = e.offset ?? 0
    const part = bytes.subarray(from, e.length === undefined ? undefined : from + e.length)
    if (part.length > 4 * MIB) throw new Error('over 4 MiB')

    return { value: e.as === 'bytes' ? { base64: base64Of(part) } : text(part) }
  })
  on('fs.write', (_, e) => {
    set(e.path, e.base64 === undefined ? utf8(e.text) : bytesOf(e.base64))

    return done
  })
  on('fs.remove', (_, e) => {
    need(e.path)
    files.delete(tidy(e.path))

    return done
  })
  on('fs.rename', (_, e) => {
    files.set(tidy(e.to), need(e.from))
    files.delete(tidy(e.from))

    return done
  })
  on('fs.copy', (_, e) => {
    files.set(tidy(e.to), need(e.from))

    return done
  })
  on('fs.list', (_, e) => {
    const folder = `${tidy(e.path ?? '')}/`
    const inside = [...files].filter(([path]) => path.startsWith(folder))

    return {
      value: inside.map(([path, { bytes, at }]) => ({
        name: path.slice(folder.length),
        kind: 'file' as const,
        size: bytes.length,
        mtimeMs: at,
        isLink: false,
      })),
    }
  })
  on('process.run', (_, e) => {
    const answer = (exitCode: number, stdout = '') => ({
      value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    })
    const [tool, verb = '', ...rest] = e.argv
    if (tool === 'powershell') {
      const script = e.argv.at(-1) ?? ''
      if (script.includes('OpenFileDialog')) return answer(0, it.picked.join('\r\n'))
      if (script.includes('SaveFileDialog')) return answer(0, it.saveTo)
      const [from = '', to = ''] = [...script.matchAll(/'([^']+)'/g)].map(found => found[1] ?? '')
      need(from)
      set(to, bytesOf(PNG))

      return answer(0)
    }
    if (tool === 'cmd') {
      const [to = '', , from = ''] = rest.slice(3)
      const [a, b] = [need(to).bytes, need(from).bytes]
      const whole = new Uint8Array(a.length + b.length)
      whole.set(a)
      whole.set(b, a.length)
      files.set(tidy(to), { bytes: whole, at: clock.now() })

      return answer(0)
    }
    if (verb === 'status') {
      return answer(
        0,
        it.machine
          ? `[${it.machine}] m-s-usw1b11-20afrd58znnfq | Hardware: T4 | Shape: Standard | Variant: GPU | Status: IDLE\n`
          : '[colab] No active sessions.\n',
      )
    }
    if (verb === 'usage') return answer(0, 'Current balance: 194 compute units\nUsage rate: 0.00/hr\n')
    if (verb === 'exec') {
      it.ran.push(it.get(tidy(e.argv[5] ?? '')) ?? '')

      return answer(0)
    }
    if (verb === 'upload' && (e.argv[5] ?? '').includes('/in/')) {
      const asked = JSON.parse(it.get(tidy(e.argv[4] ?? '')) ?? '{}')
      if (it.isDeaf) return answer(1)
      if (asked.do === 'interrupt') {
        it.interrupts++
        isInterrupted = true
      }
      it.put(`/content/.colab-watch/out/${asked.id}.json`, '{"isLast":true,"isOk":true}')

      return answer(0)
    }
    if (verb === 'download') {
      const file = files.get(e.argv[4] ?? '')
      if (file) files.set(tidy(e.argv[5] ?? ''), file)

      return answer(file ? 0 : 1)
    }

    return answer(0)
  })
  on('process.spawn', async function* (_, e) {
    if (e.argv[1] !== 'exec') return { value: { code: 1, signal: null } }
    it.argv.push(e.argv)
    const source = it.get(tidy(e.argv[5] ?? '')) ?? ''
    it.ran.push(source)
    isInterrupted = false
    const { steps, code } = it.script(source)
    for (const { out, err, ms = 0, picture } of steps) {
      for (let left = ms; left > 0; left -= 100) {
        await clock.sleep(Math.min(left, 100))
        if (!isInterrupted) continue
        yield { stream: 'stderr' as const, text: TRACEBACK('KeyboardInterrupt', '') }

        return { value: { code: 1, signal: null } }
      }
      if (picture) files.set(tidy(picture), { bytes: bytesOf(PNG), at: clock.now() })
      if (out !== undefined) yield { stream: 'stdout' as const, text: out }
      if (err !== undefined) yield { stream: 'stderr' as const, text: err }
    }

    return { value: { code, signal: null } }
  })

  return it
}

type World = ReturnType<typeof world>

const cell = (id: string, source: string, fields: Partial<Cell> = {}): Cell => ({
  id,
  type: 'code',
  source,
  state: 'idle',
  count: null,
  seconds: null,
  outputs: [],
  ...fields,
})

const REF = { plugin: 'colab-pane', key: 'notebook' } as const

async function begin(
  $: Engine,
  on: On,
  { cells, set = () => {} }: { cells?: Cell[]; set?: (it: World) => void } = {},
) {
  const clock = mock.clock(on, { now: NOW })
  const it = world(on, clock)
  set(it)
  // What an earlier load of the mod left, until this one writes; then what it wrote last.
  let book: Notebook = { path: null, cells: cells ?? [], isDirty: false, editing: null }
  let isOurs = cells !== undefined
  on('state.get', REF, (_, e, next) =>
    isOurs ? { value: { value: { shape: 'notebook-1', value: book }, version: 0 } } : next(e),
  )
  on('state.set', REF, (_, e, next) => {
    isOurs = false
    book = (e.value as { value: Notebook }).value

    return next(e)
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()

  return {
    it,
    clock,
    open: async (surface: (typeof SURFACES)[number] = 'desktop') => {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: 'tab:notebook' })

      return ui
    },
    book: () => book,
    cellAt: async (at: number) => {
      const found = book.cells[at]
      if (!found) throw new Error(`no cell ${at}`)

      return found
    },
  }
}

type Node = { type?: string; props?: Record<string, unknown>; children?: unknown }
/** Every word in a drawing, top to bottom. */
function words(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(words).join('\n')
  if (typeof node !== 'object' || node === null) return ''
  const { type, props = {}, children = [] } = node as Node
  if (type === 'Text') return [children, props.children].flat(3).map(words).join('')
  const own = [props.label, props.alt, props.value, props.text]

  return [...own.filter(one => typeof one === 'string'), words(props.children), words(children)]
    .filter(one => one !== '')
    .join('\n')
}

const FILE = {
  nbformat: 4,
  nbformat_minor: 5,
  metadata: { colab: { gpuType: 'T4' }, kernelspec: { name: 'python3', display_name: 'Python 3' } },
  cells: [
    { cell_type: 'markdown', id: 'm1', metadata: { odd: 1 }, source: ['# Title'] },
    {
      cell_type: 'code',
      id: 'c1',
      metadata: {},
      execution_count: 7,
      source: ['plot()'],
      outputs: [
        { output_type: 'display_data', metadata: {}, data: { 'image/png': `${PNG}\n` } },
        { output_type: 'mystery', secret: 1 },
      ],
    },
  ],
}

test('a new notebook has one empty cell, and draws on every surface', async ($, on) => {
  const { open } = await begin($, on)
  for (const surface of SURFACES) {
    const ui = await open(surface)
    const all = words(await ui.drawn())
    for (const word of ['Code', 'Text', 'Run all', 'File', '[ ]', 'New notebook']) {
      expect(all).toContain(word)
    }
    expect(all).not.toContain('could not be drawn')
    await ui.unmount()
  }
})

test('cells of every kind and state draw on every surface', async ($, on) => {
  const { it, open, clock } = await begin($, on, {
    cells: [
      cell('t', '# Hello', { type: 'markdown' }),
      cell('ok', 'print(1)'),
      cell('bad', 'fail()'),
      cell('long', 'slow()'),
      cell('next', 'x = 1'),
    ],
  })
  it.script = source => {
    if (source === 'fail()') return { steps: [{ err: TRACEBACK('ValueError', 'no') }], code: 1 }
    if (source === 'slow()') return { steps: [{ out: 'step 1\n' }, { ms: 60_000 }], code: 0 }

    return { steps: [{ out: 'a\n' }, { ms: 2_000 }], code: 0 }
  }
  const ui = await open()
  void ui.press({ key: 'run:ok' })
  await clock.advance(3_000)
  void ui.press({ key: 'run:bad' })
  await clock.advance(1_000)
  void ui.press({ key: 'run:long' })
  void ui.press({ key: 'run:next' })
  await clock.advance(12_000)
  await ui.unmount()

  for (const surface of SURFACES) {
    const one = await open(surface)
    const all = words(await one.drawn())
    for (const word of ['Hello', '[1]', '[2]', '[*]', 'ValueError: no', 'step 1', 'Stop']) {
      expect(all).toContain(word)
    }
    expect(all).toContain('Waiting for its turn')
    expect((await one.findAll({ type: 'Text', text: 'ValueError: no' })).at(-1)?.props.color).toBe(
      surface === 'desktop' ? PALETTE.badText[0] : 'error',
    )
    expect(all).toMatch(/\n1[12]s\n/)
    await one.unmount()
  }
  const last = await open()
  void last.press({ key: 'notebook-stop' })
  await clock.advance(5_000)
})

test('a run shows its text as it comes, split mid-line, then the seconds', async ($, on) => {
  const { it, open, clock, cellAt } = await begin($, on, { cells: [cell('a', 'train()')] })
  it.script = () => ({
    steps: [{ out: 'epoch 1 lo' }, { out: 'ss 0.5\r\n', ms: 4_000 }, { err: '\r 50%', ms: 1_000 }, { err: '\r100%\r\n', ms: 1_000 }],
    code: 0,
  })
  const ui = await open()
  void ui.press({ key: 'run:a' })
  await clock.advance(1_000)
  expect(await cellAt(0)).toMatchObject({ state: 'running', outputs: [{ kind: 'text', text: 'epoch 1 lo' }] })
  expect(words(await ui.drawn())).toContain('[*]')
  await clock.advance(4_600)
  expect((await cellAt(0)).outputs).toEqual([{ kind: 'text', text: 'epoch 1 loss 0.5\n 50%' }])
  await clock.advance(3_000)
  expect(await cellAt(0)).toMatchObject({
    state: 'ok',
    count: 1,
    seconds: 6,
    outputs: [{ kind: 'text', text: 'epoch 1 loss 0.5\n100%\n' }],
  })
  await ui.unmount()
})

test('magics are sent as written, and a changed folder lasts to the next cell', async ($, on) => {
  const { it, open, clock } = await begin($, on, {
    cells: [cell('a', '!pip install x'), cell('b', '%%bash\nls | wc'), cell('c', '%cd repo')],
  })
  const ui = await open()
  await ui.press({ key: 'notebook-run-all' })
  await clock.advance(5_000)
  const cellsRun = it.ran.filter(source => source !== '' && !source.includes('_colab_pane'))
  expect(cellsRun).toEqual(['!pip install x', '%%bash\nls | wc', '%cd repo'])
  expect(it.ran.findIndex(source => source.includes('_colab_pane'))).toBe(it.ran.indexOf('%cd repo') - 1)
  expect(it.argv[0]?.slice(1)).toEqual(['exec', '-s', 'gpu1', '-f', it.argv[0]?.[5], '--timeout', '0'])
  await ui.unmount()
})

test('pictures are taken over, each one, and drawn', async ($, on) => {
  const { it, open, clock, cellAt } = await begin($, on, { cells: [cell('a', 'plot()')] })
  it.script = () => ({
    steps: [
      { picture: 'C:\\Temp\\tmpab1.png', out: '<Figure size 640x480 with 1 Axes>\r\n\r\n[Image saved to: C:\\Temp\\tmpab1.png]\r\n' },
      { picture: 'C:\\Temp\\tmpab2.jpeg', out: '\r\n[Image saved to: C:\\Temp\\tmpab2.jpeg]\r\n' },
    ],
    code: 0,
  })
  const ui = await open()
  await ui.press({ key: 'run:a' })
  await clock.advance(1_000)
  const { outputs } = await cellAt(0)
  expect(outputs.map(one => one.kind)).toEqual(['image', 'image'])
  expect(it.names().filter(name => /tmpab/.test(name))).toEqual([])
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(2)
  await ui.unmount()
})

test('Run all stops at the first failure', async ($, on) => {
  const { it, open, clock, cellAt } = await begin($, on, {
    cells: [cell('a', 'one'), cell('b', 'two'), cell('blank', ' '), cell('c', 'three')],
  })
  it.script = source => (source === 'two' ? { steps: [{ err: TRACEBACK('ValueError', 'no') }], code: 1 } : { steps: [], code: 0 })
  const ui = await open()
  await ui.press({ key: 'notebook-run-all' })
  await clock.advance(5_000)
  expect(it.ran.filter(source => /^(one|two|three)$/.test(source))).toEqual(['one', 'two'])
  expect([(await cellAt(0)).state, (await cellAt(1)).state, (await cellAt(3)).state]).toEqual(['ok', 'failed', 'idle'])
  expect((await cellAt(1)).outputs).toEqual([
    { kind: 'error', text: 'ValueError  Traceback (most recent call last)\nCell In[1], line 1\n----> 1 f()\n\nValueError: no' },
  ])
  await ui.unmount()
})

test('Stop interrupts the cell, empties the queue, and is no failure', async ($, on) => {
  const { it, open, clock, cellAt } = await begin($, on, { cells: [cell('a', 'slow'), cell('b', 'after')] })
  it.script = source => ({ steps: source === 'slow' ? [{ out: 'on\n' }, { ms: 60_000 }] : [], code: 0 })
  const ui = await open()
  void ui.press({ key: 'notebook-run-all' })
  await clock.advance(1_000)
  expect((await cellAt(1)).state).toBe('queued')
  void ui.press({ key: 'run:a' })
  await clock.settle()
  expect(words(await ui.drawn())).toContain('Stopping')
  await clock.advance(3_000)
  expect(it.interrupts).toBe(1)
  expect(await cellAt(0)).toMatchObject({ state: 'stopped', outputs: [{ kind: 'text', text: 'on\n' }] })
  expect((await cellAt(1)).state).toBe('idle')
  expect(it.ran).not.toContain('after')
  await ui.unmount()
})

test('a machine that does not hear Stop: the pane says so, and the cell runs on', async ($, on) => {
  const { it, open, clock, cellAt } = await begin($, on, { cells: [cell('a', 'slow')] })
  it.isDeaf = true
  it.script = () => ({ steps: [{ ms: 20_000 }], code: 0 })
  const ui = await open()
  void ui.press({ key: 'run:a' })
  await clock.advance(1_000)
  void ui.press({ key: 'notebook-stop' })
  await clock.advance(10_000)
  expect(words(await ui.drawn())).toContain('The machine did not answer. Press Stop again')
  expect((await cellAt(0)).state).toBe('running')
  await clock.advance(20_000)
  expect((await cellAt(0)).state).toBe('ok')
  await ui.unmount()
})

test('a reload during a run: the cell reads stopped, what waited waits no more', async ($, on) => {
  const { open, cellAt } = await begin($, on, {
    cells: [
      cell('a', 'slow', { state: 'running', count: 3, seconds: 9, outputs: [{ kind: 'text', text: 'so far\n' }] }),
      cell('b', 'after', { state: 'queued' }),
    ],
  })
  expect(await cellAt(0)).toMatchObject({ state: 'stopped', count: 3, outputs: [{ kind: 'text', text: 'so far\n' }] })
  expect((await cellAt(1)).state).toBe('idle')
  const ui = await open()
  await ui.press({ key: 'run:b' })
  expect(await cellAt(1)).toMatchObject({ state: 'ok', count: 4 })
  await ui.unmount()
})

test('no machine: editing works, Run says what to press', async ($, on) => {
  const { it, open, clock, cellAt, book } = await begin($, on, {
    cells: [cell('a', 'x = 1')],
    set: one => (one.machine = null),
  })
  const ui = await open()
  expect(words(await ui.drawn())).toContain('No Colab machine is on')
  await ui.press({ key: 'run:a' })
  expect(words(await ui.drawn())).toContain('No machine is on. Press Start machine, then run it.')
  expect(it.argv).toEqual([])
  expect((await cellAt(0)).state).toBe('idle')
  await ui.press({ key: 'notebook-add-code' })
  await clock.settle()
  expect(book().cells).toHaveLength(2)
  await ui.unmount()
})

test('typing during redraws: the field never goes back, nothing is lost', async ($, on) => {
  const { it, open, clock, cellAt } = await begin($, on, { cells: [cell('a', 'slow'), cell('b', '')] })
  it.script = () => ({ steps: Array.from({ length: 50 }, (_, n) => ({ out: `${n}\n`, ms: 100 })), code: 0 })
  const ui = await open()
  void ui.press({ key: 'run:a' })
  await clock.settle()
  let typed = ''
  for (const letter of 'print("hello")') {
    typed += letter
    await ui.input({ key: 'code:b', text: typed, kind: 'change' })
    await clock.advance(150)
    await ui.redraw()
    expect((await ui.find({ key: 'code:b' }))?.props.value).toBe(typed)
  }
  await clock.advance(1_000)
  expect((await cellAt(1)).source).toBe('print("hello")')
  await clock.advance(10_000)
  await ui.unmount()
})

test('Run takes what was typed a moment before', async ($, on) => {
  const { it, open } = await begin($, on, { cells: [cell('a', 'old')] })
  const ui = await open()
  await ui.press({ key: 'write:a' })
  void ui.input({ key: 'code:a', text: 'new', kind: 'change' })
  await ui.press({ key: 'run:a' })
  expect(it.ran).toContain('new')
  void ui.input({ key: 'code:a', text: 'newer' })
  await ui.press({ key: 'run:a' })
  expect(it.ran).toContain('newer')
  await ui.unmount()
})

test('60,000 characters at most are kept, the end is drawn, all of it on a press', async ($, on) => {
  const { it, open, clock, cellAt } = await begin($, on, { cells: [cell('a', 'loud')] })
  it.script = () => ({ steps: Array.from({ length: 100 }, (_, n) => ({ out: `${n} ${'x'.repeat(98)}\n`.repeat(20) })), code: 0 })
  const ui = await open()
  await ui.press({ key: 'run:a' })
  await clock.advance(1_000)
  const [only] = (await cellAt(0)).outputs
  const kept = only?.kind === 'text' ? only.text : ''
  expect(kept.length).toBeLessThanOrEqual(60_000)
  expect(kept).toStartWith('0 xxx')
  expect(kept).toContain('characters left out here')
  expect(words(await ui.drawn())).not.toContain('0 xxx\n')
  expect(words(await ui.drawn())).toMatch(/Show all [\d,]+ lines/)
  await ui.press({ key: 'whole:a' })
  expect(words(await ui.drawn())).toContain('characters left out here')
  await ui.unmount()
})

test('open and save: the file is the same in meaning, and only Save writes it', async ($, on) => {
  const { it, open, clock } = await begin($, on)
  it.put('C:/work/train.ipynb', JSON.stringify(FILE))
  it.picked = ['C:\\work\\train.ipynb']
  const ui = await open()
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-open' })
  const all = words(await ui.drawn())
  expect(all).toContain('train.ipynb')
  expect(all).toContain('Title')
  expect(all).toContain('(This output shows only in Colab.)')
  expect(await ui.findAll({ type: 'Image' })).toHaveLength(1)

  await ui.press({ key: 'write:c1' })
  await ui.input({ key: 'code:c1', text: 'plot(2)', kind: 'change' })
  await clock.advance(31_000)
  expect(it.json('C:/work/train.ipynb')).toEqual(FILE)
  expect(it.json(AUTOSAVE).cells[1].source).toEqual(['plot(2)'])
  expect(words(await ui.drawn())).toContain('train.ipynb\nNot saved')

  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-save' })
  const [first, second] = FILE.cells
  expect(it.json('C:/work/train.ipynb')).toEqual({ ...FILE, cells: [first, { ...second, source: ['plot(2)'] }] })
  expect(words(await ui.drawn())).not.toContain('Not saved')
  await ui.unmount()
})

test('a picture made here is saved inside the file', async ($, on) => {
  const { it, open } = await begin($, on, { cells: [cell('a', 'plot()')] })
  it.script = () => ({ steps: [{ picture: 'C:\\Temp\\tmpab1.png', out: '\n[Image saved to: C:\\Temp\\tmpab1.png]\n' }], code: 0 })
  it.saveTo = 'C:\\work\\new.ipynb'
  const ui = await open()
  await ui.press({ key: 'run:a' })
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-save-as' })
  expect(it.json('C:/work/new.ipynb').cells[0]).toMatchObject({
    execution_count: 1,
    outputs: [{ output_type: 'display_data', data: { 'image/png': PNG }, metadata: {} }],
  })
  await ui.unmount()
})

test('a notebook past 4 MiB opens and saves', async ($, on) => {
  const { it, open } = await begin($, on)
  const big = { ...FILE, cells: [{ ...FILE.cells[1], outputs: [{ output_type: 'stream', name: 'stdout', text: 'é'.repeat(3 * MIB) }] }] }
  it.put('C:/work/big.ipynb', JSON.stringify(big))
  it.picked = ['C:/work/big.ipynb']
  const ui = await open()
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-open' })
  it.saveTo = 'C:/work/copy.ipynb'
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-save-as' })
  expect(JSON.stringify(it.json('C:/work/copy.ipynb')) === JSON.stringify({ ...it.json('C:/work/big.ipynb') })).toBe(true)
  await ui.unmount()
})

test('a new session brings the notebook back, with its file and its unsaved mark', async ($, on) => {
  const { it, open } = await begin($, on, {
    set: one => {
      const own = { path: 'C:/work/train.ipynb', isDirty: true }
      one.put(`${HOME}/colab-notebooks/autosave-older.ipynb`, JSON.stringify({ ...FILE, metadata: { 'colab-pane': own, ...FILE.metadata } }))
    },
  })
  const ui = await open()
  expect(words(await ui.drawn())).toContain('train.ipynb\nNot saved')
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-save' })
  expect(it.json('C:/work/train.ipynb')).toEqual(FILE)
  await ui.unmount()
})

test('New and Open ask once when there is unsaved work', async ($, on) => {
  const { open, book } = await begin($, on, { cells: [cell('a', '')] })
  const ui = await open()
  await ui.input({ key: 'code:a', text: 'work', kind: 'change' })
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-new' })
  expect(book().cells[0]?.source).toBe('work')
  await ui.press({ key: 'replace-no' })
  expect(words(await ui.drawn())).not.toContain('Leave this notebook?')
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-new' })
  await ui.press({ key: 'replace-yes' })
  expect(book().cells.map(one => one.source)).toEqual([''])
  await ui.unmount()
})

test('what is no notebook is refused in words, and the one on show stays', async ($, on) => {
  const { it, open, book } = await begin($, on, { cells: [cell('a', 'mine')] })
  it.put('C:/work/old.ipynb', '{"nbformat":3,"worksheets":[]}')
  it.picked = ['C:/work/old.ipynb']
  const ui = await open()
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-open' })
  expect(words(await ui.drawn())).toContain('Save it once in Colab, then open it again.')
  expect(book().cells[0]?.source).toBe('mine')
  await ui.unmount()
})

test('a .py opens as cells, exports, and is never saved over', async ($, on) => {
  const { it, open, book } = await begin($, on)
  it.put('C:/work/a.py', '# %% [markdown]\n# Hi\n\n# %%\n# !ls\nx = 1\n')
  it.picked = ['C:/work/a.py']
  const ui = await open()
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-open' })
  const opened = book()
  expect(opened.path).toBeNull()
  expect(opened.cells.map(one => one.source)).toEqual(['Hi', '!ls\nx = 1'])
  it.saveTo = 'C:/work/b.py'
  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'notebook-export' })
  expect(it.get('C:/work/b.py')).toBe('# %% [markdown]\n# Hi\n\n# %%\n# !ls\nx = 1\n')
  await ui.unmount()
})

test('the bar on a chosen cell: move, add below, delete asks', async ($, on) => {
  const { open, book } = await begin($, on, { cells: [cell('a', 'one'), cell('b', 'two')] })
  const ids = async () => book().cells.map(one => one.source)
  const ui = await open()
  expect(await ui.find({ key: 'down:a' })).toBeUndefined()
  await ui.press({ key: 'more:a' })
  await ui.press({ key: 'down:a' })
  expect(await ids()).toEqual(['two', 'one'])
  await ui.press({ key: 'delete:a' })
  expect(await ids()).toEqual(['two', 'one'])
  await ui.press({ key: 'delete-yes' })
  expect(await ids()).toEqual(['two'])
  await ui.press({ key: 'more:b' })
  await ui.press({ key: 'below-markdown:b' })
  const added = book().cells[1]
  expect(added).toMatchObject({ type: 'markdown', source: '' })
  await ui.input({ key: `text:${added?.id}`, text: '# Words', kind: 'change' })
  await ui.press({ key: `done:${added?.id}` })
  expect(await ui.find({ type: 'Text', text: 'Words' })).toBeDefined()
  await ui.unmount()
})

test("the command's own fault is told in plain words", async ($, on) => {
  const { it, open } = await begin($, on, { cells: [cell('a', 'x')] })
  it.script = () => ({
    steps: [{ err: 'Traceback (most recent call last):\r\n  File "C:\\Users\\me\\colab_cli\\cli.py", line 1\r\nE: https://x.colab.dev/?token=ya29\r\n' }],
    code: 1,
  })
  const ui = await open()
  await ui.press({ key: 'run:a' })
  const all = words(await ui.drawn())
  expect(all).toContain('The link to the machine broke before this finished.')
  expect(all).not.toMatch(/ya29|colab\.dev|colab_cli/)
  await ui.unmount()
})
