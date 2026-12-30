// The Files tab apart from its drawing: paths, order, words, and what a name may be.
import type { RemoteFile, Watch } from '../types'

export const DRIVE = '/content/drive'
export const TEXT_MAX = 200 * 1024
export const PICTURE_MAX = 20 * 1024 * 1024
/** The engine draws this much of a field's text, so a longer one would be saved cut. */
export const EDIT_MAX = 100_000

/** Leaves work to go on by itself. What fails has said so by then, or the mod is unloading. */
export const goOn = (work: Promise<unknown>) => void work.catch(() => {})

export const join = (folder: string, name: string) =>
  folder === '/' ? `/${name}` : `${folder}/${name}`

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** The last part of a path on this PC. */
export const localName = (path: string) => path.slice(path.search(/[^\\/]*$/))

export function crumbs(folder: string) {
  const parts = folder.split('/').filter(part => part !== '')

  return [
    { label: '/', path: '/' },
    ...parts.map((label, at) => ({ label, path: `/${parts.slice(0, at + 1).join('/')}` })),
  ]
}

export const sorted = (entries: readonly RemoteFile[]) =>
  [...entries].sort(
    (a, b) =>
      Number(b.isFolder) - Number(a.isFolder) ||
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  )

export function sizeText(bytes: number | null) {
  if (bytes === null) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let left = bytes
  let unit = 0
  while (left >= 1024 && unit < units.length - 1) {
    left /= 1024
    unit++
  }

  return `${left < 10 ? Math.round(left * 10) / 10 : Math.round(left)} ${units[unit]}`
}

/** How long ago, both in seconds on the machine's clock. */
export function ageText(changed: number | null, now: number) {
  if (changed === null) return ''
  const minutes = Math.floor((now - changed) / 60)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes} min`
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h`

  return `${Math.floor(minutes / 60 / 24)} d`
}

/** The machine's own rule, so that no Delete is offered that it would refuse. */
export const isDeletable = (path: string) =>
  /^\/content\/(?!(?:drive|\.colab-watch)(?:\/|$))/.test(path)

export function nameProblem(name: string) {
  if (name.trim() === '') return 'Type a name for the folder.'
  if (name === '.' || name === '..' || name.includes('/'))
    return 'A folder name cannot have / in it.'

  return null
}

/** A name for Windows' Save box. PowerShell ends a quoted text on curly quotes too. */
export function saveName(name: string) {
  const safe = name
    .replace(/[\u2018-\u201b]/g, "'")
    .replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, '_')
    .replace(/[. ]+$/, '')
  const dot = safe.lastIndexOf('.')
  const end = dot > 0 ? safe.slice(dot).slice(0, 20) : ''

  return safe.length <= 150 ? safe || 'file' : safe.slice(0, 150 - end.length) + end
}

/** A name as it is drawn: in one line, its end kept, nothing in it that turns the text round. */
export function shorten(name: string, room: number) {
  const plain = name.replace(/[\x00-\x1f\x7f-\x9f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '?')
  const half = Math.max(3, Math.floor((room - 2) / 2))

  return plain.length <= room ? plain : `${plain.slice(0, half)}...${plain.slice(-half)}`
}

const isWindowsText = (text: string) => /\r\n/.test(text) && !/(^|[^\r])\n/.test(text)

/** A file's text as a field holds it. */
export const shown = (text: string) => text.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')

/** What was typed, with the line ends and the opening mark that `before` had. */
export const asTyped = (typed: string, before: string) =>
  (before.startsWith('\uFEFF') ? '\uFEFF' : '') +
  (isWindowsText(before) ? typed.replaceAll('\n', '\r\n') : typed)

/** Whether a field can hold the text and give it back whole: no odd marks, not too long. */
export const canEdit = (text: string) =>
  text.length <= EDIT_MAX &&
  !/[\x00-\x08\x0b-\x1f\x7f]/.test(shown(text)) &&
  asTyped(shown(text), text) === text

export const isPicture = (name: string) => /\.(png|jpe?g|gif|bmp|tiff?)$/i.test(name)

/** Width and height from a PNG's first 24 bytes. */
export function pngSize(bytes: Uint8Array) {
  const at = (from: number) =>
    bytes.slice(from, from + 4).reduce((sum, byte) => sum * 256 + byte, 0)

  return { width: at(16), height: at(20) }
}

/** Names the machine that is on, so a tab can tell when another took its place. */
export const machineId = (watch: Watch) =>
  watch.machine && `${watch.machine.name} ${watch.machine.hardware}`
