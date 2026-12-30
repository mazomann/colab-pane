// Every word the pane, the toasts and the status line say. Pure.
import { hasFailure, isReadingOld, isRunning, isStatusOld, leadJob } from './model'
import type { Job, Machine, Reading, Usage, Watch } from '../types'

export type Tone = 'plain' | 'good' | 'warn' | 'bad'
export type Line = { text: string; tone: Tone }

/** What the page's frame says of the machine: the one that is on, or why none is. */
export type Header = {
  machine?: {
    /** Its GPU or type alone, for the narrow connect state. */
    name: string
    line: string
    cost?: string
    others?: string
    isBusy: boolean
  }
  headline?: Line
  detail?: string
  /** False while a machine may be on unseen, or the command cannot run. */
  canStart: boolean
  left?: string
}

/** What the Monitor tab draws, top to bottom. */
export type View = {
  /** Absent with no machine: the header says that. */
  headline?: Line
  detail?: string
  /** Shown when nothing else is. */
  empty?: string
  /** The machine spends for nothing: the warning carries its own `Stop machine`. */
  isWasteful: boolean
  notices: Line[]
  leadFailures?: Failures
  job?: {
    progress?: { label: string; value?: number; max?: number; valueText?: string; isFailing: boolean }
    now?: string
    time?: string
    outcome?: string
    counts?: { passed: number; failed: number; skipped: number }
    /** The tests to draw as squares. */
    tests?: Job
    /** Its log name, when it runs and can be stopped. */
    stop?: string
  }
  /** The other jobs that run, by log name. */
  alsoRunning: string[]
  otherFailures: Failures[]
  levels: { label: string; percent: number; isHigh: boolean; history: number[] }[]
  log?: { title: string; lines: string[]; shortCount: number }
  otherJobs: string[]
}
/** `title` is left out when the headline says it already. */
type Failures = { title?: string; names: string[]; more: number }

const IDLE_SECONDS = 600

export function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 1) return 'under a minute'
  if (minutes < 60) return `${minutes} min`
  const rest = minutes % 60

  return `${Math.floor(minutes / 60)} h${rest > 0 ? ` ${rest} min` : ''}`
}

const ago = (seconds: number) => (seconds < 60 ? 'just now' : `${duration(seconds)} ago`)
const tests = (count: number) => `${count} ${count === 1 ? 'test' : 'tests'}`
const of = (job: Job) => (job.total === null ? null : `${job.done ?? 0} of ${job.total}`)
// Rounded down: never more units than there are.
const units = (count: number) => String(count >= 10 ? Math.floor(count) : Math.floor(count * 10) / 10)

const failedToo = (job: Job) => (job.failed ? `, ${job.failed} failed` : '')

/** One job in one line. `when` is absent in a toast, which is always now. */
export function outcome(job: Job, when?: string): string {
  const end = when ? `, ${when}` : ''
  if (isRunning(job)) return `${job.name} is running${of(job) ? `, ${of(job)}` : ''}${failedToo(job)}`
  if (job.failed) {
    return `${job.name}: ${job.total === null ? tests(job.failed) : `${job.failed} of ${tests(job.total)}`} failed${end}`
  }
  if (job.state === 'failed') return `${job.name} failed${end}`
  if (job.state === 'ended') return `${job.name} stopped, outcome unknown${end}`
  if (job.kind === 'tests') {
    return `${job.name} passed${job.total === null ? '' : `, ${tests(job.total)}`}${end}`
  }

  return `${job.name} finished${end}`
}

