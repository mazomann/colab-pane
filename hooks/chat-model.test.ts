import { expect, test } from 'claude-code/testing'

import { cellOf, colabLines, ended, outputOf, started } from './chat-model'

test('finds the lines that run on Colab, without paths, pipes or timeouts', () => {
  expect(
    colabLines(
      'export PATH="$PATH:x"; timeout 80 colab new -s demo --gpu T4 2>&1 | tail -1; timeout 60 C:/bin/colab.exe exec -s demo -f "C:/a b/demo.py" --timeout 40',
    ),
  ).toEqual(['!colab new -s demo --gpu T4', '!colab exec -s demo -f demo.py --timeout 40'])
})

test('leaves alone commands that only look, and text that only names it', () => {
  expect(cellOf('Bash', { command: 'colab status; colab usage' })).toBe(null)
  expect(cellOf('Bash', { command: 'ls colab-watch/run' })).toBe(null)
  expect(cellOf('Bash', { command: "cat > a.md <<'EOF'\ncolab new -s x\nEOF\nls" })).toBe(null)
  expect(cellOf('Read', { command: 'colab new' })).toBe(null)
  expect(cellOf('Bash', null)).toBe(null)
})

test('a long list of lines is cut and counted', () => {
  const cell = cellOf('Bash', { command: Array(9).fill('colab exec -f a.py').join('\n'), description: 'Run it' })
  expect(cell?.title).toBe('Run it')
  expect(cell?.code.length).toBe(6)
  expect(cell?.code.at(-1)).toBe('# and 4 more')
})

test('keeps the end of the output, without colors or progress rewrites', () => {
  const lines = Array.from({ length: 20 }, (_, n) => `line ${n}`).join('\n')
  expect(outputOf({ stdout: `${lines}\n\n`, stderr: '' })).toEqual({
    lines: Array.from({ length: 14 }, (_, n) => `line ${n + 6}`),
    hidden: 6,
  })
  expect(outputOf('\u001b[31mbad\u001b[0m\n10%\r100%').lines).toEqual(['bad', '100%'])
  expect(outputOf(undefined)).toEqual({ lines: [], hidden: 0 })
})

test('runs are counted up and keep their times', () => {
  const two = started(started([], 'a', 1), 'b', 5)
  expect(two.map(one => one.count)).toEqual([1, 2])
  expect(ended(two, 'a', 9)[0]).toEqual({ id: 'a', count: 1, startedAt: 1, endedAt: 9 })
})
