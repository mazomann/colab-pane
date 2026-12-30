// What the Files tab's buttons do on the machine and on this PC.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { act, controls as sharedControls, pickFiles, pickSave, ROOT, tempFile } from './core'
import {
  asTyped,
  goOn,
  isPicture,
  join,
  localName,
  machineId,
  nameOf,
  nameProblem,
  PICTURE_MAX,
  saveName,
  shorten,
  sorted,
  TEXT_MAX,
} from './files-model'
import { ask, getFile, putFile } from './link'
import { watch as shared } from './model'
import type { Files } from '../types'

const FRESH: Files = { folder: ROOT, entries: null, open: null, deleting: null, note: null }
const ANY_FILE = 'All files (*.*)|*.*'
export const PAGE = 200
/** Long enough that a redraw with the kept text seldom meets a key being pressed. */
const SETTLE_MS = 2_000

// The loader reads a value's name off an atom made in the same file, so an imported one is refused.
const watch = atom({ plugin: 'colab-pane', key: 'watch' } as const, shared.initial, {
  shape: shared.shape ?? '',
})
const controls = atom({ plugin: 'colab-pane', key: 'controls' } as const, sharedControls.initial, {
  shape: sharedControls.shape ?? '',
})
const files = atom({ plugin: 'colab-pane', key: 'files' } as const, FRESH, { shape: 'files-1' })

export type Choice = { key: string; label: string; run: () => void }
export type Question = { title: string; text: string | null; choices: Choice[] }

/** Lives as long as the work it tells of: a reload of the mod ends both. */
export const now = {
  going: new Set<string>(),
  /** The folder whose list is on its way. */
  loading: null as string | null,
  progress: null as string | null,
  question: null as Question | null,
  menu: null as string | null,
  isNaming: false,
  hasDrive: false,
  room: PAGE,
  /** What the editor holds, ahead of the state by up to SETTLE_MS. */
  typed: null as { path: string; text: string } | null,
}
let loads = 0
let opens = 0
let edits = 0
let machines = 0
let hasListFailed = false

/** What the tab draws from. */
export async function seen($: EngineInterface) {
  return { ...(await read($, watch)), files: await read($, files) }
}

function redraw($: EngineInterface) {
  $.ui.invalidate('ui.render')
}

function say($: EngineInterface, note: string | null) {
  return update($, files, one => ({ ...one, note }))
}

async function machineName($: EngineInterface) {
  return (await read($, watch)).machine?.name ?? null
}

const short = (path: string) => shorten(nameOf(path) || '/', 40)

export function set($: EngineInterface, change: Partial<typeof now>) {
  Object.assign(now, change)
  redraw($)
}

/** Runs `work` unless the same press is still going. It gets the machine and whether that one is still on. */
async function once(
  $: EngineInterface,
  key: string,
  work: (machine: string, isStillOn: () => boolean) => Promise<unknown>,
) {
  if (now.going.has(key)) return
  now.going.add(key)
  redraw($)
  const era = machines
  try {
    const machine = await machineName($)
    if (machine === null) await say($, 'No machine is on. Start one first.')
    else await work(machine, () => era === machines)
  } catch {
    await say($, 'It did not work. Try again.')
  } finally {
    now.going.delete(key)
    redraw($)
  }
}

export async function load($: EngineInterface, folder: string) {
  const mine = ++loads
  set($, { loading: folder })
  const machine = await machineName($)
  const reply = machine
    ? await ask($, machine, { do: 'list', path: folder }).catch(() => null)
    : null
  if (mine !== loads) return
  now.loading = null
  const entries = reply?.isOk ? reply.entries : undefined
  if (entries) {
    if (folder === ROOT) now.hasDrive = entries.some(one => one.name === 'drive' && one.isFolder)
    await update($, files, one => {
      if (one.folder !== folder) Object.assign(now, { room: PAGE, menu: null })
      const deleting = one.folder === folder ? one.deleting : null

      // A note about something else stays: this list may have come by itself.
      const note = one.folder === folder && !hasListFailed ? one.note : null
      hasListFailed = false

      return { ...one, folder, entries: sorted(entries), deleting, note }
    })
  } else {
    hasListFailed = true
    await say(
      $,
      `Could not list ${short(folder)}. ${reply?.error ?? 'Press Refresh to try again.'}`,
    )
  }
  redraw($)
}

