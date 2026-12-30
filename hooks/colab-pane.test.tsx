import { expect, mock, test } from 'claude-code/testing'
import type { Engine, MockClock } from 'claude-code/testing'
import type { On } from 'claude-code'

import { PALETTE } from './look'

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const
const NOW = Date.UTC(2026, 11, 30, 18, 0, 0)
const MINUTE = 60_000
const ENDPOINT = 'm-s-usw1b11-20afrd58znnfq'
const SECRET = 'ya29.a0AfB_byC1234567890abcdef'
const OFF = '[colab] No active sessions.\n'

const PANE = {
  plugin: 'colab-pane',
  component: 'Pane',
  requestId: 'colab',
  props: {
    title: 'Colab',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const machine = (status = 'IDLE', hardware = 'T4', name = 'gpu1') =>
  `[${name}] ${ENDPOINT} | Hardware: ${hardware} | Shape: Standard | Variant: GPU | Status: ${status}\n`
const BUSY = machine('BUSY (exec(C:/work/build.py))')

type Fields = Record<string, unknown>

const job = (fields: Fields = {}): Fields => ({
  name: 'suites',
  state: 'running',
  started: 1000,
  updated: 1395,
  kind: 'tests',
  done: 412,
  total: 818,
  passed: 411,
  failed: 0,
  skipped: 1,
  failures: [],
  now: 'ParquetReaderTest.UserBounds',
  tail: ['[ RUN      ] ParquetReaderTest.UserBounds'],
  ...fields,
})

const reading = (jobs: Fields[], fields: Fields = {}): Fields => ({
  v: 1,
  t: 1400,
  up_s: 5400,
  gpu: { name: 'Tesla T4', util: 0, mem_used_mb: 9120, mem_total_mb: 15360, temp_c: 61 },
  cpu: { util: 5, cores: 8 },
  ram: { used_mb: 18200, total_mb: 52000 },
  disk: { used_gb: 61, total_gb: 236 },
  hist: { gpu: [], gpu_mem: [], cpu: [], ram: [] },
  jobs,
  ...fields,
})

const failing = job({
  passed: 409,
  failed: 2,
  failures: ['ParquetWriterTest.Durations', 'NzMapTest/12.NzMapTypes'],
})
const passed = job({ state: 'done', done: 818, passed: 817, now: null })

/** The engine beneath the mod: a `colab` CLI, files, a clock, and what was shown. */
function world(on: On, clock: MockClock) {
  const files = new Map<string, string>()
  const it = {
    status: OFF,
    statusExit: 0,
    isInstalled: true,
    usage: 'Current balance: 194.14 compute units\nUsage rate: 2.17/hr\nActive assignments: 1\n',
    /** What the next download brings; null is no such file. */
    file: null as Fields | null,
    /** Set, the machine's clock runs, so each download is a new reading. */
    isMoving: true,
    delay: 0,
    running: 0,
    mostRunning: 0,
    calls: [] as { verb: string; argv: readonly string[]; at: number; init: Fields }[],
    toasts: [] as string[],
    line: undefined as string | undefined,
    opened: 0,
    /** How long one command takes, past `delay`. */
    delays: {} as Record<string, number>,
    /** What a command says when it fails, by its name; `new`, `stop`, `exec` and the like. */
    fails: {} as Record<string, string>,
    /** Requests the reporter was asked, and what it answers. */
    asked: [] as Fields[],
    answer: (_asked: Fields): Fields | null => ({ isOk: true }),
    finish: (asked: Fields, reply: Fields) => {
      files.set(`out-${asked.id}`, JSON.stringify({ isLast: true, isOk: true, ...reply }))
    },
    /** What `exec` of remote/variables.py prints. */
    variables: 'COLAB_PANE {"rows": [], "more": 0}\n',
    saveTo: '',
    /** Each `drivemount`: what it prints, then after Enter; and what it was sent. */
    mounts: [] as { first: string; then: string }[],
    browser: '',
    sent: 0,
    count: (verb: string) => it.calls.filter(call => call.verb === verb).length,
  }
  let moved = 0

  on('env.get', (_, e) => ({ value: e.name === 'TEMP' ? 'C:/Temp' : 'C:/Users/me' }))
  on('session.id', () => ({ value: 'session-1' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => {
    it.opened++

    return { value: { isPlaced: true } }
  })
  on('ui.toast', (_, e) => {
    it.toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.status', (_, e) => {
    it.line = e.text

    return { value: undefined }
  })
  on('fs.exists', () => ({ value: it.isInstalled }))
  // The engine hands a path on in Windows form.
  on('fs.read', (_, e) => ({ value: files.get(e.path.replaceAll('\\', '/')) ?? '' }))
  on('fs.write', (_, e) => {
    files.set(e.path.replaceAll('\\', '/'), e.text)

    return { value: undefined }
  })
  mock.store(on)
  const pieces: Fields[] = []
  let mount = 0
  on('process.open', (_, e) => {
    it.browser = e.env?.BROWSER ?? ''
    pieces.push({ stream: 'stdout', text: it.mounts[mount]?.first ?? '' })
    if (!it.mounts[mount]?.then) pieces.push({ exit: { code: 0, signal: null } })

    return { value: { token: 'child-1' } } as never
  })
  on('process.read', () => ({ value: pieces.shift() }) as never)
  on('process.send', () => {
    it.sent++
    pieces.push({ stream: 'stdout', text: it.mounts[mount++]?.then }, { exit: { code: 0, signal: null } })

    return { value: undefined } as never
  })
  on('process.close', () => ({ value: undefined }) as never)
  on('process.run', async (_, e) => {
    const said = (exitCode: number, stdout: string) => ({
      value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
    })
    if (e.argv[0] === 'powershell') return said(0, it.saveTo)
    if (!it.isInstalled) throw new Error('ENOENT')
    const verb = e.argv[1] ?? ''
    const box = /\/\.colab-watch\/(in|out)\/(.+)\.json$/.exec(e.argv.slice(2).join(' ').split(' ').find(one => one.includes('/.colab-watch/')) ?? '')
    if (box) {
      const at = (path?: string) => (path ?? '').replaceAll('\\', '/')
      if (box[1] === 'in') {
        const asked = JSON.parse(files.get(at(e.argv[4])) ?? '{}') as Fields
        it.asked.push(asked)
        const reply = it.answer(asked)
        if (reply) files.set(`out-${box[2]}`, JSON.stringify({ isLast: true, isOk: true, ...reply }))

        return said(0, '')
      }
      const reply = files.get(`out-${box[2]}`)
      if (reply) files.set(at(e.argv.at(-1)), reply)

      return said(reply ? 0 : 1, '')
    }
    const wait = it.delays[verb]
    if (wait) {
      it.calls.push({ verb, argv: e.argv, at: clock.now(), init: { ...e.init } })
      await clock.sleep(wait)
    }
    if (it.fails[verb] !== undefined) {
      if (!wait) it.calls.push({ verb, argv: e.argv, at: clock.now(), init: { ...e.init } })

      return said(1, it.fails[verb])
    }
    if (['new', 'stop', 'restart-kernel', 'log', 'url', 'pay'].includes(verb)) {
      if (!wait) it.calls.push({ verb, argv: e.argv, at: clock.now(), init: { ...e.init } })
      if (verb === 'stop') it.status = OFF
      if (verb === 'new') {
        const type = String(e.argv[5] ?? 'CPU').toUpperCase()
        it.status = machine('IDLE', type.startsWith('--') ? 'CPU' : type, String(e.argv[3]))
      }

      return said(0, verb === 'url' ? `https://colab.research.google.com/?dbu=${ENDPOINT}\n` : '')
    }
    if (verb === 'exec' && e.argv[5]?.endsWith('variables.py')) return said(0, it.variables)
    it.calls.push({ verb, argv: e.argv, at: clock.now(), init: { ...e.init } })
    it.running++
    it.mostRunning = Math.max(it.mostRunning, it.running)
    // What was true as the command left, however late it answers.
    const { status } = it
    if (it.delay > 0) await clock.sleep(it.delay)
    it.running--

    const answer = (exitCode: number, stdout: string, stderr = '') => ({
      value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false },
    })
    if (verb === 'status') {
      return it.statusExit === 0 ? answer(0, status) : answer(it.statusExit, '', status)
    }
    if (verb === 'usage') return answer(0, it.usage)
    if (verb === 'download') {
      if (!it.file) return answer(1, "[colab] Download failed: 404 https://x.colab.dev/?token=abc\n")
      if (it.isMoving) moved = (clock.now() - NOW) / 1000
      const t = Number(it.file.t) + moved
      const jobs = (it.file.jobs as Fields[]).map(one => ({
        ...one,
        updated: one.state === 'running' ? t - 5 : one.updated,
      }))
      files.set(e.argv.at(-1) ?? '', JSON.stringify({ ...it.file, t, jobs }))

      return answer(0, '[colab] Downloaded\n')
    }

    return answer(0, 'watch started\n')
  })

  return it
}

type World = ReturnType<typeof world>

async function begin($: Engine, on: On, set: (it: World) => void = () => {}) {
  const clock = mock.clock(on, { now: NOW })
  const it = world(on, clock)
  set(it)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()

  return { it, clock }
}

/** Every word in a drawing, a Progress's figures included. */
function words(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(words).join('\n')
  if (typeof node !== 'object' || node === null) return ''
  const { type, props = {}, children = [] } = node as Fields & { props?: Fields }
  if (type === 'Text') return [children, props.children].flat(3).map(words).join('')
  const own = [props.label, props.valueText, props.alt, type === 'Svg' ? undefined : props.source]

  return [...own.filter(one => typeof one === 'string'), words(props.children), words(children)]
    .filter(one => one !== '')
    .join('\n')
}

/** Draws the Monitor tab on each surface, or the `tab` last open, and checks what it says, in order. */
async function expectPane(
  $: Engine,
  says: string[],
  neverSays: string[] = [],
  tab: 'now' | 'as it is' = 'now',
) {
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    if (tab === 'now') await ui.press({ key: 'tab:now' })
    const tree = await ui.drawn()
    const text = words(tree)
    const markup = JSON.stringify(tree).replaceAll('http://www.w3.org/2000/svg', '')
    for (const one of [ENDPOINT, '://', SECRET]) {
      if (markup.includes(one)) throw new Error(`${surface}: "${one}" is in the drawing`)
    }
    let from = 0
    for (const one of says) {
      const at = text.indexOf(one, from)
      if (at < 0) throw new Error(`${surface}: no "${one}" in its place in:\n${text}`)
      from = at
    }
    for (const one of [...neverSays, ENDPOINT, '20afrd58znnfq', '://', SECRET, '\u2014']) {
      if (text.includes(one)) throw new Error(`${surface}: "${one}" is drawn in:\n${text}`)
    }
    await ui.unmount()
  }
}

test('no machine ever: says so, with the balance', async ($, on) => {
  const { it } = await begin($, on)

  await expectPane(
    $,
    ['No Colab machine is on', '194 units left', 'fills in when one starts'],
    ['went away', 'GPU', 'an hour'],
  )
  expect(it.opened).toBe(0)
  expect(it.count('download')).toBe(0)
})

test('before the first answer it is looking, not saying none is on', async ($, on) => {
  await begin($, on, it => {
    it.delay = 20_000
  })

  await expectPane($, ['Looking for a Colab machine'], ['No Colab machine'])
})

test('connecting: the machine is named, the numbers are waited for', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = BUSY
  })

  await expectPane($, ['T4', 'busy', '2.17 units an hour, 194 left', 'Connecting to the machine'])
  expect(it.opened).toBe(0)

  await clock.advance(MINUTE)
  await expectPane($, ['Connecting to the machine', 'A busy machine can delay'])
  expect(it.opened).toBe(0)
})

