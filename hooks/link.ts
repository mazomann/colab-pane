// Files and requests to the machine. Works while a cell runs.
import type { ChildPiece, EngineInterface } from 'claude-code'

import { colab, home, isDone, tempFile } from './core'
import type { RemoteFile } from '../types'

const BASE = '/content/.colab-watch'
/** After a bridge ended or did not start, `colab` alone is used this long. */
const REST_MS = 60_000
/** As long as one transfer by `colab` may take. */
const HANG_MS = 600_000

type Transfer = { do: 'get' | 'put'; machine: string; remote: string; local: string }
type Answer = 'ok' | 'missing' | 'failed'

/** remote/bridge.py, running: it moves a file in 0.3 s where a new `colab` takes 2.5 s. */
type Bridge = {
  child: Awaited<ReturnType<EngineInterface['process']['open']>>['token']
  waiting: Map<string, (answer: Answer) => void>
  isOpen: boolean
  /** It has moved a file, so its "missing" is about the file, not about a changed CLI. */
  isProven: boolean
}

// Kept in the module: a reload ends the child and starts this file afresh together.
let current: Promise<Bridge | null> | null = null
let restUntil = 0

async function bridge($: EngineInterface) {
  if ((await $.clock.now()) < restUntil) return null
  current ??= openBridge($)

  return current
}

async function openBridge($: EngineInterface): Promise<Bridge | null> {
  const python = `${await home($)}/AppData/Roaming/uv/tools/google-colab-cli/Scripts/python.exe`
  try {
    const { token } = await $.process.open({ argv: [python, `${$.plugin.root}/remote/bridge.py`] })
    const one: Bridge = { child: token, waiting: new Map(), isOpen: true, isProven: false }
    void listen($, one)

    return one
  } catch {
    await rest($)

    return null
  }
}

async function rest($: EngineInterface) {
  restUntil = (await $.clock.now()) + REST_MS
  current = null
}

/** Hands each answer to who waits for it, until the bridge ends or says something else. */
async function listen($: EngineInterface, one: Bridge) {
  let text = ''
  try {
    while (one.isOpen) {
      const piece: ChildPiece = await $.process.read({ token: one.child })
      if ('exit' in piece) break
      if (piece.stream !== 'stdout' || !('text' in piece)) continue
      const lines = (text + piece.text).split('\n')
      text = lines.pop() ?? ''
      for (const line of lines) {
        const { id, ok, why } = JSON.parse(line) as { id: string; ok: boolean; why?: Answer }
        one.isProven ||= ok
        one.waiting.get(id)?.(ok ? 'ok' : why === 'missing' && one.isProven ? why : 'failed')
      }
    }
  } catch {
    // Not a line of its own, or the child is gone: closed below like any other end.
  }
  await shut($, one)
}

async function shut($: EngineInterface, one: Bridge) {
  if (!one.isOpen) return
  one.isOpen = false
  await rest($)
  for (const tell of one.waiting.values()) tell('failed')
  await $.process.close({ token: one.child }).catch(() => undefined)
}

async function overBridge($: EngineInterface, transfer: Transfer): Promise<Answer> {
  const one = await bridge($)
  if (!one?.isOpen) return 'failed'
  const id = crypto.randomUUID()
  const wait = new AbortController()
  const answer = new Promise<Answer>(resolve => one.waiting.set(id, resolve))
  $.process
    .send({ token: one.child, text: `${JSON.stringify({ id, ...transfer })}\n` })
    .catch(() => shut($, one))
  $.clock.sleep(HANG_MS, { signal: wait.signal }).then(
    () => shut($, one),
    () => undefined,
  )
  const end = await answer
  one.waiting.delete(id)
  wait.abort()

  return end
}

export async function getFile(
  $: EngineInterface,
  machine: string,
  remote: string,
  local: string,
): Promise<boolean> {
  const answer = await overBridge($, { do: 'get', machine, remote, local })
  if (answer !== 'failed') return answer === 'ok'

  return isDone(await colab($, ['download', '-s', machine, remote, local], HANG_MS))
}

export async function putFile(
  $: EngineInterface,
  machine: string,
  local: string,
  remote: string,
): Promise<boolean> {
  if ((await overBridge($, { do: 'put', machine, remote, local })) === 'ok') return true

  return isDone(await colab($, ['upload', '-s', machine, local, remote], HANG_MS))
}

/** What the reporter on the machine does when asked. */
export type Request =
  | { do: 'list'; path: string }
  | { do: 'shell'; command: string; cwd: string }
  | { do: 'interrupt' }
  | { do: 'stop'; target: string }
  | { do: 'delete'; path: string }
  | { do: 'mkdir'; path: string }

/** `isLast` is false while a shell command still runs; `output` then grows with each part. */
export type Reply = {
  isLast: boolean
  isOk: boolean
  output?: string
  exitCode?: number | null
  cwd?: string
  entries?: RemoteFile[]
  error?: string
}

/** Asks the reporter for one thing. Null when it did not answer within `timeoutMs` of its last part. */
export async function ask(
  $: EngineInterface,
  machine: string,
  request: Request,
  options: { id?: string; onPart?: (reply: Reply) => Promise<void>; timeoutMs?: number } = {},
): Promise<Reply | null> {
  const id = options.id ?? crypto.randomUUID()
  const local = await tempFile($, `ask-${id}.json`)
  await $.fs.write(local, JSON.stringify({ id, ...request }))
  try {
    if (!(await putFile($, machine, local, `${BASE}/in/${id}.json`))) return null

    let quietSince = await $.clock.now()
    let last = ''
    for (;;) {
      if (await getFile($, machine, `${BASE}/out/${id}.json`, local)) {
        const text = await $.fs.read(local).catch(() => '')
        const reply = text === last ? null : parseReply(text)
        if (reply) {
          last = text
          quietSince = await $.clock.now()
          await options.onPart?.(reply)
          if (reply.isLast) return reply
        }
      }
      if ((await $.clock.now()) - quietSince > (options.timeoutMs ?? 30_000)) return null
      // The reporter looks for requests twice a second and writes a part once a second.
      await $.clock.sleep(last === '' ? 300 : 1_000)
    }
  } finally {
    await $.fs.remove(local).catch(() => undefined)
  }
}

function parseReply(text: string) {
  try {
    return JSON.parse(text) as Reply
  } catch {
    return null
  }
}
