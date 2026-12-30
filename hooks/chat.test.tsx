import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const NOW = Date.UTC(2026, 11, 30, 18)
const MACHINE =
  '[gpu1] m-s-usw1b11-x | Hardware: T4 | Shape: Standard | Variant: GPU | Status: BUSY\n'
const JOB = {
  name: 'suites', state: 'running', kind: 'tests', started: 1000, updated: 1395, done: 412, total: 818,
  passed: 412, failed: 0, skipped: 0, failures: [] as string[], now: 'A.B', tail: ['ok'], outcomes: 'p'.repeat(412),
}
const STRIP = {
  plugin: 'colab-pane', component: 'AbovePrompt', requestId: 'band',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 90, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const
const COMMAND = { command: 'colab exec -s demo -f demo.py', description: 'Run the tests' }
const row = (props: object, component = 'ToolUse') =>
  ({
    plugin: 'colab-pane', component, requestId: 'call-1',
    props: { tool_use_id: 'call-1', tool: 'Bash', input: COMMAND, isRunning: false, isErrored: false, isInterrupted: false, ...props },
  }) as never

const text = (node: unknown): string => JSON.stringify(node)

async function begin($: Engine, on: On, set: { machine?: string; isBare?: boolean } = {}) {
  const clock = mock.clock(on, { now: NOW })
  mock.store(on)
  const it = {
    status: set.machine ?? MACHINE, job: { ...JOB }, toasts: [] as string[], opened: 0, looks: 0, cleared: 0,
    ran: [] as string[],
    /** No watcher writes numbers there yet. */
    isBare: set.isBare === true,
    onTool: () => {},
    isCellHeld: false,
    cells: 0,
  }
  const files = new Map<string, string>()
  on('env.get', (_, e) => ({ value: e.name === 'TEMP' ? 'C:/Temp' : 'C:/Users/me' }))
  on('session.id', () => ({ value: 's' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('ui.open', () => (it.opened++, { value: { isPlaced: true } }))
  on('ui.toast', (_, e) => (it.toasts.push(String(e.text)), { value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('theme.set', () => (it.looks++, { value: { isDrawn: true } }) as never)
  on('theme.clear', () => (it.cleared++, { value: { isDrawn: true } }) as never)
  on('fs.exists', () => ({ value: true }))
  on('fs.read', (_, e) => ({ value: files.get(e.path.replaceAll('\\', '/')) ?? '' }))
  on('fs.write', (_, e) => (files.set(e.path.replaceAll('\\', '/'), e.text), { value: undefined }))
  on('process.run', (_, e) => {
    const verb = String(e.argv[1])
    it.ran.push(verb)
    const failed = { value: { exitCode: 1, stdout: '', stderr: 'not found', isStdoutTruncated: false, isStderrTruncated: false } }
    if (verb === 'download' && it.isBare) return failed
    if (verb === 'download') {
      files.set(
        String(e.argv.at(-1)).replaceAll('\\', '/'),
        JSON.stringify({
          v: 1, t: 1400 + (clock.now() - NOW) / 1000, up_s: 720,
          gpu: { name: 'Tesla T4', util: 87, mem_used_mb: 9120, mem_total_mb: 15360 },
          cpu: { util: 93, cores: 8 }, ram: { used_mb: 1, total_mb: 2 }, disk: { used_gb: 61, total_gb: 236 },
          hist: { gpu: [80, 87], gpu_mem: [50, 59], cpu: [90, 93], ram: [30, 35] }, jobs: [it.job],
        }),
      )
    }
    const stdout = verb === 'status' ? it.status : verb === 'usage' ? 'Current balance: 194.14 compute units\nUsage rate: 2.17/hr\n' : ''

    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.render', (_, e) => ({ type: 'Text', props: {}, children: [`own ${e.component} ${(e.props as { isExpanded?: boolean }).isExpanded ?? ''}`] }) as never)
  on('process.spawn', async function* () {
    it.cells++
    while (it.isCellHeld) await clock.sleep(500)
    yield { stream: 'stdout' as const, text: 'done' }

    return { value: { code: 0, signal: null } }
  } as never)
  on('tool.call', () => (it.onTool(), { result: { stdout: '412 passed', stderr: '', interrupted: false } }) as never)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.settle()
  await clock.advance(20_000)

  return { it, clock }
}

test('the strip shows the job on every surface and does not open the pane', async ($, on) => {
  const { it } = await begin($, on)
  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...STRIP, surface } as never)
    const drawn = text(await ui.drawn())
    expect(drawn).toContain('Colab T4')
    expect(drawn).toContain('412 of 818')
    await ui.unmount()
  }
  expect(it.opened).toBe(0)
})

test('no machine: no strip', async ($, on) => {
  await begin($, on, { machine: '[colab] No active sessions.\n' })
  const ui = await $.ui.mount({ ...STRIP, surface: 'desktop' } as never)
  expect(text(await ui.drawn())).toContain('own AbovePrompt')
})

test('Stop in the strip asks first, and Keep it leaves the machine on', async ($, on) => {
  const { it } = await begin($, on)
  const ui = await $.ui.mount({ ...STRIP, surface: 'desktop' } as never)
  await ui.press({ key: 'stop' })
  expect(text(await ui.drawn())).toContain('Files on it are lost')
  await ui.press({ key: 'keep' })
  expect(text(await ui.drawn())).toContain('412 of 818')
  expect(it.ran).not.toContain('stop')
  await ui.press({ key: 'stop' })
  await ui.press({ key: 'stop-yes' })
  expect(it.ran).toContain('stop')
})

test('a command on Colab becomes a cell with its time, output and full command', async ($, on) => {
  await begin($, on)
  await $.tool.call({ tool: 'Bash', tool_use_id: 'call-1', ...COMMAND } as never)
  const ui = await $.ui.mount({ surface: 'desktop', ...(row({ output: { stdout: '412 passed', stderr: '' } }) as object) } as never)
  const drawn = text(await ui.drawn())
  for (const one of ['# ', 'Run the tests', 'colab exec -s demo -f demo.py', '412 passed', '✓']) expect(drawn).toContain(one)
  expect(drawn).not.toContain('own ToolUse')
  await ui.press({ key: 'command' })
  expect(text(await ui.drawn())).toContain('own ToolUse')
})

test('a running cell shows the job live, and a failed one its error', async ($, on) => {
  await begin($, on)
  await $.tool.call({ tool: 'Bash', tool_use_id: 'call-1', ...COMMAND } as never)
  const live = await $.ui.mount({ surface: 'desktop', ...(row({ isRunning: true }) as object) } as never)
  expect(text(await live.drawn())).toContain('412 of 818')
  await live.unmount()
  const bad = await $.ui.mount({ surface: 'desktop', ...(row({ isErrored: true, output: 'NameError: x' }) as object) } as never)
  const drawn = text(await bad.drawn())
  expect(drawn).toContain('NameError: x')
  expect(drawn).toContain('✕')
})

test('other commands and other surfaces keep their own row', async ($, on) => {
  await begin($, on)
  const other = await $.ui.mount({ surface: 'desktop', ...(row({ input: { command: 'ls' } }) as object) } as never)
  expect(text(await other.drawn())).toContain('own ToolUse')
  await other.unmount()
  await $.tool.call({ tool: 'Bash', tool_use_id: 'call-1', ...COMMAND } as never)
  const terminal = await $.ui.mount({ surface: 'terminal', ...(row({}) as object) } as never)
  expect(text(await terminal.drawn())).toContain('own ToolUse')
})

test('a group with a Colab command unfolds, and another does not', async ($, on) => {
  await begin($, on)
  const group = (command: string) =>
    ({ plugin: 'colab-pane', surface: 'desktop', component: 'ToolGroup', requestId: 'g', props: { calls: [{ tool: 'Bash', input: { command } }], isActive: false, isExpanded: false } }) as never
  const ours = await $.ui.mount(group('colab exec -f a.py'))
  expect(text(await ours.drawn())).toContain('own ToolGroup true')
  await ours.unmount()
  const theirs = await $.ui.mount(group('ls'))
  expect(text(await theirs.drawn())).toContain('own ToolGroup false')
})

test('the first failure is said once, and the end of the job after it', async ($, on) => {
  const { it, clock } = await begin($, on)
  it.job = { ...JOB, failed: 1, failures: ['A.Bad'] }
  await clock.advance(20_000)
  it.job = { ...JOB, failed: 2, failures: ['A.Bad', 'A.Worse'] }
  await clock.advance(20_000)
  expect(it.toasts.filter(one => one.includes('A.Bad failed')).length).toBe(1)
})

test('the look is on at the start, and the command switches it', async ($, on) => {
  const { it } = await begin($, on)
  expect(it.looks).toBe(1)
  const off = await $.command.run({ command: 'colab', args: 'look off' } as never)
  expect(text(off)).toContain('own look back')
  expect(it.cleared).toBe(1)
  await $.command.run({ command: 'colab', args: 'look on' } as never)
  expect(it.looks).toBe(2)
  expect(text(await $.command.run({ command: 'colab', args: 'dance' } as never))).toContain('/colab')
  expect(text(await $.command.run({ command: 'colab', args: 'start T4' } as never))).toContain('already on')
})

test('selected code can go to the notebook from the right-click menu', async ($, on) => {
  const { it } = await begin($, on)
  const ui = await $.ui.mount({
    plugin: 'colab-pane', surface: 'desktop', component: 'ContextMenu', requestId: 'm',
    props: { code: { text: 'print(41 + 1)', isBlock: true } },
  } as never)
  await ui.press({ key: 'colab-add' })
  expect(it.opened).toBe(1)
  const pane = await $.ui.mount({
    plugin: 'colab-pane', surface: 'desktop', component: 'Pane', requestId: 'colab',
    props: { title: 'Colab', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
  } as never)
  expect(text(await pane.drawn())).toContain('41 + 1')
})

const until = (it: { ran: string[] }, verb: string) => it.ran.filter(one => one === verb).length

test('the pane does not run Python while something else does, and starts its watcher after', async ($, on) => {
  const { it, clock } = await begin($, on, { isBare: true })
  expect(until(it, 'exec')).toBe(0)
  expect(until(it, 'upload')).toBe(0)

  it.status = MACHINE.replace('BUSY', 'IDLE')
  await clock.advance(20_000)
  expect(until(it, 'exec')).toBe(1)
})

test("Claude's code waits until the watcher is on, on a machine that has none", async ($, on) => {
  const { it } = await begin($, on, { machine: '[colab] No active sessions.\n', isBare: true })
  it.status = MACHINE.replace('BUSY', 'IDLE')
  let execs = -1
  it.onTool = () => (execs = until(it, 'exec'))
  await $.tool.call({ tool: 'Bash', tool_use_id: 'call-1', ...COMMAND } as never)
  expect(execs).toBe(1)
})

test("Claude's code is refused while a cell of the person's runs, and the cell goes on", async ($, on) => {
  const { it, clock } = await begin($, on, { machine: MACHINE.replace('BUSY', 'IDLE') })
  it.isCellHeld = true
  void $.command.run({ command: 'colab', args: 'run long()' } as never)
  await clock.advance(1_000)
  expect(it.cells).toBe(1)

  let isRun = false
  it.onTool = () => (isRun = true)
  const call = $.tool.call({ tool: 'Bash', tool_use_id: 'call-2', ...COMMAND } as never)
  await clock.advance(9_000)
  expect(text(await call)).toContain('cut it off')
  expect(isRun).toBe(false)
})