test('building: how far, what file, how long, and when it should end', async ($, on) => {
  const build = { name: 'build9', kind: 'build', done: 450, total: 900, passed: null, failed: null }
  const { it } = await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job({ ...build, skipped: null, now: 'parquet.cu.o' })])
  })

  await expectPane(
    $,
    [
      'Tesla T4, busy, on for 1 h 30 min',
      '2.17 units an hour, 194 left',
      'Building, 50% done',
      'Building build9',
      '450 of 900',
      'parquet.cu.o',
      '6 min so far, about 6 min left',
      'GPU memory',
      '59%',
    ],
    ['passed', 'failed'],
  )
  expect(it.line).toBe('Colab: build9 450/900')
})

test('no time left is given on too little progress', async ($, on) => {
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job({ done: 20, passed: 20, skipped: 0 })])
  })

  await expectPane($, ['20 of 818', '6 min so far'], ['left\n6', 'about'])
})

test('testing and passing', async ($, on) => {
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job()])
  })

  await expectPane(
    $,
    ['Testing, all passing', '412 of 818', 'UserBounds', '411 passed', '0 failed', '1 skipped'],
    ['Failed tests'],
  )
})

test('testing with failures: the failure comes first, in the error color', async ($, on) => {
  const { it } = await begin($, on, it => {
    it.status = BUSY
    it.file = reading([failing])
  })

  await expectPane($, [
    '2 tests failed',
    'suites is still running',
    'ParquetWriterTest.Durations',
    'NzMapTest/12.NzMapTypes',
    '412 of 818',
    '409 passed',
    '2 failed',
  ])
  expect(it.line).toBe('Colab: suites 412/818, 2 failed')

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const titles = (await ui.findAll({ type: 'Text' })).filter(one => one.props.size === 'title')
    expect(titles[0]?.text).toBe('2 tests failed')
    expect(titles[0]?.props.color).toBe(surface === 'desktop' ? PALETTE.badText[0] : 'error')
    await ui.unmount()
  }
})