/** After a change of the pane's own: shows it, unless the person has moved on. */
async function show($: EngineInterface, folder: string) {
  const { folder: current } = await read($, files)
  if (current === folder && (now.loading === null || now.loading === folder)) await load($, folder)
}

async function refresh($: EngineInterface) {
  if (now.loading === null) await load($, (await read($, files)).folder)
}

export async function pressRefresh($: EngineInterface) {
  await say($, null)
  await refresh($)
}

export async function enter($: EngineInterface, folder: string) {
  if (now.loading === folder) return
  opens++
  await leave($, () => goOn(load($, folder)))
}

/** Closes the open file, and asks first when that would lose an edit. */
export async function leave($: EngineInterface, then: () => void = () => {}) {
  const { open } = await read($, files)
  const close = async () => {
    set($, { question: null })
    await closeFile($)
    then()
  }
  if (!open?.isDirty) return close()
  set($, {
    question: {
      title: `Save ${short(open.path)}?`,
      text: 'Your changes are not on the machine yet.',
      choices: [
        { key: 'stay', label: 'Keep editing', run: () => set($, { question: null }) },
        { key: 'discard', label: 'Discard', run: () => goOn(close()) },
        {
          key: 'save-leave',
          label: 'Save',
          run: () => {
            set($, { question: null })
            goOn(
              save($).then(async () => {
                if (!(await read($, files)).open?.isDirty) await close()
              }),
            )
          },
        },
      ],
    },
  })
}

async function closeFile($: EngineInterface) {
  const { open } = await read($, files)
  now.typed = null
  opens++
  await update($, files, one => ({ ...one, open: null, note: null }))
  if (open?.image) await $.fs.remove(open.image).catch(() => {})
}

// A desktop draws PNG alone, at most 2 MiB of it: 800 by 800 at 3 bytes a pixel always fits.
const TO_PNG = `$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$from = [Drawing.Image]::FromFile($env:PANE_FROM)
$scale = [Math]::Min(1.0, 800 / [Math]::Max($from.Width, $from.Height))
$wide = [Math]::Max(1, [int]($from.Width * $scale))
$high = [Math]::Max(1, [int]($from.Height * $scale))
$to = New-Object Drawing.Bitmap $wide, $high, ([Drawing.Imaging.PixelFormat]::Format24bppRgb)
$pen = [Drawing.Graphics]::FromImage($to)
$pen.Clear([Drawing.Color]::White)
$pen.InterpolationMode = 'HighQualityBicubic'
$pen.DrawImage($from, 0, 0, $wide, $high)
$to.Save($env:PANE_TO, [Drawing.Imaging.ImageFormat]::Png)`

async function toPng($: EngineInterface, from: string) {
  const to = await tempFile($, `${crypto.randomUUID()}.png`)
  const ran = await $.process
    .run(['powershell', '-NoProfile', '-Command', TO_PNG], {
      env: { PANE_FROM: from, PANE_TO: to },
      timeoutMs: 30_000,
    })
    .catch(() => null)

  return ran?.exitCode === 0 ? to : null
}

async function readText($: EngineInterface, local: string) {
  const { base64 } = await $.fs.read(local, { as: 'bytes' })
  const bytes = Uint8Array.from(atob(base64), one => one.charCodeAt(0))
  const text = new TextDecoder().decode(bytes)
  if (/[\0\uFFFD]/.test(text)) return null

  // The decoder drops this mark; the file keeps it when it is saved.
  return base64.startsWith('77u/') ? `\uFEFF${text}` : text
}

