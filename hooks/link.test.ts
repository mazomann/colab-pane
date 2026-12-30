import { expect, test } from 'claude-code/testing'
import type { ChildPiece, EngineInterface } from 'claude-code'

import { ask, getFile, putFile } from './link'
import type { Reply } from './link'

type Sent = { id: string; do: string; machine: string; remote: string; local: string }

// The link keeps its bridge between calls, so each test starts an hour after the one before.
let hours = 0

/** The engine as far as the link uses it: a bridge the test speaks for, `colab`, files, a clock. */
function world() {
  const pieces: ChildPiece[] = []
  let hungry: ((piece: ChildPiece) => void) | null = null
  const files = new Map<string, string>()
  const it = {
    time: ++hours * 3_600_000,
    canOpen: true,
    canSend: true,
    opened: 0,
    closed: 0,
    sent: [] as Sent[],
    colab: [] as string[],
    colabExit: 0,
    /** The bridge's answer to each request; null keeps it waiting. */
    answer: (_: Sent): object | null => ({ ok: true }),
    /** What a download puts in the local file. */
    remote: (_: string): string => '',
    late: [] as (() => void)[],
    files,
    say(piece: ChildPiece) {
      if (hungry) hungry(piece)
      else pieces.push(piece)
      hungry = null
    },
    tell(id: string, answer: object) {
      it.say({ stream: 'stdout', text: `${JSON.stringify({ id, ...answer })}\n` })
    },
    die: () => it.say({ exit: { code: 1, signal: null } }),
  }
  const arrive = (request: { do: string; remote: string; local: string }) => {
    if (request.do === 'get') files.set(request.local, it.remote(request.remote))
  }
  const $ = {
    plugin: { root: 'C:/mod' },
    env: { get: async (name: string) => (name === 'TEMP' ? 'C:/Temp' : 'C:/Users/me') },
    session: { id: async () => 'session-1' },
    clock: {
      now: async () => it.time,
      sleep: (ms: number) => {
        if (ms >= 600_000) return new Promise<void>(resolve => it.late.push(resolve))
        it.time += ms

        return Promise.resolve()
      },
    },
    fs: {
      exists: async () => true,
      read: async (path: string) => files.get(path) ?? '',
      write: async (path: string, text: string) => void files.set(path, text),
      remove: async (path: string) => void files.delete(path),
    },
    process: {
      run: async (argv: string[]) => {
        it.colab.push(argv.slice(1).join(' '))
        const [, verb = '', , , one = '', two = ''] = argv
        if (it.colabExit === 0 && verb === 'download') arrive({ do: 'get', remote: one, local: two })

        return { exitCode: it.colabExit, stdout: '', stderr: '' }
      },
      open: async ({ argv }: { argv: string[] }) => {
        it.opened++
        if (!it.canOpen) throw new Error('ENOENT')
        expect(argv).toEqual([
          'C:/Users/me/AppData/Roaming/uv/tools/google-colab-cli/Scripts/python.exe',
          'C:/mod/remote/bridge.py',
        ])

        return { token: 'child' }
      },
      send: async ({ text }: { text: string }) => {
        if (!it.canSend) throw new Error('closed')
        const request = JSON.parse(text) as Sent
        it.sent.push(request)
        const answer = it.answer(request)
        if (!answer) return
        if ('ok' in answer && answer.ok) arrive(request)
        it.tell(request.id, answer)
      },
      read: () => {
        const piece = pieces.shift()

        return piece ? Promise.resolve(piece) : new Promise(resolve => (hungry = resolve))
      },
      close: async () => void it.closed++,
    },
  } as unknown as EngineInterface

  return { it, $ }
}

const settle = async () => {
  for (let turn = 0; turn < 50; turn++) await Promise.resolve()
}

/** Ends the bridge, so the next test opens its own. */
async function leave(it: ReturnType<typeof world>['it']) {
  it.die()
  await settle()
}

test('many files at once go over one bridge, answered in any order', async () => {
  const { it, $ } = world()
  it.answer = () => null

  const ends = [1, 2, 3].map(number => getFile($, 'gpu1', `/content/${number}`, `C:/${number}`))
  const upload = putFile($, 'gpu1', 'C:/up', '/content/up')
  await settle()
  expect(it.opened).toBe(1)
  expect(it.sent.map(one => [one.do, one.machine, one.remote, one.local])).toEqual([
    ['get', 'gpu1', '/content/1', 'C:/1'],
    ['get', 'gpu1', '/content/2', 'C:/2'],
    ['get', 'gpu1', '/content/3', 'C:/3'],
    ['put', 'gpu1', '/content/up', 'C:/up'],
  ])

  const ids = it.sent.map(one => one.id)
  it.tell(ids[3] ?? '', { ok: true })
  it.tell(ids[2] ?? '', { ok: true })
  it.tell(ids[1] ?? '', { ok: false, why: 'missing' })
  // One answer in two pieces, with the start of nothing else behind it.
  const text = JSON.stringify({ id: ids[0], ok: true })
  it.say({ stream: 'stdout', text: text.slice(0, 9) })
  it.say({ stream: 'stderr', text: 'noise' })
  it.say({ stream: 'stdout', text: `${text.slice(9)}\n` })

  expect(await Promise.all([...ends, upload])).toEqual([true, false, true, true])
  expect(it.colab).toEqual([])
  await leave(it)
})