function machineOf(machine: Machine, watch: Watch, secondsOn: number | null): Header['machine'] {
  const { reading, usage, others } = watch
  const isBusy = machine.isBusy || reading?.jobs.some(isRunning) === true
  const name = reading?.gpu?.name ?? machine.hardware.replace(/^CPU/, 'CPU only')
  const left = usage && `${units(usage.balance)} left`

  return {
    name: reading?.gpu?.name.replace(/^(?:Tesla|NVIDIA) /, '') ?? machine.hardware.split(',')[0]!,
    line: [name, isBusy ? 'busy' : 'idle', secondsOn !== null && `on for ${duration(secondsOn)}`]
      .filter(Boolean)
      .join(', '),
    cost: usage
      ? usage.rate === 0
        ? `No cost right now, ${left}`
        : `${usage.rate} units an hour, ${left}`
      : undefined,
    others:
      others > 0
        ? `${others} more ${others === 1 ? 'machine is' : 'machines are'} on too`
        : undefined,
    isBusy,
  }
}

export function headerOf(watch: Watch, now: number): Header {
  const { cli, machine, reading, usage } = watch
  if (cli === 'missing') {
    return {
      headline: { text: 'The colab command is missing', tone: 'warn' },
      detail: 'Install it with: uv tool install google-colab-cli. This pane then finds it by itself.',
      canStart: false,
    }
  }
  if (cli === 'signed-out') {
    return {
      headline: { text: 'Colab is signed out', tone: 'warn' },
      detail:
        'Run colab status in a terminal and follow its steps. A machine may still be on and costing units.',
      canStart: false,
    }
  }
  if (machine) {
    const sinceNews = watch.movedAt === null ? 0 : Math.max(0, now - watch.movedAt) / 1000

    return { machine: machineOf(machine, watch, reading && reading.up_s + sinceNews), canStart: false }
  }
  const left = usage ? `${units(usage.balance)} units left` : undefined
  if (isStatusOld(watch)) {
    const when = watch.statusAt === null ? '' : ` for ${duration((now - watch.statusAt) / 1000)}`

    return {
      headline: { text: 'Cannot reach Colab', tone: 'warn' },
      detail: `No answer${when}. This pane keeps trying.`,
      canStart: cli === 'ok',
      left,
    }
  }
  if (cli === 'unasked') {
    return { headline: { text: 'Looking for a Colab machine', tone: 'plain' }, canStart: false }
  }

  return { headline: { text: 'No Colab machine is on', tone: 'plain' }, canStart: true, left }
}

/** The start panel's line on the price: only what the pane has seen, never a guess. */
export const priceLine = (name: string, rate: number | undefined) =>
  rate === undefined ? undefined : `${sentence(withArticle(name))} cost ${rate} units an hour last time`

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** `T4, more memory` as `a T4 with more memory`. */
export const withArticle = (name: string) =>
  `${/^[AHL]/.test(name) ? 'an' : 'a'} ${name.replace(/^CPU/, 'CPU machine').replace(', ', ' with ')}`

/** Why Colab started no machine, and what to do. Its own text can hold links and is never shown. */
export function startFailure(output: string): string {
  if (/precondition failed|too many/i.test(output)) {
    return 'Colab said no. You may have too many machines on, or none of this type is free. Pick another type, or try later.'
  }
  if (/entitlement|quota/i.test(output)) return 'Your plan does not offer this type. Pick another.'
  if (/HTTP 50\d/.test(output)) return 'None of this type is free now. Pick another type, or try later.'
  if (/timed out/i.test(output)) {
    return 'Colab took too long. If the machine still comes on, it shows here.'
  }

  return 'Colab did not start it. Try again.'
}

function idleCost(usage: Usage | null, seconds: number): string {
  if (!usage) return 'The machine is still on and may be costing units.'
  if (usage.rate === 0) return 'The machine is still on, but it costs nothing right now.'
  const spent = (usage.rate * seconds) / 3600

  return `It is spending ${usage.rate} units an hour for nothing${spent >= 0.1 ? `, about ${spent.toFixed(1)} so far` : ''}.`
}

function failuresOf(job: Job, most: number, title?: string): Failures {
  const names = job.failures.slice(0, most)

  return { title, names, more: Math.max(job.failed ?? 0, job.failures.length) - names.length }
}

