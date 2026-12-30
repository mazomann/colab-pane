// The frame's kept values, read and written through functions: the loader refuses an atom made in
// another file, but follows `$` into a named function.
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { actions as sharedActions, controls as sharedControls } from './core'
import { plan as sharedPlan, watch as sharedWatch } from './model'
import type { Action, Controls, Plan, Watch } from '../types'

const watch = atom({ plugin: 'colab-pane', key: 'watch' } as const, sharedWatch.initial, {
  shape: sharedWatch.shape ?? '',
})
const plan = atom({ plugin: 'colab-pane', key: 'plan' } as const, sharedPlan.initial, {
  shape: sharedPlan.shape ?? '',
})
const controls = atom({ plugin: 'colab-pane', key: 'controls' } as const, sharedControls.initial, {
  shape: sharedControls.shape ?? '',
})
const actions = atom({ plugin: 'colab-pane', key: 'actions' } as const, sharedActions.initial, {
  shape: sharedActions.shape ?? '',
})

export async function getWatch($: EngineInterface): Promise<Watch> {
  return read($, watch)
}
export async function changeWatch($: EngineInterface, change: (was: Watch) => Watch) {
  await update($, watch, change)
}
export async function getPlan($: EngineInterface): Promise<Plan> {
  return read($, plan)
}
export async function changePlan($: EngineInterface, change: Partial<Plan>) {
  await update($, plan, (was): Plan => ({ ...was, ...change }))
}
export async function getControls($: EngineInterface): Promise<Controls> {
  return read($, controls)
}
export async function changeControls($: EngineInterface, change: (was: Controls) => Controls) {
  await update($, controls, change)
}
/** Opens a tab. A question about the machine stays up, one about a tab's own work does not. */
export async function openTab($: EngineInterface, tab: Controls['tab']) {
  await changeControls($, was => ({
    ...was,
    tab,
    confirming: was.confirming === 'stop' ? was.confirming : null,
  }))
}
export async function getActions($: EngineInterface): Promise<Action[]> {
  return read($, actions)
}
export async function keepActions($: EngineInterface, isKept: (one: Action) => boolean) {
  if ((await read($, actions)).every(isKept)) return
  await update($, actions, list => list.filter(isKept))
}
