import { expect, test } from 'claude-code/testing'

import { begin, file, PANE, words } from './fake-machine'
import { highlighted } from './highlight'
import { fitted, PALETTE, wordWidth } from './look'
import { NO_WATCH } from './model'
import { blocksOf, runsOf } from './prose'
import { nowLine } from './words'
import type { Job, Reading, Watch } from '../types'

const MENUS = ['file', 'edit', 'view', 'insert', 'runtime', 'tools', 'help']
const TABS = ['notebook', 'now', 'files', 'terminal', 'machine'] as const

test('a menu opens, closes on its own name, and one stands open at a time', async ($, on) => {
  const { open } = await begin($, on)
  const ui = await open('notebook')
  const has = async (key: string) => (await ui.find({ key })) !== undefined

  expect(await has('notebook-new')).toBe(false)
  await ui.press({ key: 'menu:file' })
  expect(await has('notebook-new')).toBe(true)
  await ui.press({ key: 'menu:file' })
  expect(await has('notebook-new')).toBe(false)

  await ui.press({ key: 'menu:file' })
  await ui.press({ key: 'menu:tools' })
  expect(await has('notebook-new')).toBe(false)
  expect(await has('menu-site')).toBe(true)
  await ui.press({ key: 'tab:files' })
  expect(await has('menu-site')).toBe(false)
  await ui.unmount()
})

test('picking an item does its work and closes the menu', async ($, on) => {
  const { open } = await begin($, on)
  const ui = await open('files')
  const cells = async () =>
    (await ui.findAll({ type: 'Button' })).filter(one => one.key?.startsWith('run:')).length

  await ui.press({ key: 'menu:insert' })
  await ui.press({ key: 'menu-code' })
  // It shows the notebook that it changed.
  expect(await cells()).toBe(2)
  expect(await ui.find({ key: 'menu-code' })).toBeUndefined()

  await ui.press({ key: 'menu:tools' })
  await ui.press({ key: 'menu-packages' })
  expect(await ui.find({ key: 'install-name' })).toBeDefined()
  await ui.press({ key: 'menu:runtime' })
  await ui.press({ key: 'stop' })
  expect(await ui.find({ key: 'stop-yes' })).toBeDefined()
  await ui.press({ key: 'stop-no' })
  await ui.unmount()
})

test('with no machine a menu leaves out what needs one', async ($, on) => {
  const { open } = await begin($, on, it => {
    it.machine = null
  })
  const ui = await open('notebook')
  await ui.press({ key: 'menu:runtime' })
  expect(await ui.find({ key: 'menu-type' })).toBeDefined()
  expect(await ui.find({ key: 'stop' })).toBeUndefined()
  expect(await ui.find({ key: 'menu-restart' })).toBeUndefined()
  await ui.unmount()
})

test('every tab draws under every menu, narrow and wide, on both sites', async ($, on) => {
  const { open } = await begin($, on, it => {
    it.folders.set('/content', [file('a.txt', 12)])
  })
  const ui = await open('notebook')
  for (const bodyColumns of [40, 82, 140]) {
    for (const tab of TABS) {
      await ui.press({ key: `tab:${tab}` })
      for (const name of MENUS) {
        await ui.press({ key: `menu:${name}` })
        await ui.redraw({ ...PANE.props, bodyColumns })
        expect(words(await ui.drawn())).not.toContain('could not be drawn')
      }
    }
    await ui.press({ key: 'menu:tools' })
    await ui.press({ key: 'menu-site' })
  }
  await ui.unmount()
})

test('the site theme changes every color, and is kept', async ($, on) => {
  const { open } = await begin($, on)
  const ui = await open('notebook')
  await ui.press({ key: 'menu:insert' })
  await ui.press({ key: 'menu-code' })
  const drawn = async () => JSON.stringify(await ui.drawn())
  expect(await drawn()).toContain(PALETTE.page[0])

  await ui.press({ key: 'menu:tools' })
  await ui.press({ key: 'menu-site' })
  const light = await drawn()
  for (const one of ['page', 'bar', 'sheet', 'text', 'chosen'] as const) {
    expect(light).toContain(PALETTE[one][1])
    expect(light).not.toContain(PALETTE[one][0])
  }
  await ui.unmount()

  const again = await open('notebook')
  expect(JSON.stringify(await again.drawn())).toContain(PALETTE.page[1])
  await again.unmount()
})