function timeLine(job: Job, seconds: number, isOld: boolean): string {
  const { done, total } = job
  const soFar = `${duration(seconds)} so far`
  if (isOld || !done || !total || done >= total || seconds < 60 || done / total < 0.05) return soFar

  return `${soFar}, about ${duration((seconds * (total - done)) / done)} left`
}

function levelsOf({ gpu, cpu, ram, hist }: Reading): View['levels'] {
  const level = (
    label: string,
    part: number,
    whole: number,
    canFill: boolean,
    history: number[],
  ) => {
    const percent = whole > 0 ? Math.min(100, Math.max(0, Math.round((100 * part) / whole))) : 0

    // Full memory ends a job; a full processor is a machine well used.
    return { label, percent, isHigh: canFill && percent >= 90, history }
  }

  return [
    ...(gpu
      ? [
          level('GPU', gpu.util, 100, false, hist.gpu),
          level('GPU memory', gpu.mem_used_mb, gpu.mem_total_mb, true, hist.gpu_mem),
        ]
      : []),
    level('CPU', cpu.util, 100, false, hist.cpu),
    level('Memory', ram.used_mb, ram.total_mb, true, hist.ram),
  ]
}

/** The headline for a machine that is on and has sent numbers. */
function headlineOn(
  watch: Watch,
  machine: Machine,
  lead: Job | undefined,
  leadWhen: string,
  idleSeconds: number,
  newsAge: string,
): Pick<View, 'headline' | 'detail'> {
  const isIdle = idleSeconds >= IDLE_SECONDS

  if (lead && hasFailure(lead)) {
    return {
      headline: {
        text: lead.failed ? `${tests(lead.failed)} failed` : `${lead.name} failed`,
        tone: 'bad',
      },
      detail: isRunning(lead) ? `${lead.name} is still running.` : `${lead.name} ended ${leadWhen}.`,
    }
  }
  if (lead && isRunning(lead)) {
    if (isReadingOld(watch)) {
      return {
        headline: { text: `No news for ${newsAge}`, tone: 'warn' },
        detail: 'The machine is not answering. These are its last numbers.',
      }
    }
    const percent =
      lead.total && lead.done !== null ? `, ${Math.floor((100 * lead.done) / lead.total)}% done` : ''
    if (lead.kind === 'build') return { headline: { text: `Building${percent}`, tone: 'plain' } }
    if (lead.kind === 'other') return { headline: { text: `Running${percent}`, tone: 'plain' } }

    return lead.passed
      ? { headline: { text: 'Testing, all passing', tone: 'good' } }
      : { headline: { text: 'Testing', tone: 'plain' } }
  }
  if (isIdle) {
    return {
      headline: {
        text: `Idle for ${duration(idleSeconds)}`,
        tone: watch.usage?.rate === 0 ? 'plain' : 'warn',
      },
      detail: idleCost(watch.usage, idleSeconds),
    }
  }
  if (!lead) {
    return machine.isBusy
      ? {
          headline: { text: 'The machine is busy', tone: 'plain' },
          detail: 'What it runs keeps no log, so there is no progress to show.',
        }
      : { headline: { text: 'Nothing is running', tone: 'plain' } }
  }
  if (lead.state === 'ended') {
    return {
      headline: { text: `${lead.name} stopped`, tone: 'warn' },
      detail: `Its log does not say whether it worked. It ended ${leadWhen}.`,
    }
  }
  const took = lead.updated - lead.started
  const inTime = took >= 60 ? ` in ${duration(took)}` : ''

  return {
    headline: { text: `${lead.name} ${lead.kind === 'tests' ? 'passed' : 'finished'}`, tone: 'good' },
    detail:
      lead.kind === 'tests' && lead.total !== null
        ? `${tests(lead.total)}${inTime}, ${leadWhen}.`
        : `Ended ${leadWhen}${took >= 60 ? `, after ${duration(took)}` : ''}.`,
  }
}

