// What the buttons above every tab do: start, stop, change and restart the machine, stop a job.
import type { EngineInterface } from 'claude-code'

import { act, colab, isDone } from './core'
import { ask } from './link'
import { newArgs, typeName } from './model'
import { refresh, setMachine } from './poll'
import { changeControls, getControls, getWatch } from './state'
import { startFailure, withArticle } from './words'
import type { Controls } from '../types'

export type End = { isOk: boolean; note: string | null }

/** What goes now, by the key of the button that started it. A reload ends both. */
const going = new Set<string>()

export const isGoing = (...keys: string[]) => keys.some(key => going.has(key))

/** Runs a pressed button's work once: a second press while it goes does nothing. */
export async function run(
  $: EngineInterface,
  key: string,
  label: string,
  work: () => Promise<End>,
  /** Buttons that must not go at the same time as this one. */
  rivals: readonly string[] = [],
) {
  if (isGoing(key, ...rivals)) return
  going.add(key)
  // Inside `act`, so that its last redraw finds the button free again.
  await act($, label, () => work().finally(() => going.delete(key))).finally(() => going.delete(key))
}

const POWER = ['start', 'stop', 'change', 'restart']

export const isTurning = () => isGoing(...POWER)

export function setConfirming($: EngineInterface, confirming: Controls['confirming']) {
  return changeControls($, one => ({ ...one, confirming }))
}

async function turnOff($: EngineInterface): Promise<End> {
  const { machine } = await getWatch($)
  if (!machine) return { isOk: true, note: 'The machine is already off' }
  const ran = await colab($, ['stop', '-s', machine.name], 120_000)
  const isGone = typeof ran === 'object' && /not found/.test(ran.output)
  if (!isDone(ran) && !isGone) {
    await refresh($, 'machine')

    return {
      isOk: false,
      note: 'Colab did not confirm it. The machine may still be on and costing units. Press Stop machine again.',
    }
  }
  await setMachine($, null)

  return { isOk: true, note: 'The machine is off' }
}

async function turnOn($: EngineInterface, pick: string, isHighMemory: boolean): Promise<End> {
  const name = `pane-${crypto.randomUUID().slice(0, 6)}`
  const ran = await colab($, newArgs(name, pick, isHighMemory), 300_000)
  const output = typeof ran === 'object' ? ran.output : 'timed out'
  if (!isDone(ran)) {
    await refresh($, 'machine')

    return { isOk: false, note: startFailure(output) }
  }
  const hardware = typeName(pick, isHighMemory)
  await setMachine($, {
    name,
    hardware,
    isBusy: false,
    // Counts against idle until its first numbers come.
    lastRunAt: await $.clock.now(),
  })

  return { isOk: true, note: `${hardware} is on` }
}

export async function startMachine($: EngineInterface) {
  const { pick, isHighMemory } = await getControls($)
  await run(
    $,
    'start',
    `Starting ${withArticle(typeName(pick, isHighMemory))}`,
    () => turnOn($, pick, isHighMemory),
    POWER,
  )
}

export async function stopMachine($: EngineInterface) {
  await setConfirming($, null)
  await run($, 'stop', 'Stopping the machine', () => turnOff($), POWER)
}

export async function changeMachine($: EngineInterface) {
  const { pick, isHighMemory } = await getControls($)
  await setConfirming($, null)
  await run(
    $,
    'change',
    `Changing to ${withArticle(typeName(pick, isHighMemory))}`,
    async () => {
      const off = await turnOff($)
      if (!off.isOk) return off
      const on = await turnOn($, pick, isHighMemory)

      return on.isOk ? on : { ...on, note: `The old machine is off. ${on.note}` }
    },
    POWER,
  )
}

export async function restartPython($: EngineInterface) {
  await setConfirming($, null)
  await run(
    $,
    'restart',
    'Restarting Python',
    async () => {
      const { machine } = await getWatch($)
      const ran = machine && (await colab($, ['restart-kernel', '-s', machine.name], 120_000))
      await refresh($, 'machine')

      return ran && isDone(ran)
        ? { isOk: true, note: 'Python restarted, your files are still there' }
        : { isOk: false, note: 'It did not restart. Try again.' }
    },
    POWER,
  )
}

export function stopJob($: EngineInterface, name: string) {
  return run($, `job-${name}`, `Stopping ${name}`, async () => {
    const { machine } = await getWatch($)
    const reply = machine && (await ask($, machine.name, { do: 'stop', target: name }))
    await refresh($, 'reading')
    if (!reply) return { isOk: false, note: 'The machine did not answer. Try again.' }

    return reply.isOk
      ? { isOk: true, note: `Stopped ${name}` }
      : { isOk: false, note: 'It could not be stopped. It may have ended by itself.' }
  })
}
