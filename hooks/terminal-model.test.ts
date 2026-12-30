import { expect, test } from 'claude-code/testing'

import {
  answered,
  clean,
  cleared,
  FRESH_TERMINAL,
  lost,
  OUTPUT_MAX,
  RELOADED,
  RUNS_MAX,
  started,
  stopped,
  unanswered,
} from './terminal-model'

const reply = (fields: object) => ({ isLast: true, isOk: true, exitCode: 0, ...fields })
const begun = () => started(FRESH_TERMINAL, 'a', 'make')

test('colors go, a progress bar keeps its last state, and tabs stay', () => {
  expect(clean('\x1b[32mok\x1b[0m\tdone\r\n')).toBe('ok\tdone\n')
  expect(clean('10%\r50%\r100%\nnext')).toBe('100%\nnext')
  expect(clean('half\r')).toBe('half')
  expect(clean('\x1b]0;a title\x07text\x00\x08')).toBe('text')
})

test('output grows in parts, and the last part says how it ended', () => {
  const half = answered(
    begun(),
    'a',
    '/content',
    reply({ isLast: false, exitCode: null, output: 'one' }),
  )
  expect(half.runs[0]).toMatchObject({ state: 'running', output: 'one', exitCode: null })

  const whole = answered(half, 'a', '/content', reply({ output: 'one\ntwo', cwd: '/content/x' }))
  expect(whole.runs[0]).toMatchObject({ state: 'done', output: 'one\ntwo', exitCode: 0 })
  expect(whole.folder).toBe('/content/x')
})

test('a failing command keeps its code and still carries its folder over', () => {
  const end = answered(begun(), 'a', '/content', reply({ exitCode: 2, output: 'no', cwd: '/tmp' }))

  expect(end.runs[0]).toMatchObject({ state: 'failed', exitCode: 2 })
  expect(end.folder).toBe('/tmp')
})

test('a long command that ends later does not take the folder back', () => {
  const both = started(begun(), 'b', 'cd /tmp')
  const moved = answered(both, 'b', '/content', reply({ cwd: '/tmp' }))

  expect(answered(moved, 'a', '/content', reply({ cwd: '/content' })).folder).toBe('/tmp')
})

test('a stopped command stays stopped, and still gets its last output', () => {
  const end = answered(
    stopped(begun(), 'a'),
    'a',
    '/content',
    reply({ exitCode: -15, output: 'x' }),
  )

  expect(end.runs[0]).toMatchObject({ state: 'stopped', output: 'x', exitCode: null })
})

test('a folder that is gone: says so, and the next command starts in /content', () => {
  const error = 'There is no folder /content/x.'
  const inX = { ...started({ folder: '/content/x', runs: [] }, 'a', 'ls') }
  const end = answered(inX, 'a', '/content/x', { isLast: true, isOk: false, error })

  expect(end.runs[0]).toMatchObject({ state: 'failed', output: error, exitCode: null })
  expect(end.folder).toBe('/content')
})

test('what the machine says about a cut-off command comes after its output', () => {
  const end = answered(begun(), 'a', '/content', {
    isLast: true,
    isOk: false,
    output: 'half\n',
    error: 'It restarted.',
  })

  expect(end.runs[0]?.output).toBe('half\nIt restarted.')
})

test('no answer: a command that had begun may still be running', () => {
  expect(unanswered(begun(), 'a', false).runs[0]?.output).toBe(
    'The machine did not answer. Run it again.',
  )
  expect(unanswered(begun(), 'a', true).runs[0]?.output).toMatch(/may still be running/)
})

test('only the end of a very long output is kept, and it says so', () => {
  const end = answered(
    begun(),
    'a',
    '/content',
    reply({ output: `${'x\n'.repeat(OUTPUT_MAX)}last` }),
  )
  const { output = '' } = end.runs[0] ?? {}

  expect(output.length).toBeLessThanOrEqual(OUTPUT_MAX + 50)
  expect(output).toStartWith('(earlier output left out)\n')
  expect(output).toEndWith('last')
})

test('Clear leaves what still runs, and old runs give way', () => {
  const two = answered(started(begun(), 'b', 'ls'), 'b', '/content', reply({}))
  expect(cleared(two).runs.map(run => run.id)).toEqual(['a'])

  let many = begun()
  for (let at = 0; at < RUNS_MAX + 5; at++) {
    many = answered(started(many, `n${at}`, 'ls'), `n${at}`, '/content', reply({}))
  }
  expect(many.runs).toHaveLength(RUNS_MAX)
  expect(many.runs[0]?.id).toBe('a')
})

test('after a reload a command left running is stopped here, and says it may still go on', () => {
  const after = lost(begun(), RELOADED)

  expect(after.runs[0]?.state).toBe('stopped')
  expect(after.runs[0]?.output).toMatch(/may still be running/)
  expect(lost(after, RELOADED)).toEqual(after)
})