export function viewOf(watch: Watch, now: number): View {
  const { cli, machine, reading, usage } = watch
  const base: View = {
    isWasteful: false,
    notices: [],
    alsoRunning: [],
    otherFailures: [],
    levels: [],
    otherJobs: [],
  }
  const lead = leadJob(reading)
  // The machine's clock now: its last reading, plus the time since here.
  const sinceNews = watch.movedAt === null ? 0 : Math.max(0, now - watch.movedAt) / 1000
  const when = (job: Job) => (reading ? ago(reading.t + sinceNews - job.updated) : '')
  const isBlind = cli === 'missing' || cli === 'signed-out'
  const isOn = machine !== null && !isBlind
  const isOld = isReadingOld(watch) || isStatusOld(watch)
  const idleSeconds =
    isOn && !isOld && !machine.isBusy && watch.activeAt !== null && !(lead && isRunning(lead))
      ? (now - watch.activeAt) / 1000
      : 0
  const isIdle = idleSeconds >= IDLE_SECONDS

  if (!isOn) {
    if (!isBlind && reading && watch.goneAt !== null) {
      base.notices.push({
        text: `The last one went away ${ago((now - watch.goneAt) / 1000)}. Its last results:`,
        tone: 'plain',
      })
    } else if (cli === 'ok' && !reading) base.empty = 'This pane fills in when one starts.'
  } else if (!reading) {
    base.headline = { text: 'Connecting to the machine', tone: 'plain' }
    base.detail = isReadingOld(watch)
      ? 'Still no numbers from it. A busy machine can delay them by minutes.'
      : 'Waiting for its first numbers.'
  } else {
    Object.assign(
      base,
      headlineOn(watch, machine, lead, lead ? when(lead) : '', idleSeconds, duration(sinceNews)),
    )
  }

  if (isOn) {
    const spoken = base.headline?.text ?? ''
    base.isWasteful = isIdle && usage?.rate !== 0
    if (isIdle && !spoken.startsWith('Idle')) {
      base.notices.push({
        text: `Idle for ${duration(idleSeconds)}. ${idleCost(usage, idleSeconds)}`,
        tone: usage?.rate === 0 ? 'plain' : 'warn',
      })
    }
    if (isStatusOld(watch)) {
      base.notices.push({
        text: `Cannot reach Colab. What you see is ${duration((now - (watch.statusAt ?? now)) / 1000)} old.`,
        tone: 'warn',
      })
    } else if (reading && isReadingOld(watch) && !spoken.startsWith('No news')) {
      base.notices.push({
        text: `The machine is not answering. These numbers are ${duration(sinceNews)} old.`,
        tone: 'warn',
      })
    }
  }

  if (!reading || !lead) return isOn && reading ? { ...base, levels: levelsOf(reading) } : base

  const others = reading.jobs.filter(job => job !== lead)
  // With no machine, or none in sight, a job that ran did not go on running.
  const line = (job: Job) =>
    isRunning(job) && !isOn
      ? `${job.name} was still running${of(job) ? ` at ${of(job)}` : ''}${failedToo(job)}`
      : outcome(job, when(job))
  const leadIsHeadline = isOn && (hasFailure(lead) || isRunning(lead) || !isIdle)

  if (hasFailure(lead)) {
    base.leadFailures = failuresOf(lead, 8, leadIsHeadline ? undefined : line(lead))
  }
  base.job = {
    ...(isOn && isRunning(lead)
      ? {
          progress: {
            label: `${{ build: 'Building', tests: 'Testing', other: 'Running' }[lead.kind]} ${lead.name}`,
            value: lead.total ? (lead.done ?? 0) : undefined,
            max: lead.total || undefined,
            valueText: of(lead) ?? (lead.done === null ? undefined : `${lead.done} so far`),
            isFailing: hasFailure(lead),
          },
          now: lead.now ?? undefined,
          time: timeLine(lead, reading.t - lead.started, isOld),
          stop: lead.name,
        }
      : {}),
    tests: lead.kind === 'tests' ? lead : undefined,
    outcome: leadIsHeadline || hasFailure(lead) ? undefined : line(lead),
    counts:
      lead.passed === null && lead.failed === null
        ? undefined
        : { passed: lead.passed ?? 0, failed: lead.failed ?? 0, skipped: lead.skipped ?? 0 },
  }

  return {
    ...base,
    otherFailures: others.filter(hasFailure).map(job => failuresOf(job, 3, line(job))),
    levels: isOn ? levelsOf(reading) : [],
    log:
      lead.tail.length > 0
        ? {
            title: `Log of ${lead.name}`,
            lines: lead.tail,
            // With no failed test to name, the log is the only reason given.
            shortCount: lead.state === 'failed' && !lead.failed ? 8 : 3,
          }
        : undefined,
    alsoRunning: isOn ? others.filter(isRunning).map(job => job.name) : [],
    otherJobs: others.filter(job => !hasFailure(job)).map(line),
  }
}

