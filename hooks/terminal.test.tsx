import { expect, test } from 'claude-code/testing'

import { begin, SURFACES, words } from './fake-machine'

type World = Awaited<ReturnType<typeof begin>>['it']
const shells = (it: World) => it.asked.flatMap(one => (one.do === 'shell' ? [one] : []))
/** Leaves every shell command for the test to answer. */
const byHand = (it: World) => {
  it.answer = asked => (asked.do === 'shell' ? null : undefined)
}

test('output shows as it comes, and no exit code when it worked, on every surface', async ($, on) => {
  const { it, clock, open } = await begin($, on, byHand)

  for (const surface of SURFACES) {
    const ui = await open('terminal', surface)
    void ui.input({ key: 'command', text: 'echo one; sleep 1; echo two' })
    await clock.advance(500)
    expect(words(await ui.drawn())).toContain('Running...')

    const id = shells(it).at(-1)?.id ?? ''
    it.reply(id, { isLast: false, output: 'one\n' })
    await clock.advance(1_500)
    expect(words(await ui.drawn())).toContain('one')
    expect(await ui.find({ key: `stop:${id}` })).toBeDefined()

    it.reply(id, { output: 'one\ntwo\n', exitCode: 0, cwd: '/content' })
    await clock.advance(1_500)
    expect(words(await ui.drawn())).toContain('one\ntwo')
    expect(words(await ui.drawn())).not.toContain('exit code')
    expect(await ui.find({ key: `stop:${id}` })).toBeUndefined()
    await ui.press({ key: 'clear' })
    await ui.unmount()
  }
})

test('a failing command says its exit code', async ($, on) => {
  const { open } = await begin($, on, it => {
    it.answer = asked =>
      asked.do === 'shell' ? { exitCode: 2, output: 'no such file' } : undefined
  })
  const ui = await open('terminal')

  await ui.input({ key: 'command', text: 'cat \'a b\' "$x" -- -é' })
  expect(words(await ui.drawn())).toContain('no such file')
  expect(words(await ui.drawn())).toContain('It failed with exit code 2.')
  await ui.unmount()
})

test('the folder carries over to the next command', async ($, on) => {
  const { it, open } = await begin($, on, it => {
    it.answer = asked =>
      asked.do === 'shell' ? { exitCode: 0, output: '', cwd: '/content/my data' } : undefined
  })
  const ui = await open('terminal')

  await ui.input({ key: 'command', text: "cd 'my data'" })
  await ui.input({ key: 'command', text: 'ls' })
  expect(shells(it).map(one => one.cwd)).toEqual(['/content', '/content/my data'])
  expect(words(await ui.drawn())).toContain('/content/my data#')
  await ui.unmount()
})

test('Stop asks the machine by the id of the command, and shows it stopped', async ($, on) => {
  const { it, clock, open } = await begin($, on, byHand)
  const ui = await open('terminal')
  void ui.input({ key: 'command', text: 'sleep 999' })
  await clock.advance(500)
  const id = shells(it)[0]?.id ?? ''

  await ui.press({ key: `stop:${id}` })
  expect(it.asked.filter(one => one.do === 'stop')).toMatchObject([{ target: id }])
  expect(words(await ui.drawn())).toContain('Stopped.')

  it.reply(id, { isOk: false, exitCode: -15, output: 'bye' })
  await clock.advance(2_000)
  expect(words(await ui.drawn())).toContain('bye')
  expect(words(await ui.drawn())).not.toContain('exit code')
  await ui.unmount()
})

test('a command that ends before the Stop is answered is stopped, not failed', async ($, on) => {
  const { it, clock, open } = await begin($, on, it => {
    it.answer = asked => (asked.do === 'shell' || asked.do === 'stop' ? null : undefined)
  })
  const ui = await open('terminal')
  void ui.input({ key: 'command', text: 'sleep 999' })
  await clock.advance(500)
  const id = shells(it)[0]?.id ?? ''

  void ui.press({ key: `stop:${id}` })
  await clock.advance(500)
  expect(words(await ui.drawn())).toContain('Stopping...')
  it.reply(id, { isOk: false, exitCode: 143, output: '' })
  await clock.advance(2_000)
  expect(words(await ui.drawn())).toContain('Stopped.')
  expect(words(await ui.drawn())).not.toContain('exit code')
  await ui.unmount()
})

