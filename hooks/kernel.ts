// Who may run Python on the machine. The colab command keeps one connection per machine, so a second
// `exec` cuts the first one off: the pane and Claude's own commands take turns here.
import type { EngineInterface } from 'claude-code'

import { colab } from './core'
import { parseStatus } from './parse'

const ASK_AGAIN_MS = 3_000
/** A command left in the background needs a moment before `colab status` says busy. */
const SETTLE_MS = 10_000
/** Under a hook's 10 seconds. */
const PATIENCE_MS = 8_000

let isOurs = false
const claudes = new Set<string>()

async function isFree($: EngineInterface): Promise<boolean> {
  const ran = await colab($, ['status'])
  const answer = typeof ran === 'object' ? parseStatus(ran.exitCode, ran.output) : null

  return answer?.kind === 'ok' && answer.machines.every(one => !one.isBusy)
}

/**
 * Takes Python for the pane, waiting as long as `isWanted` says so. False when it was not free, or no
 * longer wanted. Every true is followed by `release`.
 */
export async function claim($: EngineInterface, isWanted: () => boolean = () => false): Promise<boolean> {
  for (;;) {
    if (!isOurs && claudes.size === 0) {
      isOurs = true
      if (await isFree($).catch(() => false)) return true
      isOurs = false
    }
    if (!isWanted()) return false
    await $.clock.sleep(ASK_AGAIN_MS)
    if (!isWanted()) return false
  }
}

export function release() {
  isOurs = false
}

/** Lets one of Claude's commands go first; false when the pane keeps Python for longer than that waits. */
export async function letClaude($: EngineInterface, id: string): Promise<boolean> {
  claudes.add(id)
  const until = (await $.clock.now()) + PATIENCE_MS
  while (isOurs && (await $.clock.now()) < until) await $.clock.sleep(250)
  if (!isOurs) return true
  claudes.delete(id)

  return false
}

export function claudeEnded($: EngineInterface, id: string, isInBackground: boolean) {
  if (isInBackground) $.clock.after(SETTLE_MS, () => void claudes.delete(id))
  else claudes.delete(id)
}