test('more than 8 failed tests: 8 names, then how many more', async ($, on) => {
  const failures = Array.from({ length: 20 }, (_, n) => `Suite.Case${n + 1}`)
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job({ failed: 31, failures })])
  })

  await expectPane($, ['31 tests failed', 'Suite.Case8', 'and 23 more'], ['Suite.Case9'])
})

test('an earlier job that failed stays above the levels and the log', async ($, on) => {
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([
      job(),
      { ...failing, name: 'unit', state: 'failed', updated: 800 },
      { ...passed, name: 'smoke', updated: 200 },
    ])
  })

  await expectPane($, [
    'Testing, all passing',
    'unit: 2 of 818 tests failed',
    'ParquetWriterTest.Durations',
    'GPU memory',
    'Log of suites',
    'Other jobs',
    'smoke passed, 818 tests',
  ])
})

test('finished: what passed and when', async ($, on) => {
  await begin($, on, it => {
    it.status = machine()
    it.file = reading([{ ...passed, updated: 1220 }])
  })

  await expectPane(
    $,
    ['Tesla T4, idle', 'suites passed', '818 tests', '3 min ago', '817 passed'],
    ['Idle for', 'so far', '412 of'],
  )
})

test('a build that failed shows more of its log at once', async ($, on) => {
  const tail = Array.from({ length: 12 }, (_, n) => `line ${n + 1};`)
  const build = { name: 'build9', kind: 'build', passed: null, failed: null, skipped: null }
  await begin($, on, it => {
    it.status = machine()
    it.file = reading([job({ ...build, state: 'failed', updated: 1340, tail })])
  })

  await expectPane($, ['build9 failed', 'Log of build9', 'line 5;', 'line 12;'], ['line 4;'])
})

test('a job that ended with no verdict is not called done', async ($, on) => {
  await begin($, on, it => {
    it.status = machine()
    it.file = reading([job({ state: 'ended', updated: 1340 })])
  })

  await expectPane($, ['suites stopped', 'does not say whether it worked'], ['passing', 'suites passed'])
})

test('on but idle for 10 minutes: says what it spends for nothing', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([{ ...passed, updated: 900 }])
  })
  await expectPane($, ['suites passed', '8 min ago'], ['Idle for'])

  await clock.advance(3 * MINUTE)
  await expectPane($, [
    '2.17 units an hour, 194 left',
    'Idle for 11 min',
    'spending 2.17 units an hour for nothing, about 0.4 so far',
    'suites passed',
  ])
  expect(it.toasts).toEqual([])
  expect(it.line).toBeUndefined()
})

test('idle after a failure: the failure leads and the spending still shows', async ($, on) => {
  await begin($, on, it => {
    it.status = machine()
    it.file = reading([{ ...failing, state: 'failed', updated: 100 }])
  })

  await expectPane($, [
    '2 tests failed',
    'Idle for 21 min',
    'for nothing',
    'ParquetWriterTest.Durations',
  ])
})

