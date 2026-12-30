import { expect, test } from 'claude-code/testing'

import { addCell, cleared, LIMIT, moved, movesFolder, nextCount, removed, Screen, took, wakened } from './notebook-model'
import type { Cell, Notebook } from '../types'

const isPicture = (path: string) => path.startsWith('C:/Temp/tmp')
const screen = () => new Screen(isPicture)
const cell = (id: string, fields: Partial<Cell> = {}): Cell => ({
  id,
  type: 'code',
  source: '',
  state: 'idle',
  count: null,
  seconds: null,
  outputs: [],
  ...fields,
})
const book = (...cells: Cell[]): Notebook => ({ path: null, cells, isDirty: false, editing: null })

// As the CLI writes it: the parts of the traceback run together, colors in between.
const TRACEBACK =
  '\x1b[91m' +
  '-'.repeat(75) +
  '\x1b[39m\x1b[91mNameError\x1b[39m                                 Traceback (most recent call last)\x1b[96mCell\x1b[39m \x1b[32mIn[1]\x1b[39m, line 1\n' +
  "\x1b[92m----> 1\x1b[39m missing\n\n\x1b[91mNameError\x1b[39m: name 'missing' is not defined\r\n"

test('text split in the middle of a line is one line', () => {
  const it = screen()
  it.write('stdout', 'epoch 1 lo')
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'epoch 1 lo' }])
  it.write('stdout', 'ss 0.5\r')
  it.write('stdout', '\nepoch 2')
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'epoch 1 loss 0.5\nepoch 2' }])
})

test('a color code split between two pieces leaves nothing behind', () => {
  const it = screen()
  it.write('stdout', 'a\x1b[3')
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'a' }])
  it.write('stdout', '1mred\x1b[0m\r\n')
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'ared\n' }])
})

test('a carriage return overwrites the line', () => {
  const it = screen()
  it.write('stderr', '\r 10%|#         |')
  it.write('stderr', '\r 50%|#####     |')
  expect(it.outputs()).toEqual([{ kind: 'text', text: ' 50%|#####     |' }])
  it.write('stderr', '\r100%\r\n')
  expect(it.outputs()).toEqual([{ kind: 'text', text: '100%|#####     |\n' }])
})

test('a long progress bar is not kept whole, and goes on where it was', () => {
  const it = screen()
  for (let n = 0; n < 2000; n++) it.write('stderr', `\rstep ${String(n).padStart(5)} of 2000`)
  it.write('stderr', '\rdone')
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'done  1999 of 2000' }])
})

test('a bar named Training is shown while it grows', () => {
  const it = screen()
  it.write('stderr', '\rTraining: 50%')
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'Training: 50%' }])
})

test('erasing the line and stepping back are honored', () => {
  const it = screen()
  it.write('stdout', 'Downloading 20 MB\r\x1b[KDone\r\nab\b\bxy\r\n')
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'Done\nxy\n' }])
})

test("the command's own lines are dropped", () => {
  const it = screen()
  it.write('stdout', "[colab] Using unique session 'gpu1'.\r\nhello\r\n[colab] No")
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'hello\n' }])
})

test('a traceback becomes the error, its lines apart again', () => {
  const it = screen()
  it.write('stdout', 'before\r\n')
  it.write('stderr', TRACEBACK)
  it.end(1, false)
  expect(it.outputs()).toEqual([
    { kind: 'text', text: 'before\n' },
    {
      kind: 'error',
      text: "NameError  Traceback (most recent call last)\nCell In[1], line 1\n----> 1 missing\n\nNameError: name 'missing' is not defined",
    },
  ])
})

test('a syntax error has no ruler, and is an error all the same', () => {
  const it = screen()
  it.write('stderr', '  Cell In[1], line 1\n    x = = 1\n        ^\nSyntaxError: invalid syntax\n\n')
  it.end(1, false)
  expect(it.outputs()).toEqual([
    { kind: 'error', text: '  Cell In[1], line 1\n    x = = 1\n        ^\nSyntaxError: invalid syntax' },
  ])
})

test('an error raised while another was handled keeps both', () => {
  const it = screen()
  const first = `${'-'.repeat(75)}\nZeroDivisionError  Traceback (most recent call last)\nCell In[1]\nZeroDivisionError: division by zero`
  const between = 'During handling of the above exception, another exception occurred:'
  it.write('stderr', `${first}\n\n${between}\n\n${first.replaceAll('ZeroDivision', 'Key')}\n`)
  it.end(1, false)
  const [error, ...rest] = it.outputs()
  expect(rest).toEqual([])
  expect(error).toMatchObject({ kind: 'error' })
  expect(JSON.stringify(error)).toContain('ZeroDivisionError: division')
})

test('a warning on the error stream is no failure', () => {
  const it = screen()
  it.write('stderr', 'UserWarning: slow\n')
  it.end(0, false)
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'UserWarning: slow\n' }])
})

test('an exit code alone is told in words', () => {
  const it = screen()
  it.end(3, false)
  expect(it.outputs()).toEqual([{ kind: 'error', text: 'It ended with exit code 3.' }])
})

