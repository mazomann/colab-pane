// Every color, corner, icon, word and button face of the pane, measured on Colab's own page.
// The other files name them and never spell them.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { OUTLINES } from './glyphs'

/** Each color as Colab's dark page has it, then as its light page does. */
export const PALETTE = {
  page: ['#131314', '#f8fafd'],
  bar: ['#1e1f20', '#f0f4f9'],
  sheet: ['#282a2c', '#ffffff'],
  /** A terminal is dark on both. */
  shell: ['#1e1f20', '#1e1f20'],
  shellText: ['#e3e3e3', '#e3e3e3'],
  /** Open menus: a step above everything they lie over. */
  menu: ['#333537', '#f0f4f9'],
  hover: ['#3c3e41', '#dfe3e8'],
  text: ['#e3e3e3', '#1f1f1f'],
  quiet: ['#c4c7c5', '#444746'],
  line: ['#444746', '#c4c7c5'],
  /** The border of the chosen cell. */
  chosen: ['#8e918f', '#0b57d0'],
  accent: ['#a8c7fa', '#0b57d0'],
  /** Over the page while a dialog waits: the one color that is seen through. */
  scrim: ['#0000008c', '#00000052'],
  openDisc: ['#0842a0', '#d3e3fd'],
  openIcon: ['#d3e3fd', '#0842a0'],
  pill: ['#a8c7fa', '#0b57d0'],
  onPill: ['#062e6f', '#ffffff'],
  start: ['#c2e7ff', '#0b57d0'],
  onStart: ['#001d35', '#ffffff'],
  soft: ['#004a77', '#c2e7ff'],
  onSoft: ['#c2e7ff', '#004a77'],
  disc: ['#e3e3e3', '#1f1f1f'],
  onDisc: ['#282a2c', '#ffffff'],
  orange: ['#f9ab00', '#f9ab00'],
  orangeDeep: ['#e8710a', '#e8710a'],
  good: ['#6dd58c', '#146c2e'],
  warn: ['#fdd663', '#b06000'],
  badText: ['#f2b8b5', '#b3261e'],
  bad: ['#e46962', '#b3261e'],
  code: ['#d4d4d4', '#000000'],
  codeNumber: ['#b5cea8', '#116644'],
  codeKeyword: ['#c99cc6', '#9723b4'],
  codeCall: ['#dcdcaa', '#6a5221'],
  codeString: ['#ce9178', '#a31515'],
  codeComment: ['#82b76c', '#008000'],
  codeMagic: ['#82c6ff', '#0000ff'],
} as const

export type Paint = keyof typeof PALETTE

/** What the other surfaces have for a color: they keep their own page, so they get their own keys. */
const PLAIN: Partial<Record<Paint, string>> = {
  bar: 'userMessageBackground',
  sheet: 'userMessageBackground',
  hover: 'userMessageBackgroundHover',
  quiet: 'inactive',
  line: 'promptBorder',
  accent: 'suggestion',
  good: 'success',
  warn: 'warning',
  badText: 'error',
  bad: 'error',
}

const SITE = 'site-theme'
/** Which color of each pair is drawn: the pane's own site theme, whatever the app's is. */
let column: 0 | 1 = 0

/** Call before each drawing: another session may have changed it. */
export async function loadSite($: EngineInterface) {
  column = (await $.store.get(SITE).catch(() => undefined)) === 'light' ? 1 : 0
}

export async function switchSite($: EngineInterface) {
  await $.store.set(SITE, column === 0 ? 'light' : 'dark')
  $.ui.invalidate('ui.render')
}

export const isLight = () => column === 1

/** A palette color for a Box or a Text. */
export const tint = (e: Pane, paint: Paint): string | undefined =>
  e.surface === 'desktop' ? PALETTE[paint][column] : PLAIN[paint]

/** CSS pixels as the columns and rows that a Box counts in. */
export const across = (px: number) => px / 8.45
export const down = (px: number) => px / 20

type Pane = RenderInput<'Pane'>