test('a machine that costs nothing is not called wasteful', async ($, on) => {
  await begin($, on, it => {
    it.status = machine('IDLE', 'CPU')
    it.usage = it.usage.replace('2.17', '0.00')
    it.file = reading([], { gpu: null })
  })

  await expectPane($, ['CPU only', 'No cost right now, 194 left', 'Idle for 1 h 30 min', 'costs nothing'],
    ['for nothing', 'GPU'],
  )
})

test('a kernel busy without a log is not called idle', async ($, on) => {
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([{ ...passed, updated: 100 }])
  })
  await expectPane($, ['suites passed'], ['Idle for'])
})

test('code that ran without a log a moment ago counts against idle', async ($, on) => {
  const at = new Date(NOW - 4 * MINUTE)
  const two = (n: number) => String(n).padStart(2, '0')
  const day = [at.getFullYear(), two(at.getMonth() + 1), two(at.getDate())].join('-')
  const time = [at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join(':')
  await begin($, on, it => {
    it.status = `${machine()}  Last Execution: C:/work/pip.py at ${day} ${time}\n`
    it.file = reading([{ ...passed, updated: 100 }])
  })

  await expectPane($, ['suites passed', '21 min ago'], ['Idle for'])
})

test('starting the watcher does not count as work', async ($, on) => {
  await begin($, on, it => {
    it.status = machine('BUSY (exec(C:/mods/colab-pane/remote/start.py))')
    it.file = reading([{ ...passed, updated: 100 }])
  })

  await expectPane($, ['Tesla T4, idle', 'Idle for 21 min'])
})

test('readings gone old: says so and how old, and keeps them', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job()])
  })
  it.isMoving = false
  await clock.advance(4 * MINUTE)

  await expectPane(
    $,
    ['No news for 4 min', 'machine is not answering', '412 of 818', '411 passed', '59%'],
    ['all passing', 'about'],
  )
  expect(it.line).toBe('Colab: suites 412/818, no news')
})

test('Colab itself unreachable: the numbers are marked old', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([{ ...passed, updated: 1220 }])
  })
  it.statusExit = 1
  it.status = 'ConnectionError: https://colab.research.google.com/tun?token=abc'
  await clock.advance(2 * MINUTE)

  await expectPane($, ['suites passed', 'Cannot reach Colab', '2 min old', '817 passed'])
})

test('machine gone: the last results stay, with when it went', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([{ ...failing, state: 'failed', done: 818, updated: 1220 }])
  })
  it.status = OFF
  await clock.advance(30_000)
  const downloads = it.count('download')
  await clock.advance(12 * MINUTE)

  await expectPane(
    $,
    [
      'No Colab machine is on',
      '194 units left',
      'went away 12 min ago',
      'suites: 2 of 818 tests failed',
      'ParquetWriterTest.Durations',
      '409 passed',
      'Log of suites',
    ],
    ['GPU memory', 'units an hour, ', 'Idle for', 'fills in when'],
  )
  expect(it.count('download')).toBe(downloads)
})

test('machine gone mid job with failures: they are still counted, and once', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = BUSY
    it.file = reading([failing])
  })
  it.status = OFF
  await clock.advance(MINUTE)

  const says = 'suites was still running at 412 of 818, 2 failed'
  await expectPane($, ['No Colab machine is on', says, 'ParquetWriterTest.Durations'])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.findAll({ type: 'Text', text: says })).toHaveLength(1)
  await ui.unmount()
})

test('two jobs at once: the second is said to run, failures and all', async ($, on) => {
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job(), { ...failing, name: 'unit' }, job({ name: 'sync', kind: 'other' })])
  })

  await expectPane($, [
    'Testing, all passing',
    'unit is running, 412 of 818, 2 failed',
    'ParquetWriterTest.Durations',
    'Other jobs',
    'sync is running, 412 of 818',
  ])
})

test('machine gone mid job: the job is not left looking alive', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job()])
  })
  it.status = OFF
  await clock.advance(MINUTE)

  await expectPane(
    $,
    ['No Colab machine is on', 'suites was still running at 412 of 818'],
    ['so far', 'all passing'],
  )
  expect(it.line).toBeUndefined()
  expect(it.toasts).toEqual(['The Colab machine went away while suites was running.'])
})

test('the colab command missing: how to install it', async ($, on) => {
  const { it } = await begin($, on, it => {
    it.isInstalled = false
  })

  await expectPane(
    $,
    ['The colab command is missing', 'uv tool install google-colab-cli'],
    ['No Colab machine'],
  )
  expect(it.toasts).toEqual([])
})

test('signed out: how to sign in, and never the sign-in link', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.statusExit = 1
    it.status = `To authorize colab-cli, visit this URL in any browser:\n  https://accounts.google.com/o?client_id=1\nEOFError`
  })

  await expectPane($, ['Colab is signed out', 'colab status'], ['No Colab machine', 'accounts'])
  await clock.advance(MINUTE)
  expect(it.count('usage') + it.count('download')).toBe(0)
})

test('links, tokens and machine ids in a log are never drawn', async ($, on) => {
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([
      job({
        now: `fetch https://example.com/a?token=abc`,
        failed: 1,
        failures: [`Net.Case ${ENDPOINT}`],
        tail: [
          `GET https://${ENDPOINT}.prod.colab.dev/x`,
          `Authorization: Bearer ${SECRET}`,
          `key ${SECRET} on 8080-${ENDPOINT}.prod`,
        ],
      }),
    ])
  })

  await expectPane($, ['1 test failed', 'Net.Case', '(link)', '(hidden)', '(machine id)'], ['?token'])
})

