// Asks Colab and the machine for news, one command at a time, beside whatever the person started.
import type { EngineInterface } from 'claude-code'

import { colab, isDone, tempFile } from './core'
import { claim, release } from './kernel'
import {
  finishedJobs,
  nextCommand,
  onReading,
  onStatus,
  onUsage,
  START_MS,
  TICK_MS,
  TIMEOUT_MS,
} from './model'
import type { Command } from './model'
import { isOneMachine, parseReading, parseStatus, parseUsage } from './parse'
import { changeControls, changePlan, changeWatch, getActions, getPlan, getWatch, keepActions } from './state'
import { firstFailure, lostToast, startedToast, statusLine, toastOf } from './words'
import type { Machine, Watch } from '../types'

export const PANE = { id: 'colab', title: 'Colab' }
const REMOTE_STATUS = '/content/.colab-watch/status.json'
const REMOTE_WATCHER = '/content/.colab-watch-watch.py'
const SHOWN_MS = 20_000
/** While someone's code runs the watcher cannot start: how soon that is asked again. */
const START_AGAIN_MS = 15_000

type Change = (watch: Watch) => Watch
const same: Change = one => one

/** What a machine type cost an hour when it was last seen, by its name in words. */
export async function prices($: EngineInterface): Promise<Record<string, number>> {
  const kept = await $.store.get('prices').catch(() => undefined)

  return typeof kept === 'object' && kept !== null ? (kept as Record<string, number>) : {}
}

/** How often this pane turned a machine on or off: a status asked for before the last is wrong. */
let turns = 0

async function poll($: EngineInterface, args: string[]) {
  const now = await $.clock.now()
  await changePlan($, { heldUntil: now + TIMEOUT_MS + TICK_MS })

  return colab($, args, TIMEOUT_MS)
}

async function askStatus($: EngineInterface): Promise<Change> {
  const asked = turns
  const ran = await poll($, ['status'])
  const answer =
    typeof ran === 'object' ? parseStatus(ran.exitCode, ran.output) : ({ kind: ran } as const)
  const now = await $.clock.now()

  return asked !== turns ? same : one => onStatus(one, answer, now)
}

async function askUsage($: EngineInterface, { machine, others }: Watch): Promise<Change> {
  const ran = await poll($, ['usage'])
  const usage = isDone(ran) ? parseUsage(ran.output) : null
  if (machine && others === 0 && usage && usage.rate > 0 && isDone(ran) && isOneMachine(ran.output)) {
    const known = await prices($)
    if (known[machine.hardware] !== usage.rate) {
      await $.store.set('prices', { ...known, [machine.hardware]: usage.rate }).catch(() => undefined)
    }
  }

  return one => onUsage(one, usage)
}

async function askReading($: EngineInterface, machine: string): Promise<Change> {
  const file = await tempFile($, 'status.json')
  const ran = await poll($, ['download', '-s', machine, REMOTE_STATUS, file])
  const reading = isDone(ran) ? parseReading(await $.fs.read(file).catch(() => '')) : null
  const now = await $.clock.now()

  return one => (one.machine?.name === machine ? onReading(one, reading, now) : one)
}

async function startWatcher($: EngineInterface, machine: string): Promise<Change> {
  if (!(await claim($))) {
    await changePlan($, { startAt: (await $.clock.now()) - START_MS + START_AGAIN_MS })

    return same
  }
  try {
    const remote = `${$.plugin.root}/remote`
    const sent = await poll($, ['upload', '-s', machine, `${remote}/watch.py`, REMOTE_WATCHER])
    if (isDone(sent)) {
      await poll($, ['exec', '-s', machine, '-f', `${remote}/start.py`, '--timeout', '30'])
    }
  } finally {
    release()
  }

  return same
}

function run($: EngineInterface, command: Command, before: Watch): Promise<Change> {
  const machine = before.machine?.name ?? ''
  if (command === 'status') return askStatus($)
  if (command === 'usage') return askUsage($, before)

  return command === 'read' ? askReading($, machine) : startWatcher($, machine)
}

