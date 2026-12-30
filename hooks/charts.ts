// The pictures of the Monitor tab and the connect state: use over time, the tests as squares. Pure.
import { plate, svg, svgIcon, svgWord, wordWidth } from './look'
import type { Drawn } from './look'
import type { Job } from '../types'

const SAMPLES = 120
const MOST_SQUARES = 1000

/**
 * One level over the last 10 minutes, newest at the right edge, always 0 to 100 high, so that the
 * charts stacked under each other share both axes. A short history leaves the left side empty.
 */
export function levelChart(history: number[], isHigh: boolean, width: number): Drawn {
  const height = 34
  const y = (value: number) => (height - 2 - ((height - 5) * value) / 100).toFixed(1)
  const x = (index: number) =>
    (width - 2 - ((history.length - 1 - index) * (width - 4)) / (SAMPLES - 1)).toFixed(1)
  const points = history.map((value, index) => `${x(index)} ${y(value)}`)
  const paint = isHigh ? 'bad' : 'accent'
  const [first] = points
  const last = points.at(-1)

  const body = `<path class="s-line" d="M${width / 2} 0V${height}" stroke-dasharray="2 3"/>${
      first === undefined
        ? ''
        : `<path class="f-${paint}" opacity=".22" d="M${x(0)} ${height}L${points.join('L')}V${height}z"/><path class="s-${paint}" fill="none" stroke-width="1.75" stroke-linejoin="round" d="M${points.join('L')}"/><circle class="f-${paint}" cx="${last!.split(' ')[0]}" cy="${last!.split(' ')[1]}" r="2.25"/>`
    }`

  return plate(width, height, { radius: 6, body })
}

type Square = 'p' | 'f' | 's' | '-'

export type Grid = {
  squares: Square[]
  /** How many tests one square stands for. */
  each: number
  /** Finished tests too old to be in the list, and how many of them failed. */
  unseen: number
  unseenFailed: number
}

/** One square a test in the order they ran, then one for each still to run. */
export function gridOf(job: Job): Grid | null {
  const { outcomes } = job
  const finished = Math.max(outcomes.length, job.done ?? 0)
  const toRun = Math.max(0, (job.total ?? 0) - finished)
  const count = outcomes.length + toRun
  if (count === 0) return null

  const each = Math.ceil(count / MOST_SQUARES)
  const squares = Array.from({ length: Math.ceil(count / each) }, (_, n): Square => {
    const part = outcomes.slice(n * each, (n + 1) * each)
    if (part === '') return '-'
    if (part.includes('f')) return 'f'

    return part.includes('p') ? 'p' : 's'
  })
  const seenFailed = outcomes.split('f').length - 1

  return {
    squares,
    each,
    unseen: finished - outcomes.length,
    unseenFailed: Math.max(0, (job.failed ?? 0) - seenFailed),
  }
}

/** What the squares cannot say by themselves, in words. */
export function gridNote({ each, unseen, unseenFailed }: Grid): string | undefined {
  const notes = [
    each > 1 && `Each square is ${each} tests, red if any of them failed.`,
    unseen > 0 &&
      `The first ${unseen} tests are not drawn${unseenFailed > 0 ? `, ${unseenFailed} of them failed` : ''}.`,
  ].filter(Boolean)

  return notes.length > 0 ? notes.join(' ') : undefined
}

export function testGrid({ squares }: Grid, width: number): Drawn {
  const pitch = squares.length <= 240 ? 12 : squares.length <= 500 ? 10 : 8
  const across = Math.max(1, Math.floor(width / pitch))
  const rows = Math.ceil(squares.length / across)
  const at = (index: number, inset: number) => {
    const side = pitch - 2 * inset

    return `M${(index % across) * pitch + inset} ${Math.floor(index / across) * pitch + inset}h${side}v${side}h-${side}z`
  }
  const shape = (kind: Square, inset: number) =>
    squares.map((one, index) => (one === kind ? at(index, inset) : '')).join('')
  const layer = (kind: Square, inset: number, look: string) => {
    const d = shape(kind, inset)

    return d === '' ? '' : `<path ${look} stroke-linejoin="round" d="${d}"/>`
  }

  return svg(
    across * pitch,
    rows * pitch,
    layer('p', 1.5, 'class="f-good" opacity=".45"') +
      layer('-', 2, 'class="s-line" fill="none"') +
      layer('s', 2.25, 'class="s-quiet" fill="none" stroke-width="1.5"') +
      // Drawn last and to the edge of its place, so that one in a thousand is seen.
      layer('f', 0.5, 'class="f-bad"'),
  )
}

const LEVEL = 32

/** Colab's connect state: a check, a line each for memory and disk, the machine, and an arrow. */
export function connectState(
  /** Its type, left out where there is no room for it. */
  name: string | undefined,
  levels: { ram: number; disk: number } | null,
): Drawn {
  const pieces = [svgIcon('check', { x: 6, y: 7, paint: 'good' })]
  let x = 32
  for (const [text, percent] of levels
    ? ([
        ['RAM', levels.ram],
        ['Disk', levels.disk],
      ] as const)
    : []) {
    const paint = percent >= 90 ? 'bad' : 'good'
    pieces.push(
      svgWord(text, { x, y: 17, size: 12 }),
      `<rect class="f-line" x="${x}" y="22" width="${LEVEL}" height="3" rx="1.5"/>`,
      `<rect class="f-${paint}" x="${x}" y="22" width="${Math.max(2, (LEVEL * percent) / 100).toFixed(1)}" height="3" rx="1.5"/>`,
    )
    x += LEVEL + 10
  }
  if (name !== undefined) {
    pieces.push(svgWord(name, { x: x + 2, y: 21 }))
    x += Math.ceil(wordWidth(name)) + 6
  }
  pieces.push(svgIcon('dropDown', { x: x - 2, y: 6, size: 20 }))

  return svg(x + 24, 32, pieces.join(''))
}

/** The same place while no machine is on, and while one is on its way. */
export function connectWord(isConnecting: boolean): Drawn {
  const text = isConnecting ? 'Connecting' : 'Connect'
  const dots = isConnecting
    ? [10, 16, 22].map(x => `<circle class="f-orange" cx="${x}" cy="16" r="1.75"/>`).join('')
    : ''
  const from = isConnecting ? 34 : 8
  const end = from + Math.ceil(wordWidth(text))

  return svg(
    end + 34,
    32,
    dots +
      svgWord(text, { x: from, y: 21, paint: isConnecting ? 'quiet' : 'text' }) +
      svgIcon('dropDown', { x: end + 8, y: 6, size: 20 }),
  )
}

/** The disk line under the files. */
export function diskLine(free: string, percent: number, width: number): Drawn {
  const right = Math.ceil(wordWidth(free, 13))
  const from = Math.ceil(wordWidth('Disk', 13)) + 12
  const bar = width - from - right - 12

  return svg(
    width,
    24,
    svgWord('Disk', { x: 0, y: 16, size: 13, paint: 'quiet' }) +
      `<rect class="f-line" x="${from}" y="10" width="${bar}" height="4" rx="2"/>` +
      `<rect class="f-accent" x="${from}" y="10" width="${Math.max(4, (bar * percent) / 100).toFixed(1)}" height="4" rx="2"/>` +
      svgWord(free, { x: width - right, y: 16, size: 13, paint: 'quiet' }),
  )
}