/** What a file holds that can be shown; neither when it is too big or of another kind. */
async function fetched($: EngineInterface, machine: string, path: string, size: number | null) {
  const none = { text: null, image: null }
  const isImage = isPicture(nameOf(path))
  const most = isImage ? PICTURE_MAX : TEXT_MAX
  if ((size ?? 0) > most) return none
  const local = await tempFile($, `${crypto.randomUUID()}.bin`)
  if (!(await getFile($, machine, path, local))) return 'failed'
  try {
    // It may have grown since it was listed.
    if ((await $.fs.stat(local)).size > most) return none

    return isImage
      ? { text: null, image: await toPng($, local) }
      : { text: await readText($, local), image: null }
  } finally {
    await $.fs.remove(local).catch(() => {})
  }
}

export function openFile($: EngineInterface, path: string, size: number | null) {
  return once($, `open:${path}`, async machine => {
    const mine = ++opens
    await say($, null)
    const found = await fetched($, machine, path, size)
    if (mine !== opens) {
      if (found !== 'failed' && found.image) await $.fs.remove(found.image).catch(() => {})

      return
    }
    if (found === 'failed') return say($, `Could not open ${short(path)}. Press it to try again.`)
    now.typed = null
    await update($, files, one => ({ ...one, open: { path, ...found, isDirty: false } }))
  })
}

type Open = NonNullable<Files['open']>

/** The open file's text as it goes to disk, with what was typed last. */
const latest = (open: Open) =>
  now.typed?.path === open.path ? asTyped(now.typed.text, open.text ?? '') : open.text

export async function type($: EngineInterface, path: string, text: string) {
  now.typed = { path, text }
  const mine = ++edits
  const { open } = await read($, files)
  if (open?.path === path && !open.isDirty) {
    await update($, files, one => ({ ...one, open: one.open && { ...one.open, isDirty: true } }))
  }
  await $.clock.sleep(SETTLE_MS)
  if (mine !== edits) return
  await update($, files, one =>
    one.open?.path === path ? { ...one, open: { ...one.open, text: latest(one.open) } } : one,
  )
}

export function save($: EngineInterface) {
  return once($, 'save', async (machine, isStillOn) => {
    const { open } = await read($, files)
    const text = open && latest(open)
    if (!open || text === null) return
    await say($, null)
    const local = await tempFile($, `${crypto.randomUUID()}.txt`)
    await $.fs.write(local, text)
    const isSaved = await putFile($, machine, local, open.path)
    await $.fs.remove(local).catch(() => {})
    if (!isSaved) return say($, `Could not save ${short(open.path)}. Press Save to try again.`)
    if (!isStillOn()) return
    await update($, files, one => {
      if (one.open?.path !== open.path) return one
      const after = latest(one.open)

      return { ...one, open: { ...one.open, text: after, isDirty: after !== text } }
    })
    goOn(show($, (await read($, files)).folder))
  })
}

async function send($: EngineInterface, machine: string, folder: string, paths: string[]) {
  const failed: string[] = []
  const count =
    paths.length === 1 ? shorten(localName(paths[0] ?? ''), 40) : `${paths.length} files`
  await act($, `Uploading ${count}`, async () => {
    for (const [at, path] of paths.entries()) {
      set($, { progress: `Uploading ${at + 1} of ${paths.length}` })
      const name = localName(path)
      if (!(await putFile($, machine, path, join(folder, name)).catch(() => false))) {
        failed.push(shorten(name, 40))
      }
    }
    if (failed.length === 0) return { isOk: true, note: `Uploaded ${count}.` }
    const some = failed.slice(0, 5).join(', ') + (failed.length > 5 ? ' and more' : '')

    return {
      isOk: false,
      note: `${paths.length - failed.length} of ${paths.length} uploaded. Not ${some}. Press Upload to try again.`,
    }
  }).finally(() => set($, { progress: null }))
  await show($, folder)
}

export function upload($: EngineInterface) {
  return once($, 'upload', async machine => {
    const { folder, entries } = await read($, files)
    const paths = await pickFiles($, ANY_FILE, true)
    if (paths.length === 0) return
    const here = new Set(entries?.map(one => one.name))
    const same = paths.map(localName).filter(name => here.has(name))
    if (same.length === 0) return send($, machine, folder, paths)
    const isOne = same.length === 1
    set($, {
      question: {
        title: isOne ? `Replace ${shorten(same[0] ?? '', 40)}?` : `Replace ${same.length} files?`,
        text: `${isOne ? 'A file with this name is' : 'Files with these names are'} already in ${short(folder)}.`,
        choices: [
          { key: 'keep', label: 'Cancel', run: () => set($, { question: null }) },
          {
            key: 'replace',
            label: 'Replace',
            run: () => {
              set($, { question: null })
              goOn(once($, 'upload', () => send($, machine, folder, paths)))
            },
          },
        ],
      },
    })
  })
}

