// Reads what the `colab` command and status.json say. Nothing here keeps the
// endpoint id, and every text a machine wrote passes `scrub` before it is kept.
import { typeName } from './model'
import type { Job, Machine, Reading, Usage } from '../types'

export type StatusAnswer =
  | { kind: 'ok'; machines: Machine[] }
  | { kind: 'missing' | 'signed-out' | 'failed' }

const SIGNED_OUT = /To authorize colab-cli|authorization code|No valid default credentials/i
const MACHINE = /^\[([^\]]+)\] \S+ \| Hardware: ([^|]+?) \|(.*)\| Status: (BUSY|IDLE)(.*)$/
const LAST_RUN = /^\s+Last Execution: (.*) at (\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)/
// What this pane runs there for itself is not the person's work.
const OWN_START = /colab-pane[\\/]remote[\\/](?:start|variables)\.py/

export function parseStatus(exitCode: number, output: string): StatusAnswer {
  if (SIGNED_OUT.test(output)) return { kind: 'signed-out' }
  if (exitCode !== 0) return { kind: 'failed' }

  const machines: Machine[] = []
  for (const line of output.split(/\r?\n/)) {
    const on = MACHINE.exec(line)
    if (on) {
      machines.push({
        name: on[1]!,
        hardware: typeName(on[2]!, on[3]!.includes('Shape: High-RAM')),
        isBusy: on[4] === 'BUSY' && !OWN_START.test(on[5]!),
        lastRunAt: null,
      })
      continue
    }
    const run = LAST_RUN.exec(line)
    const machine = machines.at(-1)
    if (run && machine && !OWN_START.test(run[1]!)) {
      const [year, month, day, hour, minute, second] = run.slice(2).map(Number)
      machine.lastRunAt = new Date(year!, month! - 1, day!, hour!, minute!, second!).getTime()
    }
  }

  return machines.length > 0 || output.includes('No active sessions')
    ? { kind: 'ok', machines }
    : { kind: 'failed' }
}

export function parseUsage(output: string): Usage | null {
  const balance = /Current balance: ([\d.]+)/.exec(output)
  const rate = /Usage rate: ([\d.]+)/.exec(output)

  return balance && rate ? { balance: Number(balance[1]), rate: Number(rate[1]) } : null
}

/** Whether the usage rate is one machine's alone, so that it is that type's price. */
export const isOneMachine = (output: string) => /Active assignments: 1\s/.test(`${output}\n`)