test("a fault of the command itself never shows, its link and token least of all", () => {
  for (const fault of [
    'Traceback (most recent call last):\r\n  File "C:\\Users\\me\\colab_cli\\runtime.py", line 9\r\nError: https://x.colab.dev/?token=ya29\r\n',
    '╭──── Traceback (most recent call last) ────╮\r\n│ token = ya29 │\r\n',
  ]) {
    const it = screen()
    it.write('stdout', 'step 1\r\n')
    for (const letter of fault) {
      it.write('stderr', letter)
      expect(JSON.stringify(it.outputs())).not.toMatch(/token|ya29|colab_cli/)
    }
    it.end(1, false)
    expect(it.outputs()).toEqual([
      { kind: 'text', text: 'step 1\n' },
      { kind: 'error', text: 'The link to the machine broke before this finished. Press Run to try again.' },
    ])
  }
})

test("a traceback the person's own code prints stays", () => {
  const it = screen()
  const text = 'Traceback (most recent call last):\n  File "/content/train.py", line 3\nValueError: x\ngoing on\n'
  it.write('stderr', text)
  it.end(0, false)
  expect(it.outputs()).toEqual([{ kind: 'text', text }])
})

test('a stopped cell shows no traceback', () => {
  const it = screen()
  it.write('stdout', 'step 1\n')
  it.write('stderr', TRACEBACK.replaceAll('NameError', 'KeyboardInterrupt'))
  it.end(1, true)
  expect(it.outputs()).toEqual([{ kind: 'text', text: 'step 1\n' }])
})

test('several pictures in one cell each keep their own file, and their captions go', () => {
  const it = screen()
  it.write('stdout', 'a\r\n<Figure size 640x480 with 1 Axes>\r\n\r\n[Image saved to: C:/Temp/tmp1.png]\r\n')
  it.write('stdout', '<Figure size 640x480 with 1 Axes>\r\n\r\n[Image saved to: C:/Temp/tmp2.png]\r\nb\r\n')
  expect(it.outputs()).toEqual([
    { kind: 'text', text: 'a\n' },
    { kind: 'image', path: 'C:/Temp/tmp1.png' },
    { kind: 'image', path: 'C:/Temp/tmp2.png' },
    { kind: 'text', text: 'b\n' },
  ])
  it.replacePicture('C:/Temp/tmp1.png', { kind: 'image', path: 'C:/kept.png' })
  expect(it.outputs()[1]).toEqual({ kind: 'image', path: 'C:/kept.png' })
})

test('code cannot name a file of this PC as its picture', () => {
  const it = screen()
  it.write('stdout', '[Image saved to: C:/Users/me/private.png]\n')
  expect(it.outputs()).toEqual([{ kind: 'text', text: '[Image saved to: C:/Users/me/private.png]\n' }])
})

test('60,000 characters are kept at most, the start and the end', () => {
  const it = screen()
  for (let n = 0; n < 20_000; n++) it.write('stdout', `line ${n}\n`)
  const all = it.outputs().map(one => (one.kind === 'text' ? one.text : '')).join('')
  expect(all.length).toBeLessThanOrEqual(LIMIT)
  expect(all.length).toBeGreaterThan(LIMIT - 200)
  expect(all).toStartWith('line 0\nline 1\n')
  expect(all).toEndWith('line 19999\n')
  expect(all).toMatch(/\[[\d,]+ characters left out here\]/)

  // Read back from a file it is the same, not cut again.
  const again = screen()
  again.write('stdout', all)
  expect(again.outputs()).toEqual(it.outputs())
})

test('one endless line is capped while it grows', () => {
  const it = screen()
  it.write('stdout', 'x'.repeat(200_000))
  const [only] = it.outputs()
  expect(only?.kind === 'text' ? only.text.length : 0).toBeLessThanOrEqual(LIMIT)
})

test('cells are added, moved and removed', () => {
  const two = book(cell('a'), cell('b'))
  const ids = (one: Notebook) => one.cells.map(({ id }) => id).join('')
  expect(ids(addCell(two, 'a', 'code', 'n'))).toBe('anb')
  expect(ids(addCell(two, null, 'code', 'n'))).toBe('abn')
  expect(addCell(two, 'b', 'markdown', 'n').editing).toBe('n')
  expect(ids(moved(two, 'b', -1))).toBe('ba')
  expect(ids(moved(two, 'b', 1))).toBe('ab')
  expect(ids(removed(two, 'a'))).toBe('b')
  expect(moved(two, 'b', -1).isDirty).toBe(true)
})

test('after a reload nothing is left running, and what waited waits no more', () => {
  const was = book(cell('a', { state: 'running', count: 4 }), cell('b', { state: 'queued' }), cell('c', { state: 'ok' }))
  expect(wakened(was).cells.map(one => one.state)).toEqual(['stopped', 'idle', 'ok'])
})

test('clearing drops outputs, counts and marks, but not from a running cell', () => {
  const out = [{ kind: 'text' as const, text: 'x' }]
  const was = book(cell('a', { state: 'failed', count: 4, seconds: 2, outputs: out }), cell('b', { state: 'running', outputs: out }))
  expect(cleared(was).cells).toEqual([cell('a'), cell('b', { state: 'running', outputs: out })])
})

test('counts go on from the highest', () => {
  expect(nextCount(book(cell('a', { count: 4 }), cell('b')))).toBe(5)
  expect(nextCount(book())).toBe(1)
})

test('seconds in Colab words', () => {
  expect([0.4, 2.2, 59.9, 125, 3840].map(took)).toEqual(['0s', '2s', '1m 0s', '2m 5s', '1h 4m'])
})

test('a cell that changes the folder is known', () => {
  expect(['%cd repo', '!ls\n  %cd /content', 'os.chdir("x")', '%pushd x'].every(movesFolder)).toBe(true)
  expect(['!cd repo && ls', 'x = 1', '%%bash\ncd repo'].some(movesFolder)).toBe(false)
})