test('the log opens and closes with its button', async ($, on) => {
  const tail = Array.from({ length: 12 }, (_, n) => `line ${n + 1};`)
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job({ tail })])
  })

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    await ui.press({ key: 'tab:now' })
    expect(await ui.find({ type: 'Text', text: 'line 9;' })).toBeUndefined()
    await ui.press({ key: 'log' })
    expect(await ui.find({ type: 'Text', text: 'line 1;' })).toBeDefined()
    await ui.press({ key: 'log' })
    expect(await ui.find({ type: 'Text', text: 'line 9;' })).toBeUndefined()
    await ui.unmount()
  }
})

test('minimized to a widget it draws the headline and the progress alone', async ($, on) => {
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([failing])
  })

  const ui = await $.ui.mount({
    ...PANE,
    surface: 'desktop',
    props: { ...PANE.props, placement: 'widget' },
  })
  const text = words(await ui.drawn())
  expect(text).toContain('2 tests failed')
  expect(text).toContain('412 of 818')
  expect(text.includes('GPU memory')).toBe(false)
  await ui.unmount()
})

test('/colab opens the pane', async ($, on) => {
  const { it } = await begin($, on)
  await $.command.run({ command: 'colab', args: '' } as never)
  expect(it.opened).toBe(1)
})

test('no second colab command starts while one runs', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job()])
    it.delay = 14_000
  })
  await clock.advance(5 * MINUTE)

  expect(it.mostRunning).toBe(1)
  expect(it.count('download')).toBeGreaterThan(3)
  for (const { argv, init } of it.calls) {
    expect(argv[0]).toBe('C:/Users/me/.local/bin/colab.exe')
    expect(Number(init.timeoutMs)).toBeLessThanOrEqual(45_000)
    expect(init.env).toEqual({ PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' })
  }
})

test('a command an earlier copy of the mod left running is waited for', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const it = world(on, clock)
  let isHeld = true
  on('state.get', { plugin: 'colab-pane', key: 'plan' }, (_, e, next) =>
    isHeld
      ? {
          value: {
            value: {
              shape: 'plan-1',
              value: { statusAt: null, usageAt: null, readAt: null, startAt: null, heldUntil: NOW + 20_000 },
            },
            version: 1,
          },
        }
      : next(e),
  )
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(15_000)
  expect(it.calls).toEqual([])

  isHeld = false
  await clock.advance(10_000)
  expect(it.count('status')).toBe(1)
})

test('polls at the pace the machine calls for', async ($, on) => {
  const { it, clock } = await begin($, on)
  await clock.advance(5 * MINUTE)
  expect(it.count('status')).toBe(11)
  expect(it.count('usage')).toBe(2)

  it.status = machine()
  it.file = reading([passed])
  await clock.advance(30_000)
  // One more when a machine appears.
  expect(it.count('usage')).toBe(3)

  let before = it.count('download')
  await clock.advance(5 * MINUTE)
  expect(it.count('download') - before).toBe(10)

  it.status = BUSY
  await clock.advance(30_000)
  before = it.count('download')
  await clock.advance(5 * MINUTE)
  expect(it.count('download') - before).toBe(30)
})

test('the watcher is started when status.json is missing, at most once a minute', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
  })
  expect(it.calls.map(call => call.verb)).toEqual(['status', 'usage', 'download', 'status', 'upload', 'exec'])
  const [upload, exec] = it.calls.slice(-2)
  expect(upload?.argv.slice(2, 4)).toEqual(['-s', 'gpu1'])
  expect(upload?.argv[4]).toMatch(/\/remote\/watch\.py$/)
  expect(upload?.argv[5]).toBe('/content/.colab-watch-watch.py')
  expect(exec?.argv.slice(2, 5)).toEqual(['-s', 'gpu1', '-f'])
  expect(exec?.argv[5]).toMatch(/\/remote\/start\.py$/)
  expect(exec?.argv.slice(6)).toEqual(['--timeout', '30'])

  await clock.advance(5 * MINUTE)
  const starts = it.calls.filter(call => call.verb === 'exec').map(call => call.at)
  expect(starts.length).toBeGreaterThan(3)
  for (const [n, at] of starts.entries()) {
    expect(at - (starts[n - 1] ?? -Infinity)).toBeGreaterThanOrEqual(MINUTE)
  }

  it.file = reading([job()])
  const before = it.count('exec')
  await clock.advance(5 * MINUTE)
  expect(it.count('exec') - before).toBeLessThanOrEqual(1)
  await expectPane($, ['Testing, all passing'])
})

test('the watcher is started again when its clock stops', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([job()])
  })
  expect(it.count('exec')).toBe(0)
  it.isMoving = false
  await clock.advance(20_000)
  expect(it.count('exec')).toBe(1)
})

test('an older watcher is replaced, at most once a minute, while its numbers still show', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([job()], { hist: undefined })
  })
  expect(it.count('exec')).toBe(1)
  await clock.advance(50_000)
  expect(it.count('exec')).toBe(1)
  await expectPane($, ['Testing, all passing', '59%'])
  await clock.advance(20_000)
  expect(it.count('exec')).toBe(2)

  it.file = reading([job()])
  await clock.advance(20_000)
  const before = it.count('exec')
  await clock.advance(5 * MINUTE)
  expect(it.count('exec')).toBe(before)
})

test('a finished job toasts once', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job()])
  })
  it.file = reading([{ ...passed, updated: 1405 }])
  await clock.advance(5 * MINUTE)
  expect(it.toasts).toEqual(['suites passed, 818 tests.'])
  expect(it.line).toBeUndefined()

  it.file = reading([{ ...failing, name: 'unit', state: 'failed', updated: 5000 }], { t: 5001 })
  await clock.advance(5 * MINUTE)
  expect(it.toasts).toEqual(['suites passed, 818 tests.', 'unit: 2 of 818 tests failed.'])
})

