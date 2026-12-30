// How each answer changes what is known, which command is due next, and the machine types. Pure.
import { atom } from 'claude-code'

import type { Detailed, StatusAnswer } from './parse'
import type { Job, Plan, Reading, Usage, Watch } from '../types'

export const TICK_MS = 5_000
export const TIMEOUT_MS = 45_000
const STATUS_MS = 30_000
const USAGE_MS = 300_000
const READ_BUSY_MS = 10_000
const READ_IDLE_MS = 30_000
export const START_MS = 60_000
const MISSES_TO_OLD = 3

export const NO_WATCH: Watch = {
  cli: 'unasked',
  statusAt: null,
  statusMisses: 0,
  machine: null,
  others: 0,
  goneAt: null,
  activeAt: null,
  reading: null,
  movedAt: null,
  readMisses: 0,
  usage: null,
}

export const NO_PLAN: Plan = {
  statusAt: null,
  usageAt: null,
  readAt: null,
  startAt: null,
  heldUntil: 0,
}

// Change a tag when that value's fields change: it declines what an earlier version stored,
// which outlives a reload.
export const watch = atom({ plugin: 'colab-pane', key: 'watch' } as const, NO_WATCH, {
  shape: 'watch-2',
})
export const plan = atom({ plugin: 'colab-pane', key: 'plan' } as const, NO_PLAN, { shape: 'plan-1' })

/** What `Start machine` offers. `flag` is absent for a machine with a processor alone. */
export const TYPES = [
  { value: 'CPU', hasMemory: true },
  { value: 'T4', flag: '--gpu', hasMemory: true },
  { value: 'L4', flag: '--gpu', hasMemory: false },
  { value: 'G4', flag: '--gpu', hasMemory: false },
  { value: 'A100', flag: '--gpu', hasMemory: true },
  { value: 'H100', flag: '--gpu', hasMemory: false },
  { value: 'v5e1', flag: '--tpu', hasMemory: false },
  { value: 'v6e1', flag: '--tpu', hasMemory: false },
] as const

export const hasMemory = (pick: string) => TYPES.some(one => one.value === pick && one.hasMemory)

/** A machine type in words, which is also the name its price is kept under. */
export const typeName = (type: string, isHighMemory: boolean) =>
  `${/^v\de\d$/i.test(type) ? `TPU ${type.toLowerCase()}` : type}${isHighMemory ? ', more memory' : ''}`

export function newArgs(name: string, pick: string, isHighMemory: boolean): string[] {
  const type = TYPES.find(one => one.value === pick)

  return [
    'new',
    '-s',
    name,
    ...(type && 'flag' in type ? [type.flag, pick] : []),
    ...(isHighMemory && hasMemory(pick) ? ['--high-mem'] : []),
  ]
}

export const isRunning = (job: Job) => job.state === 'running'
export const hasFailure = (job: Job) => job.state === 'failed' || (job.failed ?? 0) > 0

/** The job the pane is about: the one that runs, else the newest. */
export const leadJob = (reading: Reading | null): Job | undefined =>
  reading?.jobs.find(isRunning) ?? reading?.jobs[0]

/** Three reads in a row brought nothing new. */
export const isReadingOld = (watch: Watch) => watch.readMisses >= MISSES_TO_OLD
export const isStatusOld = (watch: Watch) => watch.statusMisses >= MISSES_TO_OLD

const latest = (...times: (number | null)[]) => {
  const known = times.filter(time => time !== null)

  return known.length > 0 ? Math.max(...known) : null
}

export function onStatus(watch: Watch, answer: StatusAnswer, now: number): Watch {
  if (answer.kind === 'failed') return { ...watch, statusMisses: watch.statusMisses + 1 }
  if (answer.kind !== 'ok') return { ...watch, cli: answer.kind }

  const known: Watch = { ...watch, cli: 'ok', statusAt: now, statusMisses: 0 }
  const { machines } = answer
  // Stay with the machine on show while it is on, so the pane does not flip.
  const machine =
    machines.find(one => one.name === watch.machine?.name) ??
    machines.find(one => one.isBusy) ??
    machines[0]
  if (!machine) {
    return { ...known, machine: null, others: 0, goneAt: watch.machine ? now : watch.goneAt }
  }

  const isNew = machine.name !== watch.machine?.name
  const base: Watch = isNew
    ? { ...known, goneAt: null, activeAt: null, reading: null, movedAt: null, readMisses: 0 }
    : known
  // A time ahead of this clock was read in another time zone.
  const lastRunAt = machine.lastRunAt !== null && machine.lastRunAt <= now ? machine.lastRunAt : null

  return {
    ...base,
    machine,
    others: machines.length - 1,
    activeAt: latest(base.activeAt, lastRunAt, machine.isBusy ? now : null),
  }
}

export function onReading(watch: Watch, reading: Reading | null, now: number): Watch {
  if (!reading || reading.t === watch.reading?.t) {
    return { ...watch, readMisses: watch.readMisses + 1 }
  }

  // Load without a log is still work: do not call that machine idle.
  const isWorking =
    reading.jobs.some(isRunning) || (reading.gpu?.util ?? 0) >= 10 || reading.cpu.util >= 30
  const quietSeconds = Math.min(reading.up_s, ...reading.jobs.map(job => reading.t - job.updated))

  return {
    ...watch,
    reading,
    movedAt: now,
    readMisses: 0,
    activeAt: latest(watch.activeAt, isWorking ? now : now - Math.max(0, quietSeconds) * 1000),
  }
}

export const onUsage = (watch: Watch, usage: Usage | null): Watch =>
  usage ? { ...watch, usage } : watch

/** The jobs that stopped running between two readings of one machine. */
export function finishedJobs(before: Watch, after: Watch): Job[] {
  const { reading } = before
  if (!reading || !after.reading || before.machine?.name !== after.machine?.name) return []

  return after.reading.jobs.filter(job => {
    if (isRunning(job)) return false
    const was = reading.jobs.find(one => one.name === job.name)

    // The second half is a job that started and finished between the two.
    return (was !== undefined && isRunning(was)) || job.updated > reading.t
  })
}

export type Command = 'status' | 'usage' | 'start' | 'read'

export function nextCommand(watch: Watch, plan: Plan, now: number): Command | null {
  // A tick lands a little to either side of a period, so half a tick counts.
  const isDue = (at: number | null, period: number) =>
    at === null || now - at >= period - TICK_MS / 2

  if (isDue(plan.statusAt, STATUS_MS)) return 'status'
  if (watch.cli !== 'ok') return null
  if (isDue(plan.usageAt, USAGE_MS)) return 'usage'
  if (!watch.machine) return null
  // An older watcher still sends numbers, but answers no request.
  const isOutdated = (watch.reading as Detailed | null)?.isOutdated === true
  const canStart = plan.startAt === null || now - plan.startAt >= START_MS
  if (canStart && (watch.readMisses > 0 || isOutdated)) return 'start'

  const isActive = watch.machine.isBusy || !watch.reading || watch.reading.jobs.some(isRunning)

  return isDue(plan.readAt, isActive ? READ_BUSY_MS : READ_IDLE_MS) ? 'read' : null
}