export function download($: EngineInterface, path: string) {
  return once($, `download:${path}`, async machine => {
    const local = await pickSave($, ANY_FILE, saveName(nameOf(path)))
    if (local === undefined) return
    await act($, `Downloading ${short(path)}`, async () =>
      (await getFile($, machine, path, local))
        ? { isOk: true, note: `Downloaded ${short(path)}.` }
        : { isOk: false, note: `Could not download ${short(path)}. Press Download to try again.` },
    )
  })
}

export function askDelete($: EngineInterface, path: string | null) {
  return update($, files, one => ({ ...one, deleting: path, note: null }))
}

export function remove($: EngineInterface, path: string) {
  return once($, `delete:${path}`, async (machine, isStillOn) => {
    const { folder } = await read($, files)
    const reply = await ask($, machine, { do: 'delete', path })
    if (!isStillOn()) return
    const isGone = reply?.isOk === true
    await update($, files, one => ({
      ...one,
      deleting: one.deleting === path ? null : one.deleting,
      entries:
        isGone && one.folder === folder
          ? (one.entries?.filter(entry => join(folder, entry.name) !== path) ?? null)
          : one.entries,
      note: isGone
        ? null
        : `Could not delete ${short(path)}. ${reply?.error ?? 'Press Delete to try again.'}`,
    }))
    if (isGone) goOn(show($, folder))
  })
}

export function makeFolder($: EngineInterface, name: string) {
  return once($, 'mkdir', async (machine, isStillOn) => {
    const problem = nameProblem(name)
    if (problem) return say($, problem)
    const { folder } = await read($, files)
    const reply = await ask($, machine, { do: 'mkdir', path: join(folder, name) })
    if (!isStillOn()) return
    if (!reply?.isOk) {
      return say(
        $,
        `Could not make ${shorten(name, 40)}. ${reply?.error ?? 'Press Enter to try again.'}`,
      )
    }
    set($, { isNaming: false })
    goOn(show($, folder))
  })
}

/** Another machine holds other files; only an edit that is not saved yet is worth keeping. */
async function startOver($: EngineInterface) {
  machines++
  loads++
  opens++
  set($, {
    loading: null,
    question: null,
    menu: null,
    isNaming: false,
    hasDrive: false,
    room: PAGE,
  })
  await update($, files, one =>
    one.open?.isDirty
      ? {
          ...FRESH,
          open: one.open,
          note: 'This edit is from the machine before. Save puts it on this one.',
        }
      : FRESH,
  )
}

/** Call at session start: lists the folder when the tab opens, and starts over on a new machine. */
export function startFiles($: EngineInterface) {
  let known: string | null | undefined
  let isShown = false
  const look = async () => {
    const watched = await read($, watch)
    const id = machineId(watched)
    // Unset is this copy's first look, where what an earlier copy kept is still right.
    const isNew = known !== undefined && id !== null && id !== known
    known = id
    if (isNew) {
      isShown = false
      await startOver($)
    }
    const isOpen =
      id !== null && watched.reading !== null && (await read($, controls)).tab === 'files'
    const isOpening = isOpen && !isShown
    isShown = isOpen
    if (!isOpening) return
    await refresh($)
    if ((await read($, files)).folder !== ROOT) await findDrive($)
  }
  $.clock.every(1_000, () => goOn(look()))
}

async function findDrive($: EngineInterface) {
  const machine = await machineName($)
  const reply = machine && (await ask($, machine, { do: 'list', path: ROOT }).catch(() => null))
  if (!reply || !reply.entries) return
  set($, { hasDrive: reply.entries.some(one => one.name === 'drive' && one.isFolder) })
}