test('a job that was over before the pane looked is old news', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([passed])
  })
  await clock.advance(2 * MINUTE)
  expect(it.toasts).toEqual([])
})

test('a value an earlier version stored is declined', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('state.get', () => ({ value: { value: { machine: 'old' }, version: 1 } }))
  await expectPane($, ['Looking for a Colab machine'], [], 'as it is')
})

/** The desktop pane at one tab, with a way to read its words and one to ask for a stop. */
async function desktop($: Engine, tab: 'now' | 'machine' = 'now') {
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await ui.press({ key: `tab:${tab}` })

  return {
    ...ui,
    text: async () => words(await ui.drawn()),
    askStop: async () => {
      await ui.press({ key: 'menu:runtime' })
      await ui.press({ key: 'stop' })
    },
  }
}

test('tabs: the open one is marked, and each opens its own view', async ($, on) => {
  await begin($, on)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    for (const [tab, says] of [
      ['machine', 'when a machine is on'],
      ['notebook', 'New notebook'],
      ['now', 'fills in when one starts'],
    ] as const) {
      await ui.press({ key: `tab:${tab}` })
      expect(words(await ui.drawn())).toContain(says)
      // Starting a machine is offered above every tab.
      expect(await ui.find({ key: 'start' })).toBeDefined()
    }
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await ui.find({ key: 'tab:now' }))?.text).toBe('[Monitor]')
  expect((await ui.find({ key: 'tab:files' }))?.text).toBe('Files')
})

test('start: the picked type goes to Colab, the press shows, a second one does nothing', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.delays.new = 40_000
  })
  const ui = await desktop($, 'machine')
  await ui.select({ key: 'type', value: 'A100' })
  await ui.press({ key: 'memory' })
  const going = ui.press({ key: 'start' })
  await clock.settle()
  expect(await ui.text()).toContain('Starting an A100 with more memory...')
  expect((await ui.find({ key: 'start' }))?.props.label).toBe('Starting...')
  const second = ui.press({ key: 'start' })
  await clock.settle()
  expect(it.count('new')).toBe(1)
  expect(it.calls.find(call => call.verb === 'new')?.argv.slice(4)).toEqual([
    '--gpu',
    'A100',
    '--high-mem',
  ])

  await clock.advance(45_000)
  await Promise.all([going, second])
  expect(await ui.text()).toContain('A100, more memory is on')
  expect(await ui.find({ key: 'start' })).toBeUndefined()
  expect(await ui.find({ key: 'stop-here' })).toBeDefined()
  await clock.advance(30_000)
  expect((await ui.text()).includes('A100, more memory is on')).toBe(false)
})

test('a type without the choice loses More memory, a TPU goes by its own flag', async ($, on) => {
  const { it } = await begin($, on)
  const ui = await desktop($, 'machine')
  await ui.press({ key: 'memory' })
  await ui.select({ key: 'type', value: 'v5e1' })
  expect(await ui.find({ key: 'memory' })).toBeUndefined()
  await ui.press({ key: 'start' })
  expect(it.calls.find(call => call.verb === 'new')?.argv.slice(4)).toEqual(['--tpu', 'v5e1'])
})

test('a start that failed says why until the next press, not in the words of Colab', async ($, on) => {
  await begin($, on, it => {
    it.fails.new = `[colab] Allocation refused (precondition failed). https://x.dev/?token=${SECRET}`
  })
  const ui = await desktop($)
  await ui.press({ key: 'start' })
  await ui.unmount()
  await expectPane(
    $,
    ['Start machine', 'Starting a T4: Colab said no.'],
    ['precondition'],
    'as it is',
  )
  const again = await desktop($)
  await again.press({ key: 'tab:now' })
  expect((await again.text()).includes('Colab said no')).toBe(false)
})

test('the price shows only for a type that was seen running', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
  })
  it.status = OFF
  await clock.advance(MINUTE)
  const ui = await desktop($, 'machine')
  expect(await ui.text()).toContain('A T4 cost 2.17 units an hour last time')
  await ui.select({ key: 'type', value: 'H100' })
  expect((await ui.text()).includes('last time')).toBe(false)
})

test('stop asks first, keeps on Keep it, stops on Stop it', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
    it.delays.stop = 8_000
  })
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...PANE, surface })
    if (surface === 'desktop') await ui.press({ key: 'menu:runtime' })
    await ui.press({ key: 'stop' })
    expect(words(await ui.drawn())).toContain('Files on it are lost.')
    await ui.press({ key: 'stop-no' })
    expect(await ui.find({ key: 'stop-yes' })).toBeUndefined()
    await ui.unmount()
  }
  expect(it.count('stop')).toBe(0)

  const ui = await desktop($)
  await ui.askStop()
  const going = ui.press({ key: 'stop-yes' })
  await clock.settle()
  expect(await ui.text()).toContain('Stopping the machine...')
  const second = ui.askStop()
  await clock.settle()
  expect(await ui.find({ key: 'stop-yes' })).toBeUndefined()

  await clock.advance(10_000)
  await Promise.all([going, second])
  expect(it.count('stop')).toBe(1)
  expect(it.calls.find(call => call.verb === 'stop')?.argv.slice(2)).toEqual(['-s', 'gpu1'])
  expect(await ui.text()).toContain('No Colab machine is on')
  // The person did it, so nothing tells them of it outside the pane.
  expect(it.toasts).toEqual([])
})