/** Writes one change, and answers what was known before and after it. */
async function apply($: EngineInterface, change: Change) {
  const before = await getWatch($)
  await changeWatch($, change)
  const after = await getWatch($)
  $.ui.status(statusLine(after))
  if (before.machine?.name !== after.machine?.name) {
    await changePlan($, { usageAt: null, readAt: null })
    // A question about the machine that went is not asked of the next one.
    await changeControls($, one => ({ ...one, confirming: null }))
  }

  return { before, after }
}

/** Says outside the pane what one answer changed. */
function announce($: EngineInterface, before: Watch, after: Watch) {
  const ended = finishedJobs(before, after)
  const text =
    lostToast(before, after) ??
    (ended.length > 0 ? toastOf(ended) : (firstFailure(before, after) ?? startedToast(before, after)))
  if (text) $.ui.toast(text, { timeoutMs: 12_000 })
}

/** Runs what is due, one command after another, until nothing is. */
async function runDue($: EngineInterface) {
  for (;;) {
    const now = await $.clock.now()
    const known = await getWatch($)
    const command = nextCommand(known, await getPlan($), now)
    if (!command) return

    await changePlan($, { [`${command}At`]: now })
    const { before, after } = await apply($, await run($, command, known))
    announce($, before, after)

    if (command === 'start') {
      // Read at the next tick: the watcher needs a moment to write its first file.
      return changePlan($, { readAt: null })
    }
  }
}

let isTicking = false

export async function tick($: EngineInterface) {
  if (isTicking) return
  isTicking = true
  try {
    // A copy of this module from before a reload may still have a command out.
    if ((await getPlan($)).heldUntil > (await $.clock.now())) return
    await runDue($).finally(() => changePlan($, { heldUntil: 0 }))
  } catch {
    // The mod was unloaded under a command, or a write lost its race: the next tick asks again.
  } finally {
    isTicking = false
  }
}

/** Before Claude's code takes Python: starts the watcher on a machine that has none yet. */
export async function prepare($: EngineInterface) {
  const known = await getWatch($)
  if (isTicking || (known.machine && known.reading)) return
  isTicking = true
  try {
    await apply($, await askStatus($))
    const { machine } = await getWatch($)
    if (!machine) return
    await apply($, await askReading($, machine.name))
    if ((await getWatch($)).reading) return
    await changePlan($, { startAt: await $.clock.now() })
    await startWatcher($, machine.name)
    await changePlan($, { readAt: null })
  } catch {
    // Watching is an extra: the command runs without it.
  } finally {
    await changePlan($, { heldUntil: 0 }).catch(() => undefined)
    isTicking = false
  }
}

/** Asks again now, after something the person did changed what is true there. */
export async function refresh($: EngineInterface, what: 'machine' | 'reading') {
  await changePlan(
    $,
    what === 'machine' ? { statusAt: null, usageAt: null, readAt: null } : { readAt: null },
  )
  void tick($)
}

/** Shows at once the machine this pane just turned on, or that it turned the last one off. */
export async function setMachine($: EngineInterface, machine: Machine | null) {
  const now = await $.clock.now()
  turns++
  await apply($, one => onStatus(one, { kind: 'ok', machines: machine ? [machine] : [] }, now))
  await refresh($, 'machine')
}

const seenDone = new Map<string, number>()

/** Takes the line of an action that worked away once it has been read. */
export async function sweep($: EngineInterface) {
  const now = await $.clock.now()
  const done = (await getActions($)).filter(one => one.state === 'done')
  for (const { id } of done) if (!seenDone.has(id)) seenDone.set(id, now)
  const old = done.filter(one => now - (seenDone.get(one.id) ?? now) >= SHOWN_MS)
  if (old.length === 0) return
  for (const { id } of old) seenDone.delete(id)
  await keepActions($, one => !old.some(gone => gone.id === one.id))
}