/** What runs now in one short line, for the bar at the bottom of the page. */
export function nowLine(watch: Watch, now: number): Line {
  const { machine, headline } = headerOf(watch, now)
  if (!machine) return headline ?? { text: 'No Colab machine is on', tone: 'plain' }
  const view = viewOf(watch, now)
  const rate = watch.usage?.rate ? `${watch.usage.rate} units an hour` : undefined
  const said = view.headline
  if (said && (said.tone === 'bad' || said.tone === 'warn')) {
    return view.isWasteful && said.text.startsWith('Idle')
      ? { ...said, text: `${said.text}, ${rate}` }
      : said
  }
  const progress = view.job?.progress
  if (progress) {
    const { label, value, max } = progress
    const percent = max && value !== undefined ? `, ${Math.floor((100 * value) / max)}%` : ''

    return { text: `${label}${percent}`, tone: 'plain' }
  }

  return {
    text: [machine.name, machine.isBusy ? 'busy' : 'idle', rate].filter(Boolean).join(', '),
    tone: 'plain',
  }
}

/** The status line while a job runs, else undefined, which clears it. */
export function statusLine(watch: Watch): string | undefined {
  const lead = leadJob(watch.reading)
  if (!watch.machine || !lead || !isRunning(lead)) return undefined
  const progress = lead.total === null ? '' : ` ${lead.done ?? 0}/${lead.total}`
  const isOld = isReadingOld(watch) || isStatusOld(watch)

  return `Colab: ${lead.name}${progress}${failedToo(lead)}${isOld ? ', no news' : ''}`
}

/** What to say when these jobs just ended. */
export const toastOf = (jobs: Job[]) => jobs.map(job => `${outcome(job)}.`).join(' ')

/** What to say when a machine left with a job still running, else undefined. */
export function lostToast(before: Watch, after: Watch): string | undefined {
  const lead = leadJob(before.reading)

  return before.machine && !after.machine && lead && isRunning(lead)
    ? `The Colab machine went away while ${lead.name} was running.`
    : undefined
}

/** What to say when a job that still runs has its first failure, else undefined. */
export function firstFailure(before: Watch, after: Watch): string | undefined {
  const lead = leadJob(after.reading)
  if (!lead || !isRunning(lead) || !lead.failed) return undefined
  const was = before.reading?.jobs.find(one => one.name === lead.name && one.started === lead.started)
  if (!was || was.failed) return undefined
  const [first] = lead.failures

  return first ? `${first} failed. ${lead.name} is still running.` : `A test in ${lead.name} failed.`
}

/** What to say when a machine turns on, else undefined. */
export const startedToast = (before: Watch, after: Watch) =>
  after.machine && after.machine.name !== before.machine?.name && before.statusAt !== null
    ? `The Colab ${after.machine.hardware} is on.`
    : undefined
