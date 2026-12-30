// The Terminal tab: Colab's dark terminal sheet, one command after another.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { goOn, machineId, shorten } from './files-model'
import { ask } from './link'
import { across, down, lookButton, PALETTE, tint } from './look'
import { watch as shared } from './model'
import { ground, sheet, titleRow } from './parts'
import {
  answered,
  cleared,
  FRESH_TERMINAL,
  lost,
  MACHINE_GONE,
  OLD_OUTPUT_MAX,
  RELOADED,
  started,
  stopped,
  tail,
  unanswered,
} from './terminal-model'
import type { TerminalRun } from '../types'

/** Long enough that a redraw with the kept text seldom meets a key being pressed. */
const SETTLE_MS = 2_000
/** A redraw comes at most ten times a second. */
const REDRAW_MS = 150
// The sheet is dark in both themes, so its colors are the palette's dark ones.
const INK = PALETTE.text[0]
const GOOD = PALETTE.good[0]
const BAD = PALETTE.badText[0]

// The loader reads a value's name off an atom made in the same file, so an imported one is refused.
const watch = atom({ plugin: 'colab-pane', key: 'watch' } as const, shared.initial, {
  shape: shared.shape ?? '',
})
const terminal = atom({ plugin: 'colab-pane', key: 'terminal' } as const, FRESH_TERMINAL, {
  shape: 'terminal-1',
})

/** Lives as long as the commands this copy follows: a reload of the mod ends both. */
const now = {
  /** What the box holds, and the text it was last drawn with. */
  typed: '',
  shown: '',
  stopping: new Set<string>(),
  unstopped: new Set<string>(),
  /** The folder each command started in, for its prompt. */
  folders: new Map<string, string>(),
}
let edits = 0
let machines = 0

function redraw($: EngineInterface) {
  $.ui.invalidate('ui.render')
}

async function type($: EngineInterface, text: string) {
  now.typed = text
  const mine = ++edits
  await $.clock.sleep(SETTLE_MS)
  if (mine !== edits) return
  now.shown = text
  redraw($)
}

/** Puts `text` in the box. A field takes only a text other than the one it was last drawn with. */
async function fill($: EngineInterface, text: string) {
  const mine = ++edits
  if (now.shown === text && now.typed !== text) {
    now.shown = now.typed
    redraw($)
    await $.clock.sleep(REDRAW_MS)
    if (mine !== edits) return
  }
  now.typed = text
  now.shown = text
  redraw($)
}

async function run($: EngineInterface, command: string, pane: string) {
  if (command.trim() === '') return
  const machine = (await read($, watch)).machine?.name
  if (!machine) return
  now.typed = command
  goOn(fill($, ''))
  const id = crypto.randomUUID()
  const era = machines
  const { folder } = await read($, terminal)
  now.folders.set(id, folder)
  await update($, terminal, one => started(one, id, command))
  const toEnd = () => $.ui.scroll({ in: pane, to: 'end' }).catch(() => {})
  goOn(toEnd())

  let hasBegun = false
  const isOn = () => era === machines
  const reply = await ask(
    $,
    machine,
    { do: 'shell', command, cwd: folder },
    {
      id,
      onPart: async part => {
        if (!isOn()) return
        hasBegun = true
        if (part.isLast && now.stopping.has(id)) await update($, terminal, one => stopped(one, id))
        await update($, terminal, one => answered(one, id, folder, part))
      },
      // A silent command still sends a sign of life every 10 s.
      timeoutMs: 60_000,
    },
  ).catch(() => null)
  now.stopping.delete(id)
  if (!isOn()) return
  if (reply) await toEnd()
  else await update($, terminal, one => unanswered(one, id, hasBegun))
}

async function stop($: EngineInterface, id: string) {
  const machine = (await read($, watch)).machine?.name
  if (!machine || now.stopping.has(id)) return
  now.stopping.add(id)
  now.unstopped.delete(id)
  redraw($)
  const reply = await ask($, machine, { do: 'stop', target: id }).catch(() => null)
  if (reply?.isOk) await update($, terminal, one => stopped(one, id))
  else now.unstopped.add(id)
  now.stopping.delete(id)
  redraw($)
}