const job = (fields: Partial<Job> = {}): Job => ({
  name: 'demo',
  state: 'running',
  kind: 'build',
  started: 1000,
  updated: 1395,
  done: 66,
  total: 121,
  passed: null,
  failed: null,
  skipped: null,
  failures: [],
  now: null,
  tail: [],
  outcomes: '',
  ...fields,
})
const reading = (jobs: Job[]): Reading => ({
  t: 1400,
  up_s: 60,
  gpu: { name: 'Tesla T4', util: 0, mem_used_mb: 1, mem_total_mb: 2 },
  cpu: { util: 0 },
  ram: { used_mb: 1, total_mb: 2 },
  disk: { used_gb: 1, total_gb: 2 },
  hist: { gpu: [], gpu_mem: [], cpu: [], ram: [] },
  jobs,
})

test('the bottom line says what runs now, in each state', () => {
  const off: Watch = { ...NO_WATCH, cli: 'ok', statusAt: 0 }
  const on: Watch = {
    ...off,
    machine: { name: 'gpu1', hardware: 'T4', isBusy: false, lastRunAt: null },
    activeAt: 0,
    movedAt: 0,
    usage: { balance: 100, rate: 1.32 },
    reading: reading([]),
  }
  const of = (watch: Watch, now = 0) => nowLine(watch, now)

  expect(of(off)).toEqual({ text: 'No Colab machine is on', tone: 'plain' })
  expect(of({ ...off, cli: 'signed-out' })).toEqual({ text: 'Colab is signed out', tone: 'warn' })
  expect(of(on)).toEqual({ text: 'T4, idle, 1.32 units an hour', tone: 'plain' })
  expect(of({ ...on, reading: reading([job()]) })).toEqual({
    text: 'Building demo, 54%',
    tone: 'plain',
  })
  expect(of({ ...on, reading: reading([job({ kind: 'tests', failed: 2, passed: 64 })]) })).toEqual({
    text: '2 tests failed',
    tone: 'bad',
  })
  expect(of(on, 21 * 60_000)).toEqual({
    text: 'Idle for 21 min, 1.32 units an hour',
    tone: 'warn',
  })
})

test('the bottom line is drawn, and a press on it opens the monitor', async ($, on) => {
  const { open } = await begin($, on)
  const ui = await open('files')
  expect((await ui.find({ key: 'bar:now' }))?.props.label).toBe('T4, idle')
  await ui.press({ key: 'bar:now' })
  expect(words(await ui.drawn())).toContain('Nothing is running')
  await ui.unmount()
})

test('frame words are outlines, and one with an unknown letter is Text', async ($, on) => {
  const { it, open } = await begin($, on)
  it.folders.set('/content', [])
  const ui = await open('files')
  const markup = JSON.stringify(await ui.drawn())
  expect(markup).not.toContain('<text')
  expect(await ui.find({ type: 'Text', text: 'Files' })).toBeUndefined()

  it.folders.set('/content', [{ name: '\u6570\u636e', isFolder: true, size: null, changed: null }])
  await ui.press({ key: 'refresh' })
  await ui.press({ key: 'item:/content/\u6570\u636e' })
  it.folders.set('/content/\u6570\u636e', [])
  await ui.press({ key: 'item:/content/\u6570\u636e' })
  expect(await ui.find({ type: 'Text', text: '\u6570\u636e' })).toBeDefined()
  await ui.unmount()
})

test('a name too long for its place ends in an ellipsis inside it', () => {
  expect(fitted('short', 200, 18)).toBe('short')
  const cut = fitted('a very long notebook name.ipynb', 100, 18)
  expect(cut.endsWith('\u2026')).toBe(true)
  expect(wordWidth(cut, 18)).toBeLessThanOrEqual(100)
})