/** Too narrow for the words of the toolbar and for a rail at the side: Colab changes over too. */
export const isNarrow = (e: Pane) => e.props.bodyColumns < 60
/** How far the page goes past what the app gives it: all but 4 pixels of that is cut off. */
export const REACH = 4
export const pageWidth = (e: Pane) => Math.floor(e.props.bodyColumns * 8.45) + 2 * REACH
/** The sheet, beside the rail or under it. */
export const sheetWidth = (e: Pane) => pageWidth(e) - (isNarrow(e) ? 0 : 56)
/** What a tab leaves free at each side of the sheet. */
export const margin = (e: Pane) => (isNarrow(e) ? 16 : 24)
/** The pixels a tab may draw in, side to side. */
export const tabWidth = (e: Pane) =>
  e.surface === 'desktop'
    ? sheetWidth(e) - 2 * margin(e)
    : Math.round(Math.max(24, e.props.bodyColumns) * 8.7)

/** Google's Material shapes on a 24 by 24 field. */
export const ICONS = {
  play: 'M8 5v14l11-7z',
  runAll: 'M10 8.64L15.27 12 10 15.36V8.64M8 5v14l11-7L8 5z',
  stop: 'M6 6h12v12H6z',
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  close:
    'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  up: 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z',
  down: 'M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z',
  dropDown: 'M7 10l5 5 5-5z',
  edit: 'M14.06 9.02l.92.92L5.92 19H5v-.92l9.06-9.06M17.66 3c-.25 0-.51.1-.7.29l-1.83 1.83 3.75 3.75 1.83-1.83c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.2-.2-.45-.29-.71-.29zm-3.6 3.19L3 17.25V21h3.75L17.81 9.94l-3.75-3.75z',
  delete:
    'M16 9v10H8V9h8m-1.5-6h-5l-1 1H5v2h14V4h-3.5l-1-1zM18 7H6v12c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7zM9.75 10.5h1.5v7h-1.5zM12.75 10.5h1.5v7h-1.5z',
  folder:
    'M9.17 6l2 2H20v10H4V6h5.17M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z',
  newFolder:
    'M20 6h-8l-2-2H4c-1.11 0-1.99.89-1.99 2L2 18c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V8c0-1.11-.89-2-2-2zm0 12H4V6h5.17l2 2H20v10zm-8-4h2v2h2v-2h2v-2h-2v-2h-2v2h-2z',
  file: 'M8 16h8v2H8zm0-4h8v2H8zm6-10H6c-1.1 0-2 .9-2 2v16c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm4 18H6V4h7v5h5v11z',
  drive: 'M7.71 3.5L1.15 15l3.43 6 6.55-11.5zM9.73 15L6.3 21h13.12l3.43-6zM22.28 14L15.42 2H8.58l6.86 12z',
  refresh:
    'M17.65 6.35A7.958 7.958 0 0012 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0112 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
  upload: 'M9 16h6v-6h4l-7-7-7 7h4zm3-10.17L14.17 8H13v6h-2V8H9.83L12 5.83zM5 18h14v2H5z',
  download: 'M19 9h-4V3H9v6H5l7 7 7-7zm-8 2V5h2v6h1.17L12 13.17 9.83 11H11zm-6 7h14v2H5z',
  save: 'M17 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V7l-4-4zm2 16H5V5h11.17L19 7.83V19zm-7-7c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3zM6 6h9v4H6z',
  code: 'M9.4 16.6L4.8 12l4.6-4.6L8 6l-6 6 6 6 1.4-1.4zm5.2 0l4.6-4.6-4.6-4.6L16 6l6 6-6 6-1.4-1.4z',
  text: 'M2.5 4v3h5v12h3V7h5V4h-13zm19 5h-9v3h3v7h3v-7h3V9z',
  braces:
    'M4 7v2c0 .55-.45 1-1 1H2v4h1c.55 0 1 .45 1 1v2c0 1.65 1.35 3 3 3h3v-2H7c-.55 0-1-.45-1-1v-2c0-1.3-.84-2.42-2-2.83v-.34C5.16 11.42 6 10.3 6 9V7c0-.55.45-1 1-1h3V4H7C5.35 4 4 5.35 4 7zm17 3c-.55 0-1-.45-1-1V7c0-1.65-1.35-3-3-3h-3v2h3c.55 0 1 .45 1 1v2c0 1.3.84 2.42 2 2.83v.34c-1.16.41-2 1.52-2 2.83v2c0 .55-.45 1-1 1h-3v2h3c1.65 0 3-1.35 3-3v-2c0-.55.45-1 1-1h1v-4h-1z',
  link: 'M17 7h-4v2h4c1.65 0 3 1.35 3 3s-1.35 3-3 3h-4v2h4c2.76 0 5-2.24 5-5s-2.24-5-5-5zm-6 8H7c-1.65 0-3-1.35-3-3s1.35-3 3-3h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-2zm-3-4h8v2H8z',
  power:
    'M13 3h-2v10h2V3zm4.83 2.17l-1.42 1.42A6.92 6.92 0 0119 12c0 3.87-3.13 7-7 7s-7-3.13-7-7c0-2.27 1.08-4.28 2.76-5.56L6.17 5.17A8.932 8.932 0 003 12c0 4.97 4.03 9 9 9s9-4.03 9-9c0-2.74-1.23-5.18-3.17-6.83z',
  theme:
    'M12 22c5.52 0 10-4.48 10-10S17.52 2 12 2 2 6.48 2 12s4.48 10 10 10zm1-17.93c3.94.49 7 3.85 7 7.93s-3.05 7.44-7 7.93V4.07z',
  box: 'M20 2H4c-1 0-2 .9-2 2v3.01c0 .72.43 1.34 1 1.69V20c0 1.1 1.1 2 2 2h14c.9 0 2-.9 2-2V8.7c.57-.35 1-.97 1-1.69V4c0-1.1-1-2-2-2zm-1 18H5V9h14v11zm1-13H4V4h16v3zM9 12h6v2H9z',
  more: 'M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
  list: 'M4 10.5c-.83 0-1.5.67-1.5 1.5s.67 1.5 1.5 1.5 1.5-.67 1.5-1.5-.67-1.5-1.5-1.5zm0-6c-.83 0-1.5.67-1.5 1.5S3.17 7.5 4 7.5 5.5 6.83 5.5 6 4.83 4.5 4 4.5zm0 12c-.83 0-1.5.68-1.5 1.5s.68 1.5 1.5 1.5 1.5-.68 1.5-1.5-.67-1.5-1.5-1.5zM7 19h14v-2H7v2zm0-6h14v-2H7v2zm0-8v2h14V5H7z',
  terminal:
    'M20 4H4c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.89-2-2-2zm0 14H4V8h16v10zm-2-1h-6v-2h6v2zM7.5 17l-1.41-1.41L8.67 13l-2.59-2.59L7.5 9l4 4-4 4z',
  chart: 'M5 9.2h3V19H5zM10.6 5h2.8v14h-2.8zm5.6 8H19v6h-2.8z',
  chip: 'M15 9H9v6h6V9zm-2 4h-2v-2h2v2zm8-2V9h-2V7c0-1.1-.9-2-2-2h-2V3h-2v2h-2V3H9v2H7c-1.1 0-2 .9-2 2v2H3v2h2v2H3v2h2v2c0 1.1.9 2 2 2h2v2h2v-2h2v2h2v-2h2c1.1 0 2-.9 2-2v-2h2v-2h-2v-2h2zm-4 6H7V7h10v10z',
} as const