test('a Stop that did not work says so, and the command still runs', async ($, on) => {
  const { it, clock, open } = await begin($, on, it => {
    it.answer = asked =>
      asked.do === 'shell' ? null : asked.do === 'stop' ? { isOk: false } : undefined
  })
  const ui = await open('terminal')
  void ui.input({ key: 'command', text: 'sleep 999' })
  await clock.advance(500)
  const id = shells(it)[0]?.id ?? ''

  await ui.press({ key: `stop:${id}` })
  expect(words(await ui.drawn())).toContain('It did not stop. Press Stop to try again.')
  await ui.unmount()
})

test('the box empties after Enter, and Again brings a command back', async ($, on) => {
  const { it, clock, open } = await begin($, on)
  const ui = await open('terminal')
  const box = async () => (await ui.find({ key: 'command' }))?.props.value

  void ui.input({ key: 'command', text: 'ls -la', kind: 'change' })
  void ui.input({ key: 'command', text: 'ls -la' })
  await clock.settle()
  // Drawn with the text once: a field takes only a value other than the last.
  expect(await box()).toBe('ls -la')
  await clock.advance(200)
  expect(await box()).toBe('')

  await ui.press({ key: `again:${shells(it)[0]?.id}` })
  expect(await box()).toBe('ls -la')
  expect(shells(it)).toHaveLength(1)
  await ui.unmount()
})

test('Clear takes finished commands away and leaves the running one', async ($, on) => {
  const { it, clock, open } = await begin($, on, it => {
    it.answer = asked => (asked.do === 'shell' && asked.command === 'train' ? null : undefined)
  })
  const ui = await open('terminal')
  await ui.input({ key: 'command', text: 'pwd' })
  void ui.input({ key: 'command', text: 'train' })
  await clock.advance(500)

  await ui.press({ key: 'clear' })
  expect(words(await ui.drawn())).not.toContain('pwd')
  expect(words(await ui.drawn())).toContain('train')
  expect(shells(it)).toHaveLength(2)
  await ui.unmount()
})

test('a machine that does not take the command says so', async ($, on) => {
  const { it, open } = await begin($, on)
  const ui = await open('terminal')
  it.answer = () => {
    throw new Error('down')
  }

  await ui.input({ key: 'command', text: 'ls' })
  expect(words(await ui.drawn())).toContain('The machine did not answer. Run it again.')
  await ui.unmount()
})

test('a command left running by a reload is shown stopped', async ($, on) => {
  const { clock, open } = await begin($, on, byHand)
  const ui = await open('terminal')
  void ui.input({ key: 'command', text: 'train' })
  await clock.advance(500)

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(words(await ui.drawn())).toContain('It may still be running.')
  expect(words(await ui.drawn())).toContain('Stopped.')
  await ui.unmount()
})

test('no machine: says what to do, and has no box', async ($, on) => {
  const { open } = await begin($, on, it => {
    it.machine = null
  })

  for (const surface of SURFACES) {
    const ui = await open('terminal', surface)
    expect(words(await ui.drawn())).toContain('Start a machine to run commands on it.')
    expect(await ui.find({ key: 'command' })).toBeUndefined()
    await ui.unmount()
  }
})

test('the machine going ends what ran on it, and the next one starts fresh', async ($, on) => {
  const { it, clock, open } = await begin($, on, byHand)
  const ui = await open('terminal')
  void ui.input({ key: 'command', text: 'train' })
  await clock.advance(500)

  it.machine = null
  await clock.advance(70_000)
  expect(words(await ui.drawn())).toContain('The machine went away.')

  it.machine = 'gpu2'
  await clock.advance(70_000)
  expect(words(await ui.drawn())).not.toContain('train')
  await ui.unmount()
})
