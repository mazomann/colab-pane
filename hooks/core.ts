// What every tab uses: running `colab`, tracking what a button started, Windows file pickers.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Action, Controls } from '../types'

export const PLUGIN = 'colab-pane'
export const ROOT = '/content'

export const controls = atom(
  { plugin: 'colab-pane', key: 'controls' } as const,
  { tab: 'notebook', pick: 'T4', isHighMemory: false, confirming: null } satisfies Controls as Controls,
  { shape: 'controls-2' },
)
export const actions = atom({ plugin: 'colab-pane', key: 'actions' } as const, [] as Action[], {
  shape: 'actions-1',
})

const CHILD = { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }

export type Ran = { exitCode: number; output: string }
export type Answered = Ran | 'missing' | 'failed'

export const isDone = (ran: Answered): ran is Ran => typeof ran === 'object' && ran.exitCode === 0

export async function home($: EngineInterface) {
  return (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
}

export async function cliPath($: EngineInterface) {
  return `${await home($)}/.local/bin/colab.exe`
}

/** A file on this PC that only this session writes. */
export async function tempFile($: EngineInterface, name: string) {
  const folder = (await $.env.get('TEMP')) ?? (await home($))

  return `${folder}/colab-pane-${await $.session.id()}-${name}`
}

/** Runs one `colab` command to its end. Its output can hold links: parse it, never show it whole. */
export async function colab(
  $: EngineInterface,
  args: readonly string[],
  timeoutMs = 45_000,
): Promise<Answered> {
  const cli = await cliPath($)
  try {
    // Input is closed at once, so a sign-in question ends the command instead of holding it.
    const ran = await $.process.run([cli, ...args], { env: CHILD, stdin: '', timeoutMs })

    return { exitCode: ran.exitCode, output: `${ran.stdout}\n${ran.stderr}` }
  } catch {
    return (await $.fs.exists(cli)) ? 'failed' : 'missing'
  }
}

/** Runs one `colab` command and hands over its text as it comes. Resolves the exit code. */
export async function colabStream(
  $: EngineInterface,
  args: readonly string[],
  onText: (text: string, stream: 'stdout' | 'stderr') => Promise<void>,
): Promise<number | null> {
  const child = $.process.spawn({ argv: [await cliPath($), ...args], env: CHILD, input: '' })
  for (;;) {
    const step = await child.next()
    if (step.done) return step.value.code
    await onText(step.value.text, step.value.stream)
  }
}

/** Shows `label` as going while `work` runs, then how it ended. `work` answers the note to end on. */
export async function act(
  $: EngineInterface,
  label: string,
  work: () => Promise<{ isOk: boolean; note: string | null }>,
) {
  const action: Action = {
    id: crypto.randomUUID(),
    label,
    state: 'running',
    note: null,
    startedAt: await $.clock.now(),
  }
  await update($, actions, list => [...list, action].slice(-8))
  const end = await work().catch(() => ({ isOk: false, note: 'It did not work. Try again.' }))
  await update($, actions, list =>
    list.map(one =>
      one.id === action.id
        ? { ...one, state: end.isOk ? ('done' as const) : ('failed' as const), note: end.note }
        : one,
    ),
  )

  return end.isOk
}

export async function isActing($: EngineInterface) {
  return (await read($, actions)).some(one => one.state === 'running')
}

async function powershell($: EngineInterface, script: string) {
  const ran = await $.process
    .run(['powershell', '-NoProfile', '-STA', '-Command', script], { timeoutMs: 600_000 })
    .catch(() => null)

  return (ran?.stdout ?? '').split(/\r?\n/).filter(line => line !== '')
}

const DIALOG = `Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$top = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }`
// PowerShell ends a quoted text at a curly quote too, so each kind is doubled.
const quoted = (text: string) => `'${text.replace(/['\u2018-\u201b]/g, '$&$&')}'`

/** Windows' own Open box. Resolves the picked paths, none when the person cancels. */
export function pickFiles($: EngineInterface, filter: string, isMany: boolean) {
  return powershell(
    $,
    `${DIALOG}
$box = New-Object System.Windows.Forms.OpenFileDialog
$box.Filter = ${quoted(filter)}
$box.Multiselect = $${isMany}
if ($box.ShowDialog($top) -eq 'OK') { $box.FileNames }`,
  )
}

/** Windows' own Save box, which asks before it replaces a file. Undefined when cancelled. */
export async function pickSave($: EngineInterface, filter: string, name: string) {
  return (
    await powershell(
      $,
      `${DIALOG}
$box = New-Object System.Windows.Forms.SaveFileDialog
$box.Filter = ${quoted(filter)}
$box.FileName = ${quoted(name)}
if ($box.ShowDialog($top) -eq 'OK') { $box.FileName }`,
    )
  )[0]
}