test('a stop that Colab did not confirm keeps the machine on show', async ($, on) => {
  await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
    it.fails.stop = 'ReadTimeout'
  })
  const ui = await desktop($)
  await ui.askStop()
  await ui.press({ key: 'stop-yes' })
  expect(await ui.text()).toContain('may still be on and costing units. Press Stop machine again.')
  expect(await ui.find({ key: 'colab' })).toBeDefined()
})

test('the idle warning has its own Stop machine, which asks the same question', async ($, on) => {
  await begin($, on, it => {
    it.status = machine()
    it.file = reading([{ ...passed, updated: 100 }])
  })
  const ui = await desktop($)
  await ui.press({ key: 'stop-idle' })
  expect(await ui.find({ key: 'stop-yes' })).toBeDefined()
  expect(await ui.find({ key: 'stop-idle' })).toBeUndefined()
})

test('changing type asks, stops the old machine and starts the new one', async ($, on) => {
  const { it } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
  })
  const ui = await desktop($)
  await ui.press({ key: 'tab:machine' })
  await ui.select({ key: 'type', value: 'L4' })
  await ui.press({ key: 'change' })
  expect(await ui.text()).toContain('Change to an L4?')
  expect(it.count('stop')).toBe(0)
  await ui.press({ key: 'change-yes' })
  const verbs = it.calls.map(call => call.verb).filter(verb => verb === 'stop' || verb === 'new')
  expect(verbs).toEqual(['stop', 'new'])
  // The new machine's first numbers may be in by now, and name its GPU.
  expect(await ui.text()).toContain('L4 is on')
  expect(await ui.find({ key: 'stop-here' })).toBeDefined()
})

test('changing type: when the new one does not come, it says the old one is off', async ($, on) => {
  await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
    it.fails.new = 'HTTP 503'
  })
  const ui = await desktop($)
  await ui.press({ key: 'tab:machine' })
  await ui.press({ key: 'change' })
  await ui.press({ key: 'change-yes' })
  const text = await ui.text()
  expect(text).toContain('The old machine is off. None of this type is free now.')
  expect(text).toContain('No Colab machine is on')
})

test('restart asks, then restarts Python alone', async ($, on) => {
  const { it } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
  })
  const ui = await desktop($)
  await ui.press({ key: 'tab:machine' })
  await ui.press({ key: 'restart' })
  expect(await ui.text()).toContain('Variables are lost. Files stay.')
  expect(it.count('restart-kernel')).toBe(0)
  await ui.press({ key: 'restart-yes' })
  expect(it.count('restart-kernel')).toBe(1)
  expect(it.count('stop')).toBe(0)
  expect(await ui.text()).toContain('Python restarted, your files are still there')
})

test('Stop job asks the reporter to stop the job of that log', async ($, on) => {
  const { it } = await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job(), job({ name: 'unit' })])
  })
  const ui = await desktop($)
  await ui.press({ key: 'stop-job-suites' })
  await ui.press({ key: 'stop-job-unit' })
  expect(it.asked).toMatchObject([
    { do: 'stop', target: 'suites' },
    { do: 'stop', target: 'unit' },
  ])
  expect(await ui.text()).toContain('Stopped suites')
})

const wave = (from: number) => Array.from({ length: 120 }, (_, n) => from + (n % 10))
const hist = { gpu: wave(80), gpu_mem: wave(50), cpu: wave(20), ram: wave(30) }

test('charts: one a level over 10 minutes, and none for a GPU that is not there', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job()], { hist })
  })
  const ui = await desktop($)
  const charts = async () =>
    (await ui.findAll({ type: 'Svg' }))
      .map(one => String(one.props.alt))
      .filter(alt => alt.includes('10 minutes'))
  expect(await charts()).toEqual([
    'GPU over the last 10 minutes, now 0%',
    'GPU memory over the last 10 minutes, now 59%',
    'CPU over the last 10 minutes, now 5%',
    'Memory over the last 10 minutes, now 35%',
  ])

  it.file = reading([job()], { gpu: null, hist: { ...hist, gpu: [], gpu_mem: [] } })
  await clock.advance(10_000)
  expect(await charts()).toEqual([
    'CPU over the last 10 minutes, now 5%',
    'Memory over the last 10 minutes, now 35%',
  ])
})

test('the tests are drawn as squares, and the pane says when one stands for several', async ($, on) => {
  const outcomes = `${'p'.repeat(3000)}f${'p'.repeat(999)}`
  await begin($, on, it => {
    it.status = BUSY
    it.file = reading([job({ done: 4000, total: 5000, passed: 3999, failed: 1, outcomes })])
  })
  const ui = await desktop($)
  const text = await ui.text()
  expect(text).toContain('1 red squares of 1000')
  expect(text).toContain('Each square is 5 tests, red if any of them failed.')
})

test('polling and a long action run beside each other, the polling one at a time', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([job()])
    it.delays['restart-kernel'] = 90_000
    it.delay = 2_000
  })
  await clock.advance(20_000)
  const ui = await desktop($)
  await ui.press({ key: 'tab:machine' })
  await ui.press({ key: 'restart' })
  const going = ui.press({ key: 'restart-yes' })
  await clock.settle()
  const before = it.count('download')
  await clock.advance(MINUTE)
  expect(it.count('download') - before).toBeGreaterThan(3)
  expect(it.mostRunning).toBe(1)
  expect(await ui.text()).toContain('Restarting Python...')
  await clock.advance(MINUTE)
  await going
  expect((await ui.text()).includes('Restarting Python...')).toBe(false)
})