/** Call at session start: marks what a reload cut off, and starts over on a new machine. */
export async function startTerminal($: EngineInterface) {
  await update($, terminal, one => lost(one, RELOADED))
  let known: string | null | undefined
  const look = async () => {
    const id = machineId(await read($, watch))
    const before = known
    known = id
    if (before === undefined || before === id) return
    machines++
    await update($, terminal, one => (id === null ? lost(one, MACHINE_GONE) : FRESH_TERMINAL))
  }
  $.clock.every(1_000, () => goOn(look()))
}

export async function drawTerminal(
  $: EngineInterface,
  e: RenderInput<'Pane'>,
): Promise<RenderElement> {
  const { Box, Input, Text } = $.ui.resolve(e)
  const { machine } = await read($, watch)
  const { folder, runs } = await read($, terminal)
  const isDesktop = e.surface === 'desktop'
  const clear =
    runs.some(one => one.state !== 'running') &&
    lookButton($, e, {
      key: 'clear',
      kind: 'text',
      label: 'Clear',
      onPress: () => update($, terminal, cleared),
    })
  if (!machine && runs.length === 0) {
    return (
      <Box flexDirection="column" gap="sm">
        {isDesktop && titleRow($, e, 'Terminal')}
        <Text color={tint(e, 'quiet')}>Start a machine to run commands on it.</Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap="sm">
      {isDesktop ? titleRow($, e, 'Terminal', clear) : clear}
      {sheet(
        $,
        e,
        { paint: 'shell', radius: 12, behind: 'sheet' },
        {
          layout: isDesktop
            ? { gap: 'sm', paddingX: across(14), paddingY: down(12) }
            : { gap: 'sm', borderStyle: 'round', borderColor: PALETTE.line[0], backgroundColor: PALETTE.shell[0] },
        },
        [
          ...runs.map((one, at) => drawRun($, e, one, at === runs.length - 1)),
          machine && (
          <Box alignItems="center" gap="sm">
            <Text mono color={GOOD}>
              {shorten(folder, 24)}#
            </Text>
            <Box flexGrow={1}>
              {ground($, e, (
                <Input
                  key="command"
                  placeholder="Type a command"
                  value={now.shown}
                  submitLabel="run"
                  autoFocus
                  onInput={text => goOn(type($, text))}
                  onSubmit={text => goOn(run($, text, e.requestId))}
                />
              ))}
            </Box>
          </Box>
          ),
        ],
      )}
    </Box>
  )
}

function drawRun($: EngineInterface, e: RenderInput<'Pane'>, one: TerminalRun, isNewest: boolean) {
  const { Box, Text } = $.ui.resolve(e)
  const isRunning = one.state === 'running'
  const isStopping = now.stopping.has(one.id)
  const output = (isNewest ? one.output : tail(one.output, OLD_OUTPUT_MAX)).replace(/\n$/, '')

  return (
    <Box flexDirection="column">
      <Box alignItems="center" justifyContent="space-between" gap="sm">
        <Box flexGrow={1} flexShrink={1}>
          <Text mono color={INK}>
            <Text color={GOOD}>{shorten(now.folders.get(one.id) ?? '', 24)}# </Text>
            {one.command}
          </Text>
        </Box>
        <Box flexShrink={0}>
          {isRunning
            ? lookButton($, e, {
                key: `stop:${one.id}`,
                kind: 'quiet',
                paint: 'shellText',
                icon: 'stop',
                label: isStopping ? 'Stopping...' : 'Stop',
                state: isStopping ? 'running' : 'idle',
                onPress: () => goOn(stop($, one.id)),
              })
            : lookButton($, e, {
                key: `again:${one.id}`,
                kind: 'quiet',
                paint: 'shellText',
                label: 'Again',
                onPress: () => goOn(fill($, one.command)),
              })}
        </Box>
      </Box>
      {output !== '' && (
        <Box mono flexDirection="column">
          <Text mono size="footnote" color={INK}>
            {output}
          </Text>
        </Box>
      )}
      {isRunning && output === '' && (
        <Text mono size="footnote" color={PALETTE.quiet[0]}>
          Running...
        </Text>
      )}
      {isRunning && now.unstopped.has(one.id) && (
        <Text color={BAD}>It did not stop. Press Stop to try again.</Text>
      )}
      {one.state === 'stopped' && <Text color={PALETTE.quiet[0]}>Stopped.</Text>}
      {one.state === 'failed' && one.exitCode !== null && (
        <Text color={BAD}>It failed with exit code {one.exitCode}.</Text>
      )}
    </Box>
  )
}