export type Icon = keyof typeof ICONS

/** An Svg's props but its `alt`: `<Svg {...face('pill', { text: 'Run' })} alt="Run" />`. */
export type Drawn = { source: string; width: number; height: number }

const kept = new Map<string, unknown>()

/** Every tick draws the same words and faces again, so each is made once. */
function once<T>(key: string, make: () => T): T {
  if (kept.size > 1000) kept.clear()
  if (!kept.has(key)) kept.set(key, make())

  return kept.get(key) as T
}

// Words

export type Weight = 400 | 500
/** The title, the menus, the toolbar and the bottom bar. */
const FRAME: Weight = 400

const shifted = (path: string, by: number) =>
  path.replace(/([MLHQC])([^A-Z]*)/g, (_, command: string, numbers: string) => {
    const all = numbers.match(/-?\d+/g) ?? []

    return `${command}${all.map((one, at) => (command === 'H' || at % 2 === 0 ? Number(one) + by : one)).join(' ')}`
  })

/** A text as one path, 1000 units to the em, or null when a letter of it has no outline. */
const outline = (text: string, weight: Weight) =>
  once(`outline ${weight} ${text}`, () => {
    const { glyphs, kern } = OUTLINES[weight]
    let width = 0
    let path = ''
    let before = ''
    for (const letter of text) {
      const glyph = Object.hasOwn(glyphs, letter) ? glyphs[letter] : undefined
      if (!glyph) return null
      width += kern[before + letter] ?? 0
      path += shifted(glyph[1], width)
      width += glyph[0]
      before = letter
    }

    return { width, path }
  })