test('a status asked for before a stop does not bring the machine back', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
  })
  const ui = await desktop($)
  await ui.askStop()
  // The next status leaves with the machine still on, and answers after the stop.
  it.delay = 20_000
  await clock.advance(30_000)
  const { opened } = it
  const going = ui.press({ key: 'stop-yes' })
  await clock.settle()
  expect(it.count('stop')).toBe(1)
  await clock.advance(MINUTE)
  await going
  expect(await ui.text()).toContain('No Colab machine is on')
  expect(it.opened).toBe(opened)
})

test('install shows its output as it comes, and a failure keeps the last lines', async ($, on) => {
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
    it.answer = () => ({ isLast: false, output: 'Collecting numpy\n' })
  })
  const ui = await desktop($)
  await ui.press({ key: 'tab:machine' })
  await ui.press({ key: 'install' })
  expect(await ui.text()).toContain('Type a package name first.')

  await ui.input({ key: 'install-name', text: "numpy it's", kind: 'change' })
  const going = ui.press({ key: 'install' })
  await clock.settle()
  expect(await ui.text()).toContain('Collecting numpy')
  expect((await ui.find({ key: 'install' }))?.props.label).toBe('Installing...')
  const names = String.raw`'numpy' 'it'\''s'`
  expect(it.asked[0]?.command).toBe(
    `uv pip install --system ${names} || python3 -m pip install ${names}`,
  )
  it.finish(it.asked[0]!, { exitCode: 1, output: 'ERROR: No matching distribution\n' })
  await clock.advance(5_000)
  await going
  const text = await ui.text()
  expect(text).toContain('It was not installed. The last lines below say why.')
  expect(text).toContain('No matching distribution')
})

test('packages are listed and filtered, variables are read when Python is free', async ($, on) => {
  const row = { name: 'df', type: 'DataFrame', size: '3 x 2', value: 'a b' }
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
    it.answer = () => ({
      output: JSON.stringify([
        { name: 'numpy', version: '2.1' },
        { name: 'pandas', version: '2.2' },
      ]),
    })
    it.variables = `[colab] note\nCOLAB_PANE ${JSON.stringify({ rows: [row], more: 0 })}\n`
  })
  const ui = await desktop($)
  await ui.press({ key: 'tab:machine' })
  await ui.press({ key: 'packages' })
  expect(await ui.find({ type: 'Text', text: 'pandas' })).toBeDefined()
  await ui.input({ key: 'filter', text: 'num', kind: 'change' })
  expect(await ui.find({ type: 'Text', text: 'numpy' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'pandas' })).toBeUndefined()

  await ui.press({ key: 'variables' })
  expect(await ui.text()).toContain('DataFrame, 3 x 2')
  it.status = BUSY
  await clock.advance(30_000)
  expect(await ui.find({ key: 'variables' })).toBeUndefined()
  expect(await ui.text()).toContain('Python is busy.')
})

test('Drive: the sign-in is a link to press, and it finishes by itself', async ($, on) => {
  const link = 'https://accounts.google.com/o/oauth2?state=1'
  const { it, clock } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
    const first = `[colab] REQUIRED\nPlease visit:\n\n${link}\n\nPress Enter `
    it.mounts = [
      { first, then: 'mount failed\n' },
      { first, then: 'Mounted at /content/drive\n' },
    ]
  })
  const ui = await desktop($)
  await ui.press({ key: 'tab:machine' })
  const going = ui.press({ key: 'drive' })
  await clock.settle()
  expect((await ui.find({ type: 'Link' }))?.props.href).toBe(link)
  expect(it.sent).toBe(0)
  expect(it.browser).toContain('-c pass %s')
  await clock.advance(20_000)
  expect(await ui.find({ type: 'Link' })).toBeDefined()
  await clock.advance(10_000)
  await going
  expect(await ui.text()).toContain('Your Drive is in /content/drive')
  expect(await ui.find({ type: 'Link' })).toBeUndefined()
})

test('the way to Colab: save, open and buy, and no link of theirs is drawn', async ($, on) => {
  const { it } = await begin($, on, it => {
    it.status = machine()
    it.file = reading([])
  })
  const ui = await desktop($)
  await ui.press({ key: 'tab:machine' })
  await ui.press({ key: 'save-session' })
  expect(await ui.text()).toContain('Nothing was saved')
  it.saveTo = 'C:/Users/me/run.md'
  await ui.press({ key: 'save-session' })
  expect(it.calls.find(call => call.verb === 'log')?.argv.slice(2)).toEqual([
    '-s',
    'gpu1',
    '-o',
    'C:/Users/me/run.md',
  ])
  await ui.press({ key: 'open' })
  await ui.press({ key: 'pay' })
  expect(it.count('url')).toBe(1)
  expect(it.count('pay')).toBe(1)
  await ui.unmount()
  await expectPane($, ['Saved run.md', 'Opened in your browser'], [], 'as it is')
  await expectPane($, ['Gemini are only on Colab'], [], 'as it is')
})

test('an action an earlier copy of the mod left going is taken away', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  world(on, clock)
  const left = { id: '1', label: 'Starting a T4', state: 'running', note: null, startedAt: NOW }
  const written: unknown[] = []
  on('state.get', { plugin: 'colab-pane', key: 'actions' }, (_, e, next) =>
    written.length === 0
      ? { value: { value: { shape: 'actions-1', value: [left] }, version: 0 } }
      : next(e),
  )
  on('state.set', { plugin: 'colab-pane', key: 'actions' }, (_, e, next) => {
    written.push(e.value)

    return next(e)
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  expect(written[0]).toMatchObject({ value: [] })
})
