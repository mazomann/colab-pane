import { expect, test } from 'claude-code/testing'

import { gridNote, gridOf, levelChart, testGrid } from './charts'
import { face, PALETTE, wordWidth } from './look'
import { cleanLines, isOneMachine, parseReading, parseStatus } from './parse'
import { startFailure, withArticle } from './words'
import type { Job } from '../types'

const tests = (outcomes: string, fields: Partial<Job> = {}): Job => ({
  name: 'suites',
  state: 'running',
  kind: 'tests',
  started: 0,
  updated: 0,
  done: outcomes.length,
  total: null,
  passed: null,
  failed: null,
  skipped: null,
  failures: [],
  now: null,
  tail: [],
  outcomes,
  ...fields,
})

test('the grid at no tests at all, and at none run yet', () => {
  expect(gridOf(tests(''))).toBeNull()
  const grid = gridOf(tests('', { total: 480 }))!
  expect(grid.squares).toHaveLength(480)
  expect(grid.squares.every(one => one === '-')).toBe(true)
  expect(gridNote(grid)).toBeUndefined()
})

test('the grid at 480 tests: one square each, in order, inside 40 columns', () => {
  const grid = gridOf(tests(`pps${'p'.repeat(97)}f`, { total: 480 }))!
  expect(grid.squares).toHaveLength(480)
  expect(grid.squares.slice(0, 4)).toEqual(['p', 'p', 's', 'p'])
  expect(grid.squares[100]).toBe('f')
  expect(grid.squares.slice(101).every(one => one === '-')).toBe(true)
  const drawn = testGrid(grid, 296)
  expect(drawn.width).toBeLessThanOrEqual(296)
  expect(drawn.height).toBeLessThan(240)
  expect(drawn.source).toContain('f-bad')
})

test('the grid at 5,000 tests: 1,000 squares, and one failure still turns one red', () => {
  const grid = gridOf(
    tests(`${'p'.repeat(2222)}f${'p'.repeat(1777)}`, { total: 5000, failed: 1 }),
  )!
  expect(grid.each).toBe(5)
  expect(grid.squares).toHaveLength(1000)
  expect(grid.squares.filter(one => one === 'f')).toHaveLength(1)
  expect(gridNote(grid)).toBe('Each square is 5 tests, red if any of them failed.')
  expect(testGrid(grid, 296).source.length).toBeLessThan(131_072)
})

test('finished tests that are no longer in the list are told of, their failures too', () => {
  const grid = gridOf(tests('p'.repeat(4000), { done: 5000, total: 5000, failed: 3 }))!
  expect(gridNote(grid)).toContain('The first 1000 tests are not drawn, 3 of them failed.')
})

test('a chart draws none, one and many readings', () => {
  expect(levelChart([], false, 200).source.includes('<circle')).toBe(false)
  for (const history of [[50], Array.from({ length: 120 }, () => 100)]) {
    const { source } = levelChart(history, false, 200)
    expect(source).toContain('<circle')
    expect(source.includes('NaN')).toBe(false)
  }
})

test('a face has its color of the site theme, and room for its words', () => {
  const { source, width } = face('pill', { text: 'Stop & <go>' })
  expect(source).toContain(PALETTE.pill[0])
  expect(source).not.toContain(PALETTE.pill[1])
  expect(source).not.toContain('<text')
  expect(width).toBe(Math.ceil(wordWidth('Stop & <go>', 14, 500) + 32))
})

test('a status line with more memory, and one of the scripts this pane runs', () => {
  const of = (shape: string, status: string) => {
    const answer = parseStatus(
      0,
      `[a] m-1 | Hardware: A100 | Shape: ${shape} | Variant: GPU | Status: ${status}\n`,
    )

    return answer.kind === 'ok' ? answer.machines[0] : undefined
  }
  expect(of('High-RAM', 'IDLE')?.hardware).toBe('A100, more memory')
  expect(of('Standard', 'BUSY (exec(C:/m/colab-pane/remote/variables.py))')?.isBusy).toBe(false)
  expect(of('Standard', 'BUSY (exec(C:/w/variables.py))')?.isBusy).toBe(true)
})

test('a reading without the new fields is still read, one with them is held to bounds', () => {
  const old = parseReading(JSON.stringify({ v: 1, t: 5, jobs: [{ name: 'a', kind: 'tests' }] }))
  expect(old?.hist).toEqual({ gpu: [], gpu_mem: [], cpu: [], ram: [] })
  expect(old?.jobs[0]?.outcomes).toBe('')
  const wild = parseReading(
    JSON.stringify({
      v: 1,
      t: 5,
      cpu: { util: 1, cores: 8 },
      hist: { cpu: [-5, 40.4, 900, 'x'] },
      jobs: [{ name: 'a', outcomes: 'pf<s' }],
    }),
  )
  expect(wild?.hist.cpu).toEqual([0, 40, 100, 0])
  expect(wild?.cpu.cores).toBe(8)
  expect(wild?.jobs[0]?.outcomes).toBe('pfs')
})

test('small words', () => {
  expect(isOneMachine('Active assignments: 1')).toBe(true)
  expect(isOneMachine('Active assignments: 12')).toBe(false)
  expect(withArticle('CPU, more memory')).toBe('a CPU machine with more memory')
  expect(startFailure('You may not have quota or entitlement')).toContain('Pick another')
  expect(cleanLines('\u001b[32mok\u001b[0m\n 10%\r 100%\n\n', 5)).toEqual(['ok', ' 100%'])
})