/** Whether every letter of `text` can be drawn; one that cannot leaves the whole word to Text. */
const hasOutline = (text: string) => outline(text, FRAME) !== null

/** How wide `text` is drawn, in CSS pixels. */
export const wordWidth = (text: string, size = 14, weight: Weight = FRAME) =>
  ((outline(text, weight)?.width ?? text.length * 560) * size) / 1000

/** `text` cut to `room` pixels, with an ellipsis when it was cut. */
export function fitted(text: string, room: number, size = 14, weight: Weight = FRAME) {
  if (wordWidth(text, size, weight) <= room) return text
  let cut = text
  while (cut !== '' && wordWidth(`${cut}\u2026`, size, weight) > room) cut = cut.slice(0, -1)

  return `${cut.trimEnd()}\u2026`
}

/** A word inside a drawing, its letters standing on `y`. */
export function svgWord(
  text: string,
  at: { x: number; y: number; size?: number; weight?: Weight; paint?: Paint },
): string {
  const { x, y, size = 14, weight = FRAME, paint = 'text' } = at

  return `<path class="f-${paint}" transform="translate(${+x.toFixed(2)} ${y}) scale(${size / 1000})" d="${outline(text, weight)?.path ?? ''}"/>`
}

/** Where letters of `size` stand to sit in the middle of `height`. */
const standing = (height: number, size: number) => Math.round(height / 2 + size * 0.355)

/** The steps of Text nearest to a word's size. */
const STEPS = [
  [20, 'title'],
  [16, 'heading'],
  [14, 'body'],
  [0, 'footnote'],
] as const

/**
 * A fixed word of the page's frame, in the page's own letters. It falls back to Text off the
 * desktop, for a letter with no outline, and past `room` pixels, since a drawing cannot wrap.
 */
export function word(
  $: EngineInterface,
  e: Pane,
  text: string,
  options: { size?: number; weight?: Weight; paint?: Paint; room?: number } = {},
): RenderElement {
  const { size = 14, weight = FRAME, paint = 'text', room = Infinity } = options
  if (e.surface !== 'desktop' || !hasOutline(text) || wordWidth(text, size, weight) > room) {
    const { Text } = $.ui.resolve(e)

    return Text({
      size: STEPS.find(([least]) => size >= least)?.[1],
      weight: weight === 500 ? 'medium' : 'regular',
      color: tint(e, paint),
      children: text,
    })
  }
  const { Svg } = $.ui.resolve(e)
  const height = Math.round(size * 1.45)
  const drawn = once(`word ${column} ${size} ${weight} ${paint} ${text}`, () =>
    svg(
      Math.ceil(wordWidth(text, size, weight)),
      height,
      svgWord(text, { x: 0, y: standing(height, size), size, weight, paint }),
    ),
  )

  return Svg({ ...drawn, alt: text })
}

// Drawings

export const svgIcon = (name: Icon, at: { x: number; y: number; size?: number; paint?: Paint }) =>
  `<path class="f-${at.paint ?? 'text'}" transform="translate(${at.x} ${at.y}) scale(${(at.size ?? 18) / 24})" d="${ICONS[name]}"/>`