test('Python in its colors, nothing lost', () => {
  const source = 'x = f("a # b")  # note\n!ls -a\n\nif 1e-3: """two\nlines"""'
  const lines = highlighted(source)
  expect(lines.map(line => line.map(one => one.text).join('')).join('\n')).toBe(source)
  const paint = (text: string) => lines.flat().find(one => one.text === text)?.paint
  expect(paint('f')).toBe('codeCall')
  expect(paint('"a # b"')).toBe('codeString')
  expect(paint('# note')).toBe('codeComment')
  expect(paint('!ls -a')).toBe('codeMagic')
  expect(paint('if')).toBe('codeKeyword')
  expect(paint('lines"""')).toBe('codeString')
})

test('markdown in its blocks and runs', () => {
  const blocks = blocksOf(
    '# Top\none\ntwo\n\n* a\n  goes on\n1. b\n\n```py\nx = 1\n\ny\n```\n| a | b |\n|---|---|\n> said\n---\n```\nopen',
  )
  expect(blocks).toEqual([
    { kind: 'heading', level: 1, text: 'Top' },
    { kind: 'paragraph', text: 'one two' },
    { kind: 'item', mark: '\u2022', depth: 0, text: 'a goes on' },
    { kind: 'item', mark: '1.', depth: 0, text: 'b' },
    { kind: 'lines', text: 'x = 1\n\ny' },
    { kind: 'lines', text: '| a | b |\n|---|---|' },
    { kind: 'quote', text: 'said' },
    { kind: 'rule' },
    { kind: 'lines', text: 'open' },
  ])
  expect(runsOf('a **b** `c*d*` [e](https://f.g) snake_case_name *h*')).toEqual([
    { text: 'a ' },
    { text: 'b', style: 'strong' },
    { text: ' ' },
    { text: 'c*d*', style: 'code' },
    { text: ' ' },
    { text: 'e', href: 'https://f.g' },
    { text: ' snake_case_name ' },
    { text: 'h', style: 'soft' },
  ])
})

type Drawn = { type?: string; props?: Record<string, unknown>; children?: unknown[] }

/** The relative Boxes that the desktop app would paint under an absolute one beside them. */
function buried(node: unknown): number {
  const { children = [] } = (typeof node === 'object' && node !== null ? node : {}) as Drawn
  const boxes = children.map(one => (typeof one === 'object' ? (one as Drawn | null) : null))
  const isLoose = (one: Drawn | null | undefined) =>
    one?.type === 'Box' && one.props?.position === 'absolute'
  const lost = boxes.filter(
    (one, at) =>
      one?.type === 'Box' &&
      one.props?.position === 'relative' &&
      boxes.slice(0, at).some(isLoose) &&
      !(one.children ?? []).some(inner => isLoose(inner as Drawn)),
  )

  return lost.length + children.reduce<number>((sum, one) => sum + buried(one), 0)
}

test('nothing is painted under what it lies on, on any tab, under a menu or a question', async ($, on) => {
  const { open } = await begin($, on, it => {
    it.folders.set('/content', [file('a.txt', 12)])
  })
  const ui = await open('notebook')
  const layers = (node: unknown): number => {
    const { type, props, children = [] } = (node ?? {}) as Drawn

    return (type === 'Box' && props?.position === 'relative' ? 1 : 0) + (Array.isArray(children) ? children : []).reduce<number>((sum, one) => sum + (typeof one === 'object' ? layers(one) : 0), 0)
  }
  for (const tab of TABS) {
    await ui.press({ key: `tab:${tab}` })
    await ui.press({ key: 'menu:runtime' })
    const tree = await ui.drawn()
    expect(layers(tree)).toBeGreaterThan(5)
    expect(buried(tree)).toBe(0)
  }
  await ui.press({ key: 'stop' })
  expect(await ui.find({ key: 'stop-yes' })).toBeDefined()
  expect(buried(await ui.drawn())).toBe(0)
  await ui.unmount()
})