test('until the bridge has moved one file, its "missing" is checked with colab', async () => {
  const { it, $ } = world()
  it.answer = () => ({ ok: false, why: 'missing' })

  expect(await getFile($, 'gpu1', '/content/a', 'C:/a')).toBe(true)
  expect(it.colab).toEqual(['download -s gpu1 /content/a C:/a'])

  it.answer = () => ({ ok: true })
  await getFile($, 'gpu1', '/content/a', 'C:/a')
  it.answer = () => ({ ok: false, why: 'missing' })
  expect(await getFile($, 'gpu1', '/content/b', 'C:/b')).toBe(false)
  expect(it.colab).toHaveLength(1)
  await leave(it)
})

test('what the bridge fails at, colab does', async () => {
  const { it, $ } = world()
  it.answer = () => ({ ok: false, why: 'failed' })

  expect(await putFile($, 'gpu1', 'C:/a', '/content/a')).toBe(true)
  expect(it.colab).toEqual(['upload -s gpu1 C:/a /content/a'])
  it.colabExit = 1
  expect(await putFile($, 'gpu1', 'C:/a', '/content/a')).toBe(false)
  expect(it.opened).toBe(1)
  await leave(it)
})

test('a bridge that cannot start is not tried again for a minute', async () => {
  const { it, $ } = world()
  it.canOpen = false

  expect(await Promise.all([1, 2].map(() => getFile($, 'gpu1', '/a', 'C:/a')))).toEqual([true, true])
  expect(await getFile($, 'gpu1', '/a', 'C:/a')).toBe(true)
  expect(it.opened).toBe(1)
  expect(it.colab).toHaveLength(3)

  it.time += 61_000
  it.canOpen = true
  expect(await getFile($, 'gpu1', '/a', 'C:/a')).toBe(true)
  expect(it.opened).toBe(2)
  expect(it.colab).toHaveLength(3)
  await leave(it)
})

test('a bridge that dies hands all that waited to colab, and another starts later', async () => {
  const { it, $ } = world()
  it.answer = () => null

  const ends = [1, 2, 3].map(number => getFile($, 'gpu1', `/${number}`, `C:/${number}`))
  await settle()
  expect(it.sent).toHaveLength(3)
  it.die()

  expect(await Promise.all(ends)).toEqual([true, true, true])
  expect(it.colab).toHaveLength(3)
  expect(await getFile($, 'gpu1', '/4', 'C:/4')).toBe(true)
  expect(it.opened).toBe(1)

  it.time += 61_000
  it.answer = () => ({ ok: true })
  expect(await getFile($, 'gpu1', '/5', 'C:/5')).toBe(true)
  expect(it.opened).toBe(2)
  expect(it.colab).toHaveLength(4)
  await leave(it)
})

test('a bridge that talks nonsense, hangs or takes no input is closed', async () => {
  for (const kind of ['nonsense', 'null', 'hangs', 'closed'] as const) {
    const { it, $ } = world()
    it.answer = () => null
    it.canSend = kind !== 'closed'

    const end = getFile($, 'gpu1', '/a', 'C:/a')
    await settle()
    if (kind === 'nonsense') it.say({ stream: 'stdout', text: 'Traceback\n' })
    if (kind === 'null') it.say({ stream: 'stdout', text: 'null\n' })
    if (kind === 'hangs') it.late.forEach(ring => ring())

    expect(await end, kind).toBe(true)
    await settle()
    expect(it.colab, kind).toHaveLength(1)
    expect(it.closed, kind).toBe(1)
  }
})

test('ask sends the request and hands over each part until the last', async () => {
  const { it, $ } = world()
  const parts: string[] = [
    '',
    '{"isLast":false,"isOk":true,"output":"a"}',
    '{"isLast":false,"isOk":true,"output":"a"}',
    '{"isLast":fal',
    '{"isLast":true,"isOk":true,"output":"ab","exitCode":0}',
  ]
  it.remote = path => (path === '/content/.colab-watch/out/r1.json' ? (parts.shift() ?? '') : '')
  const requests: string[] = []
  it.answer = sent => {
    if (sent.do === 'put') requests.push(`${sent.remote} ${it.files.get(sent.local)}`)

    return { ok: true }
  }

  const heard: Reply[] = []
  const reply = await ask(
    $,
    'gpu1',
    { do: 'shell', command: 'ls', cwd: '/content' },
    { id: 'r1', onPart: async part => void heard.push(part) },
  )

  expect(reply?.output).toBe('ab')
  expect(heard.map(part => part.output)).toEqual(['a', 'ab'])
  expect(requests).toEqual([
    '/content/.colab-watch/in/r1.json {"id":"r1","do":"shell","command":"ls","cwd":"/content"}',
  ])
  expect([...it.files.keys()]).toEqual([])
  await leave(it)
})

test('ask gives up on silence, and at once when the request cannot be sent', async () => {
  const { it, $ } = world()
  const began = it.time
  expect(await ask($, 'gpu1', { do: 'interrupt' }, { timeoutMs: 5_000 })).toBeNull()
  expect(it.time - began).toBeGreaterThan(5_000)
  expect(it.time - began).toBeLessThan(8_000)
  await leave(it)

  const other = world()
  other.it.canOpen = false
  other.it.colabExit = 1
  expect(await ask(other.$, 'gpu1', { do: 'interrupt' })).toBeNull()
  expect(other.it.colab).toHaveLength(1)
})
