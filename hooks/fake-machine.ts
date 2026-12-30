// For the tests of the page and of the Files and Terminal tabs: a machine, this PC's files and Windows' boxes.
import { mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { Reply, Request } from './link'
import type { RemoteFile, Tab } from '../types'

export const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const NOW = Date.UTC(2026, 11, 30, 18, 0, 0)
/** The machine's clock is an hour behind this PC's. */
export const REMOTE_NOW = NOW / 1000 - 3600

export const PANE = {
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

const ON = (name: string) =>
  `[${name}] m-s-usw1b11-20afrd58znnfq | Hardware: T4 | Shape: Standard | Variant: GPU | Status: IDLE\n`
const reading = (t: number) => ({
  v: 1,
  t,
  up_s: 60,
  gpu: null,
  cpu: { util: 5, cores: 2 },
  ram: { used_mb: 1, total_mb: 2 },
  disk: { used_gb: 61, total_gb: 236 },
  hist: { gpu: [], gpu_mem: [], cpu: [], ram: [] },
  jobs: [],
})

type Asked = Request & { id: string }
type Answer = Partial<Reply> | null

export const file = (name: string, size: number, changed = REMOTE_NOW - 7200): RemoteFile => ({
  name,
  isFolder: false,
  size,
  changed,
})
export const folder = (name: string): RemoteFile => ({
  name,
  isFolder: true,
  size: null,
  changed: REMOTE_NOW - 86400 * 3,
})

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const utf8 = (text: string) => new TextEncoder().encode(text)
const tidy = (path: string) => path.replaceAll('\\', '/')

export async function begin(
  $: Engine,
  on: On,
  set: (it: ReturnType<typeof world>['it']) => void = () => {},
) {
  const { it, clock } = world(on)
  set(it)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()

  return {
    it,
    clock,
    /** Opens one tab on one surface and lets it load. */
    open: async (tab: Tab, surface: (typeof SURFACES)[number] = 'desktop') => {
      const ui = await $.ui.mount({ ...PANE, surface })
      await ui.press({ key: `tab:${tab}` })
      await clock.advance(2_000)

      return ui
    },
  }
}

function world(on: On) {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  const it = {
    /** Null while no machine is on. */
    machine: 'gpu1' as string | null,
    folders: new Map<string, RemoteFile[]>([['/content', []]]),
    /** What files on the machine hold, by path. */
    remote: new Map<string, Uint8Array>(),
    local: new Map<string, Uint8Array>(),
    asked: [] as Asked[],
    /** Answers a request in place of the machine; null leaves it waiting for `reply`. */
    answer: undefined as ((asked: Asked) => Answer | undefined) | undefined,
    reply: (id: string, reply: Partial<Reply>) => {
      const whole = { isLast: true, isOk: true, ...reply }
      it.remote.set(`/content/.colab-watch/out/${id}.json`, utf8(JSON.stringify(whole)))
    },
    /** Names on their way from, and paths on their way to, that fail. */
    broken: new Set<string>(),
    brokenTo: new Set<string>(),
    /** How long each file takes. */
    transferMs: 0,
    /** The header's action lines as last written. */
    actions: null as unknown,
    /** What the person picks in Windows' own boxes. */
    picked: [] as string[],
    saveTo: undefined as string | undefined,
    saveScripts: [] as string[],
    isPictureBad: false,
    put: (path: string, text: string) => it.remote.set(path, utf8(text)),
    text: (path: string) => new TextDecoder().decode(it.remote.get(path)),
  }

  function obey(asked: Asked): Answer {
    if (asked.do === 'list') {
      const entries = it.folders.get(asked.path)

      return entries ? { entries } : { isOk: false, error: 'no such folder' }
    }
    if (asked.do === 'delete' || asked.do === 'mkdir') {
      const cut = asked.path.lastIndexOf('/')
      const name = asked.path.slice(cut + 1)
      const parent = asked.path.slice(0, cut)
      const rest = (it.folders.get(parent) ?? []).filter(one => one.name !== name)
      it.folders.set(parent, asked.do === 'mkdir' ? [...rest, folder(name)] : rest)

      return {}
    }

    return asked.do === 'shell' ? { exitCode: 0, output: '', cwd: asked.cwd } : {}
  }

  function transfer(argv: readonly string[]) {
    const [, verb, , , from = '', to = ''] = argv
    if (it.broken.has(from.split(/[\\/]/).pop() ?? '') || it.brokenTo.has(to)) return false
    if (verb === 'upload') {
      const bytes = it.local.get(tidy(from))
      if (!bytes) return false
      if (!to.startsWith('/content/.colab-watch/in/')) {
        it.remote.set(to, bytes)

        return true
      }
      const asked = JSON.parse(new TextDecoder().decode(bytes)) as Asked
      it.asked.push(asked)
      const own = it.answer?.(asked)
      const reply = own === undefined ? obey(asked) : own
      if (reply) it.reply(asked.id, reply)

      return true
    }
    if (from.endsWith('/status.json')) {
      it.local.set(tidy(to), utf8(JSON.stringify(reading((clock.now() - 3_600_000) / 1000))))

      return true
    }
    const bytes = it.remote.get(from)
    if (bytes) it.local.set(tidy(to), bytes)

    return bytes !== undefined
  }

  function powershell(script: string, env: Record<string, string | undefined>) {
    if (script.includes('OpenFileDialog')) return it.picked.join('\r\n')
    if (script.includes('SaveFileDialog')) {
      it.saveScripts.push(script)

      return it.saveTo ?? ''
    }
    if (it.isPictureBad) return null
    const png = new Uint8Array(40)
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
    png.set([0, 0, 0, 80], 16)
    png.set([0, 0, 0, 40], 20)
    it.local.set(tidy(env.PANE_TO ?? ''), png)

    return ''
  }

  const done = { value: undefined }
  on('env.get', (_, e) => ({ value: e.name === 'TEMP' ? 'C:/Temp' : 'C:/Users/me' }))
  on('state.set', (_, e, next) => {
    if (e.key === 'actions') it.actions = e.value

    return next(e)
  })
  on('session.id', () => ({ value: 'session-1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => done)
  on('ui.status', () => done)
  on('ui.scroll', () => ({}))
  on('fs.exists', () => ({ value: true }))
  on('fs.write', (_, e) => {
    it.local.set(tidy(e.path), utf8(e.text))

    return done
  })
  on('fs.remove', (_, e) => {
    it.local.delete(tidy(e.path))

    return done
  })
  on('fs.stat', (_, e) => {
    const size = it.local.get(tidy(e.path))?.length ?? 0

    return { value: { kind: 'file', size, mtimeMs: 0, isLink: false } }
  })
  on('fs.read', (_, e) => {
    const bytes = it.local.get(tidy(e.path))
    if (!bytes) throw new Error('fs.read failed: ENOENT')

    return { value: e.as === 'bytes' ? { base64: base64(bytes) } : new TextDecoder().decode(bytes) }
  })
  on('process.run', async (_, e) => {
    const ran = (exitCode: number, stdout: string) => ({
      value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    })
    if (e.argv[0] === 'powershell') {
      const out = powershell(e.argv.at(-1) ?? '', e.init?.env ?? {})

      return out === null ? ran(1, '') : ran(0, out)
    }
    if (e.argv[1] === 'status')
      return ran(0, it.machine ? ON(it.machine) : '[colab] No active sessions.\n')
    if (e.argv[1] === 'usage')
      return ran(0, 'Current balance: 194 compute units\nUsage rate: 0.00/hr\n')

    if (it.transferMs > 0) await clock.sleep(it.transferMs)

    return ran(it.machine && transfer(e.argv) ? 0 : 1, '')
  })

  return { it, clock }
}

/** Every word in a drawing, top to bottom. */
export function words(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(words).join('\n')
  if (typeof node !== 'object' || node === null) return ''
  const {
    type,
    props = {},
    children = [],
  } = node as {
    type?: string
    props?: Record<string, unknown>
    children?: unknown
  }
  if (type === 'Text') return [children, props.children].flat(3).map(words).join('')
  const own = [props.label, props.alt, props.value]

  return [...own.filter(one => typeof one === 'string'), words(props.children), words(children)]
    .filter(one => one !== '')
    .join('\n')
}