/**
 * A whole drawing. In `body`, `class="f-accent"` fills with a palette color and `class="s-line"`
 * strokes with one.
 */
export function svg(width: number, height: number, body: string): Drawn {
  const used = [...new Set(body.match(/\b[fs]-[A-Za-z]+\b(?=[^<>]*")/g) ?? [])].filter(
    one => one.slice(2) in PALETTE,
  )
  const rules = used
    .map(
      one =>
        `.${one}{${one.startsWith('f') ? 'fill' : 'stroke'}:${PALETTE[one.slice(2) as Paint][column]}}`,
    )
    .join('')

  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><style>${rules}</style>${body}</svg>`,
    width,
    height,
  }
}

/** A filled plate with `body` drawn on it, for what one drawing can hold whole. */
export const plate = (
  width: number,
  height: number,
  { radius = Math.min(width, height) / 2, paint = 'bar' as Paint, body = '' } = {},
) =>
  svg(
    width,
    height,
    `<rect class="f-${paint}" width="${width}" height="${height}" rx="${radius}"/>${body}`,
  )

/** Clockwise from the top left. */
export const CORNERS = [
  { top: 0, left: 0 },
  { top: 0, right: 0 },
  { bottom: 0, right: 0 },
  { bottom: 0, left: 0 },
] as const

/**
 * One corner of a sheet. With `behind`, it covers a square corner with what lies behind the sheet,
 * a pixel past its edges so that no seam shows, and draws the `edge` along the curve; without, it is
 * the round piece itself.
 */
export const corner = (turn: number, radius: number, paint: Paint, behind?: Paint, edge?: Paint) =>
  once(`corner ${column} ${turn} ${radius} ${paint} ${behind} ${edge}`, () => {
    const r = radius
    const side = behind ? r + 1 : r
    const curve = edge
      ? `<path class="s-${edge}" fill="none" d="M${side} 1.5A${r - 0.5} ${r - 0.5} 0 0 0 1.5 ${side}"/>`
      : ''
    const shape = behind
      ? `<path class="f-${behind}" d="M0 0H${side}V1A${r} ${r} 0 0 0 1 ${side}H0z"/>${curve}`
      : `<path class="f-${paint}" d="M0 ${r}A${r} ${r} 0 0 1 ${r} 0V${r}z"/>`

    return svg(side, side, `<g transform="rotate(${turn * 90} ${side / 2} ${side / 2})">${shape}</g>`)
  })

/** The pane's own mark: a ringed notebook in the page's orange. */
export const mark = (size: number) =>
  once(`mark ${column} ${size}`, () =>
    svg(
      size,
      size,
      `<g transform="scale(${size / 40})"><rect class="f-orange" x="8" y="4" width="26" height="32" rx="5"/><path class="f-orangeDeep" d="M13 4h3v32h-3a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5z"/><path class="s-orangeDeep" d="M5 12h6M5 20h6M5 28h6" stroke-width="3" stroke-linecap="round"/><path class="s-page" d="M21 14h8M21 20h8M21 26h4" stroke-width="2.4" stroke-linecap="round"/></g>`,
    ),
  )

/**
 * The first child of a `position="relative"` Box that lies on an absolute one. The app gives a Box a
 * place in the layers only when it holds an absolute Box itself; without, it is painted underneath.
 */
export function lift($: EngineInterface, e: Pane): RenderElement {
  const { Box } = $.ui.resolve(e)

  return Box({ position: 'absolute', top: 0, left: 0 })
}

// Buttons

/**
 * `pill` a dialog's one filled button, `start` and `soft` the two of the header, `outline` a button
 * on a sheet, `text` a word in the accent color, `quiet` a toolbar item, `float` one over a cell's
 * edge, `menu` a name in the menu bar, `item` a row of an open menu, `round` an icon alone, `run` a code cell's disc.
 */
export type Kind =
  | 'pill'
  | 'start'
  | 'soft'
  | 'outline'
  | 'text'
  | 'quiet'
  | 'float'
  | 'menu'
  | 'item'
  | 'round'
  | 'run'

/** `open` marks a `round` and a `menu`; `running` and `queued` turn a `run`, and fade any other kind. */
export type State = 'idle' | 'open' | 'running' | 'queued'

type Look = { height: number; padding: number; ink: Paint; weight: Weight; fill?: Paint; edge?: Paint }
const FACES: Record<Exclude<Kind, 'round' | 'run'>, Look> = {
  pill: { height: 36, padding: 16, ink: 'onPill', weight: 500, fill: 'pill' },
  start: { height: 40, padding: 20, ink: 'onStart', weight: 500, fill: 'start' },
  soft: { height: 40, padding: 18, ink: 'onSoft', weight: 500, fill: 'soft' },
  outline: { height: 32, padding: 14, ink: 'accent', weight: 500, edge: 'line' },
  text: { height: 36, padding: 12, ink: 'accent', weight: 500 },
  quiet: { height: 32, padding: 8, ink: 'text', weight: 500 },
  float: { height: 28, padding: 10, ink: 'text', weight: FRAME, fill: 'bar' },
  menu: { height: 24, padding: 8, ink: 'text', weight: 500 },
  item: { height: 32, padding: 14, ink: 'text', weight: FRAME },
}

const RUN = {
  idle: `<circle class="f-disc" cx="14" cy="14" r="11"/>${svgIcon('play', { x: 6, y: 6, size: 16, paint: 'onDisc' })}`,
  running: `<circle class="f-disc" cx="14" cy="14" r="9.5"/><rect class="f-onDisc" x="10.5" y="10.5" width="7" height="7"/><circle class="s-accent" cx="14" cy="14" r="12.5" fill="none" stroke-width="2" stroke-dasharray="56 23"><animateTransform attributeName="transform" type="rotate" from="0 14 14" to="360 14 14" dur="1.2s" repeatCount="indefinite"/></circle>`,
  queued: `<circle class="f-disc" cx="14" cy="14" r="9.5" opacity=".6"/><rect class="f-onDisc" x="10.5" y="10.5" width="7" height="7"/><circle class="s-quiet" cx="14" cy="14" r="12.5" fill="none" stroke-width="1.5" stroke-dasharray="2 3"/>`,
}

type FaceOptions = {
  icon?: Icon
  text?: string
  /** A second icon, where the word would stand. */
  then?: Icon
  /** Widens it past what its text needs. */
  width?: number
  state?: State
  /** A `round`'s, and its icon's. */
  size?: number
  glyph?: number
  paint?: Paint
}

/** The face of a button, its size in its `width` and `height`. */
export const face = (kind: Kind, options: FaceOptions = {}): Drawn =>
  once(`face ${column} ${kind} ${JSON.stringify(options)}`, () => drawFace(kind, options))

function drawFace(kind: Kind, options: FaceOptions): Drawn {
  const { icon, then, text = '', state = 'idle', paint, size = 40 } = options
  if (kind === 'run') return svg(28, 28, state === 'open' ? RUN.idle : RUN[state])

  const isFaded = state === 'running' || state === 'queued'
  const faded = (body: string) => (isFaded ? `<g opacity=".6">${body}</g>` : body)
  if (kind === 'round') {
    const isOpen = state === 'open'
    const glyph = options.glyph ?? Math.round(size * 0.6)
    const at = (size - glyph) / 2
    const disc = `<circle class="f-openDisc" cx="${size / 2}" cy="${size / 2}" r="${size / 2}"/>`
    const ink = paint ?? (isOpen ? 'openIcon' : 'text')

    return svg(
      size,
      size,
      (isOpen ? disc : '') +
        faded(svgIcon(icon ?? 'more', { x: at, y: at, size: glyph, paint: ink })),
    )
  }

  const { height, padding, ink, weight, fill, edge } = FACES[kind]
  const isRow = kind === 'item'
  const gap = icon && text ? (isRow ? 12 : 6) : 0
  const inner = (icon ? 18 : 0) + (then ? 20 : 0) + gap + wordWidth(text, 14, weight)
  const width = Math.max(options.width ?? 0, Math.ceil(inner + 2 * padding))
  const left = isRow ? padding : +((width - inner) / 2).toFixed(2)
  const color = paint ?? ink
  const plateOf = fill
    ? `<rect class="f-${fill}" width="${width}" height="${height}" rx="${height / 2}"/>`
    : edge
      ? `<rect class="s-${edge}" fill="none" x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="${(height - 1) / 2}"/>`
      : state === 'open'
        ? `<rect class="f-hover" width="${width}" height="${height}" rx="4"/>`
        : ''
  const glyph = icon
    ? svgIcon(icon, { x: left, y: (height - 18) / 2, paint: isRow ? 'quiet' : color })
    : ''
  const second = then
    ? svgIcon(then, { x: left + 18, y: (height - 20) / 2, size: 20, paint: color })
    : ''
  const letters = svgWord(text, {
    x: left + (icon ? 18 + gap : 0),
    y: standing(height, 14),
    weight,
    paint: color,
  })

  return svg(width, height, plateOf + faded(glyph + second + letters))
}

/** How round the light under a pointer is. A filled button has its own color and gets none. */
const HOVER: Partial<Record<Kind, number>> = { outline: 16, text: 18, quiet: 16, menu: 4, round: 20 }

/**
 * One button on every surface: its face on the desktop, a plain labelled Button elsewhere. `label`
 * is read out, and drawn where there is no face; `text` is the word on the face, `label` when absent
 * on every kind that has words.
 */
export function lookButton(
  $: EngineInterface,
  e: Pane,
  button: Omit<FaceOptions, 'text'> & {
    key: string
    kind: Kind
    label: string
    text?: string
    /** Drawn in place of the kind's own face. */
    drawn?: Drawn
    onPress: () => void | Promise<unknown>
  },
): RenderElement {
  const { key, kind, label, onPress, text = label, drawn, ...options } = button
  if (e.surface !== 'desktop') {
    const { Button } = $.ui.resolve(e)
    if (kind === 'pill' || kind === 'start') {
      return Button({ key, label, variant: 'primary', onPress })
    }

    return Button({ key, label: options.state === 'open' ? `[${label}]` : label, onPress })
  }
  const { Box, Button, Svg, Text } = $.ui.resolve(e)
  const isWordless = kind === 'round' || kind === 'run'
  if (!isWordless && !drawn && !hasOutline(text)) {
    const { ink, fill } = FACES[kind]

    return Button({
      key,
      label,
      plain: true,
      onPress,
      children: Box({
        paddingX: 1,
        paddingY: 0.3,
        backgroundColor: fill && tint(e, fill),
        children: Text({ color: tint(e, options.paint ?? ink), wrap: 'truncate-end', children: text }),
      }),
    })
  }
  const own = drawn ?? face(kind, isWordless ? options : { ...options, text })
  const pressed = Button({ key, label, plain: true, onPress, children: Svg({ ...own, alt: label }) })
  if (kind === 'item') {
    return Box({
      key: `over:${key}`,
      hover: { backgroundColor: tint(e, 'hover') },
      children: pressed,
    })
  }
  const radius = HOVER[kind]
  // The light is the site's, so a word on the terminal's own dark goes without.
  const isPlain = options.state === 'open' || options.paint === 'shellText'
  if (radius === undefined || isPlain) return pressed
  const lit = once(`lit ${column} ${own.width} ${own.height} ${radius}`, () =>
    plate(own.width, own.height, { radius: Math.min(radius, own.height / 2), paint: 'hover' }),
  )

  return Box({
    key: `over:${key}`,
    position: 'relative',
    flexShrink: 0,
    children: [
      Box({
        position: 'absolute',
        top: 0,
        left: 0,
        display: 'none',
        hover: { display: 'flex' },
        children: Svg({ ...lit, alt: '' }),
      }),
      Box({ position: 'relative', children: [lift($, e), pressed] }),
    ],
  })
}