/** Takes links, machine ids and credentials out of a text a machine wrote. */
export function scrub(text: string): string {
  return text
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '(link)')
    .replace(
      /[\w.-]*\b(?:m|cpu|gpu|tpu)-(?:[a-z0-9]+-)+(?=[a-z]*\d)[a-z0-9]{10,}[\w.-]*/gi,
      '(machine id)',
    )
    .replace(/\b(?:hf_|gh[a-z]_|github_pat_|sk-|ya29\.|AIza|xox[a-z]-|eyJ)[\w.-]{8,}/g, '(hidden)')
    .replace(
      /\b(authorization|bearer|[\w-]*token|api[_-]?key|password|secret)\b(["']?\s*[:=]\s*|\s+(?=\S{16,}))(?:bearer\s+)?\S+/gi,
      '$1 (hidden)',
    )
    .slice(0, 200)
}

type Loose = Record<string, unknown>

/** What the shared type leaves out: the number of cores, and that an older watcher wrote this. */
export type Detailed = Reading & { cpu: { cores: number }; isOutdated: boolean }

const isObject = (value: unknown): value is Loose => typeof value === 'object' && value !== null
const number = (value: unknown): number => (typeof value === 'number' ? value : 0)
const count = (value: unknown): number | null => (typeof value === 'number' ? value : null)
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter(one => typeof one === 'string').map(scrub) : []
const oneOf = <T extends string>(value: unknown, known: readonly T[], other: T): T =>
  known.find(one => one === value) ?? other

function parseJob(job: Loose): Job {
  return {
    name: scrub(String(job.name)),
    // A state this build does not know is one whose outcome it does not know.
    state: oneOf(job.state, ['running', 'done', 'failed'], 'ended'),
    kind: oneOf(job.kind, ['build', 'tests'], 'other'),
    started: number(job.started),
    updated: number(job.updated),
    done: count(job.done),
    total: count(job.total),
    passed: count(job.passed),
    failed: count(job.failed),
    skipped: count(job.skipped),
    failures: texts(job.failures),
    now: typeof job.now === 'string' ? scrub(job.now) : null,
    tail: texts(job.tail),
    outcomes: typeof job.outcomes === 'string' ? job.outcomes.replace(/[^pfs]/g, '').slice(-4000) : '',
  }
}

const percents = (value: unknown): number[] =>
  Array.isArray(value)
    ? value.slice(-120).map(one => Math.min(100, Math.max(0, Math.round(number(one)))))
    : []

/** status.json as text, or null when it is not a whole version 1 file. */
export function parseReading(text: string): Detailed | null {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    return null
  }
  if (!isObject(file) || file.v !== 1 || typeof file.t !== 'number') return null

  const gpu = isObject(file.gpu) ? file.gpu : null
  const cpu = isObject(file.cpu) ? file.cpu : {}
  const ram = isObject(file.ram) ? file.ram : {}
  const disk = isObject(file.disk) ? file.disk : {}
  const hist = isObject(file.hist) ? file.hist : {}

  return {
    t: file.t,
    isOutdated: !isObject(file.hist),
    up_s: number(file.up_s),
    gpu: gpu && {
      name: scrub(String(gpu.name)),
      util: number(gpu.util),
      mem_used_mb: number(gpu.mem_used_mb),
      mem_total_mb: number(gpu.mem_total_mb),
    },
    cpu: { util: number(cpu.util), cores: number(cpu.cores) },
    ram: { used_mb: number(ram.used_mb), total_mb: number(ram.total_mb) },
    disk: { used_gb: number(disk.used_gb), total_gb: number(disk.total_gb) },
    hist: {
      gpu: percents(hist.gpu),
      gpu_mem: percents(hist.gpu_mem),
      cpu: percents(hist.cpu),
      ram: percents(hist.ram),
    },
    jobs: Array.isArray(file.jobs) ? file.jobs.filter(isObject).map(parseJob) : [],
  }
}

const ANSI = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-_])/g

/** The last lines of what the person's own command printed: no colors, and a line that was drawn over once. */
export const cleanLines = (text: string, most: number): string[] =>
  text
    .replace(ANSI, '')
    .split(/\r?\n/)
    .map(line => (line.split('\r').at(-1) ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 400))
    .filter(line => line.trim() !== '')
    .slice(-most)

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

const plain = (value: unknown) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ')

/** `pip list --format=json`, or null when it is not that. */
export function parsePackages(output: string): { name: string; version: string }[] | null {
  const list = parseJson(output.slice(output.indexOf('[')).trim())

  return Array.isArray(list)
    ? list.filter(isObject).map(one => ({ name: plain(one.name), version: plain(one.version) }))
    : null
}

export type Variable = { name: string; type: string; size: string; value: string }

/** The one line remote/variables.py prints, among whatever else the command says. */
export function parseVariables(output: string): { rows: Variable[]; more: number } | null {
  const line = output.split(/\r?\n/).find(one => one.startsWith('COLAB_PANE '))
  const found = parseJson(line?.slice('COLAB_PANE '.length) ?? '')
  if (!isObject(found) || !Array.isArray(found.rows)) return null

  return {
    rows: found.rows.filter(isObject).map(one => ({
      name: plain(one.name),
      type: plain(one.type),
      size: plain(one.size),
      value: plain(one.value),
    })),
    more: number(found.more),
  }
}
