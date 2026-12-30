// Colab in the chat itself: a strip above the message box, a cell for each command that runs there,
// and rows in the right-click menu.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, RenderElement, RenderInput } from 'claude-code'

import { levelChart, testGrid, gridOf } from './charts'
import { cellOf, ended, isInBackground, outputOf, started, takesPython } from './chat-model'
import { claudeEnded, letClaude } from './kernel'
import { face, PALETTE } from './look'
import type { Icon, Kind, State } from './look'
import { isRunning, leadJob } from './model'
import { addCode, run as runCells } from './notebook-actions'
import { PANE, prepare } from './poll'
import { isTurning, setConfirming, stopMachine } from './power'
import { changeControls, getActions, getControls, getWatch } from './state'
import { duration, headerOf, viewOf } from './words'
import type { View } from './words'
import type { ChatRun, Tab } from '../types'

const runs = atom({ plugin: 'colab-pane', key: 'runs' } as const, [] as ChatRun[], { shape: 'runs-1' })
const opened = atom({ plugin: 'colab-pane', key: 'openedRun' } as const, null as string | null, {
  shape: 'openedRun-1',
})

const CELL_RUNS =
  'Not run: the Colab pane is using Python on this machine, most likely for a cell the person started, and a second command would cut it off. Wait for it to end and try again, or ask them.'

type Site = RenderInput<'AbovePrompt'> | RenderInput<'ToolUse'>

const color = (paint: keyof typeof PALETTE) => PALETTE[paint][0]
const TONE = { plain: 'text', good: 'success', warn: 'warning', bad: 'error' } as const

export async function openTab($: EngineInterface, tab: Tab) {
  await changeControls($, was => ({ ...was, tab }))
  await $.ui.open(PANE)
}

function button(
  $: EngineInterface,
  e: Site,
  one: { key: string; kind: Kind; label: string; icon?: Icon; state?: State; size?: number; onPress: () => unknown },
): RenderElement {
  const { key, kind, label, icon, state, size } = one
  const onPress = async () => void (await one.onPress())
  if (e.surface !== 'desktop') {
    const { Button } = $.ui.resolve(e)

    return <Button key={key} label={label} onPress={onPress} />
  }
  const { Button, Svg } = $.ui.resolve(e)
  const isWordless = kind === 'round' || kind === 'run'
  const drawn = face(kind, { icon, state, size, text: isWordless ? undefined : label })

  return (
    <Button key={key} label={label} plain onPress={onPress}>
      <Svg source={drawn.source} width={drawn.width} height={drawn.height} alt={label} />
    </Button>
  )
}

/** The bar of a job, a tenth of a line high. */
function bar($: EngineInterface, e: Site, progress: NonNullable<NonNullable<View['job']>['progress']>) {
  const { Box } = $.ui.resolve(e)
  if (progress.value === undefined || !progress.max) return null
  const percent = Math.round((100 * progress.value) / progress.max)

  return (
    <Box height={e.surface === 'terminal' ? 1 : 0.25} backgroundColor="promptBorder">
      <Box
        width={`${percent}%`}
        height={e.surface === 'terminal' ? 1 : 0.25}
        backgroundColor={progress.isFailing ? 'error' : 'suggestion'}
      />
    </Box>
  )
}

async function drawStrip($: EngineInterface, e: RenderInput<'AbovePrompt'>): Promise<RenderElement | null> {
  if (e.props.hasSurvey) return null
  const watch = await getWatch($)
  const now = await $.clock.now()
  const going = (await getActions($)).find(one => one.state === 'running')
  const { machine } = headerOf(watch, now)
  if (!machine && !going) return null

  const { Box, Text } = $.ui.resolve(e)
  const view = viewOf(watch, now)
  const { confirming } = await getControls($)
  if (machine && confirming === 'stop' && !isTurning()) {
    return (
      <Box justifyContent="space-between" alignItems="center" flexWrap="wrap" gap="sm">
        <Text>
          <Text weight="semibold">Stop the machine?</Text> Files on it are lost.
        </Text>
        <Box gap="sm">
          {button($, e, { key: 'keep', kind: 'text', label: 'Keep it', onPress: () => setConfirming($, null) })}
          {button($, e, { key: 'stop-yes', kind: 'pill', label: 'Stop it', onPress: () => stopMachine($) })}
        </Box>
      </Box>
    )
  }

  const headline = view.headline ?? { text: machine ? machine.line : '', tone: 'plain' as const }
  const progress = view.job?.progress
  const failed = view.job?.counts?.failed ?? 0

  return (
    <Box flexDirection="column" gap="xs">
      <Box justifyContent="space-between" alignItems="center" flexWrap="wrap" columnGap="sm">
        <Box alignItems="center" gap="sm" flexShrink={1} minWidth={0}>
          <Text color={machine?.isBusy ? color('orange') : 'success'}>{machine?.isBusy ? '●' : '✓'}</Text>
          <Box flexShrink={0}>
            <Text weight="semibold">{machine ? `Colab ${machine.name}` : 'Colab'}</Text>
          </Box>
          <Text color={going ? undefined : TONE[headline.tone]} wrap="truncate-end" maxLines={1}>
            {going ? `${going.label}...` : headline.text}
          </Text>
          {!going && progress?.valueText && (
            <Box flexShrink={0}>
              <Text dimColor tabular>
                {progress.valueText}
              </Text>
            </Box>
          )}
          {!going && failed > 0 && !headline.text.includes('failed') && (
            <Text color="error" weight="semibold">
              {failed} failed
            </Text>
          )}
        </Box>
        <Box gap="xs" flexShrink={0}>
          {view.job?.stop &&
            button($, e, { key: 'monitor', kind: 'text', label: 'Monitor', onPress: () => openTab($, 'now') })}
          {button($, e, { key: 'open', kind: 'text', label: 'Notebook', onPress: () => openTab($, 'notebook') })}
          {machine &&
            !isTurning() &&
            button($, e, { key: 'stop', kind: 'text', label: 'Stop', onPress: () => setConfirming($, 'stop') })}
        </Box>
      </Box>
      {!going && progress && bar($, e, progress)}
    </Box>
  )
}

/** The job on the machine, drawn in the newest cell while it runs. */
async function drawLive($: EngineInterface, e: RenderInput<'ToolUse'>): Promise<RenderElement | null> {
  const watch = await getWatch($)
  const lead = leadJob(watch.reading)
  if (!watch.machine || !lead || !isRunning(lead)) return null
  const { Box, Text, Svg } = $.ui.resolve(e as RenderInput<'ToolUse'> & { surface: 'desktop' })
  const { job, levels } = viewOf(watch, await $.clock.now())
  const grid = job?.tests ? gridOf(job.tests) : null
  const gpu = levels.find(one => one.label === 'GPU' && one.history.length > 0)
  const squares = grid && testGrid(grid, 560)
  const chart = gpu && levelChart(gpu.history, gpu.isHigh, 560)

  return (
    <Box flexDirection="column" gap="xs">
      {job?.progress && (
        <Box justifyContent="space-between">
          <Text>{job.progress.label}</Text>
          <Text dimColor tabular>
            {job.progress.valueText ?? ''}
          </Text>
        </Box>
      )}
      {job?.progress && bar($, e, job.progress)}
      {job?.time && <Text dimColor>{job.time}</Text>}
      {squares && <Svg source={squares.source} alt="Tests in the order they ran" />}
      {chart && (
        <Text dimColor size="caption">
          GPU {gpu.percent}%
        </Text>
      )}
      {chart && <Svg source={chart.source} alt={`GPU over the last 10 minutes, now ${gpu.percent}%`} />}
    </Box>
  )
}

async function drawCell(
  $: EngineInterface,
  e: RenderInput<'ToolUse'>,
  row: () => Promise<RenderElement>,
): Promise<RenderElement | null> {
  if (e.surface !== 'desktop') return null
  const cell = cellOf(e.props.tool, e.props.input)
  const all = await read($, runs)
  const one = all.find(({ id }) => id === e.props.tool_use_id)
  if (!cell || !one) return null

  const { Box, Text } = $.ui.resolve(e)
  const { isRunning: isGoing, isErrored, isInterrupted, output } = e.props
  const isBackground = isInBackground(output)
  const isBad = isErrored || isInterrupted
  const live = (isGoing || isBackground) && all.at(-1) === one ? await drawLive($, e) : null
  const { lines, hidden } = isBackground ? { lines: [], hidden: 0 } : outputOf(output)
  const isOpen = (await read($, opened)) === one.id
  const seconds = one.endedAt === null ? null : (one.endedAt - one.startedAt) / 1000
  const hasOutput = live !== null || lines.length > 0 || isInterrupted || isBackground

  return (
    <Box gap="sm">
      <Box width={4} flexShrink={0} flexDirection="column" alignItems="flex-end" paddingTop={0.6}>
        <Text mono size="caption" dimColor>
          [{isGoing ? '*' : one.count}]
        </Text>
        {!isGoing && !isBackground && <Text color={isBad ? 'error' : 'success'}>{isBad ? '✕' : '✓'}</Text>}
        {seconds !== null && !isBackground && (
          <Text size="caption" dimColor tabular>
            {seconds < 60 ? `${Math.max(1, Math.round(seconds))}s` : duration(seconds)}
          </Text>
        )}
      </Box>
      <Box
        flexGrow={1}
        flexShrink={1}
        minWidth={0}
        flexDirection="column"
        gap="sm"
        borderStyle="round"
        borderColor={isBad ? 'error' : isGoing ? 'suggestion' : 'promptBorder'}
      >
        <Box gap="sm">
          {button($, e, {
            key: 'monitor',
            kind: 'run',
            label: isGoing ? 'Running. Open the monitor' : 'Open the monitor',
            state: isGoing ? 'running' : 'idle',
            onPress: () => openTab($, 'now'),
          })}
          <Box flexGrow={1} flexShrink={1} minWidth={0} flexDirection="column">
            <Text mono size="footnote" color={color('codeComment')} wrap="truncate-end">
              # {cell.title}
            </Text>
            {cell.code.map(line => (
              <Text mono size="footnote" wrap="truncate-end">
                <Text color={color('codeMagic')}>{line.slice(0, 1)}</Text>
                {line.slice(1)}
              </Text>
            ))}
          </Box>
          {button($, e, {
            key: 'command',
            kind: 'round',
            size: 28,
            icon: 'more',
            label: isOpen ? 'Hide the full command' : 'Show the full command',
            onPress: () => update($, opened, was => (was === one.id ? null : one.id)),
          })}
        </Box>
        {hasOutput && <Box height={0.05} backgroundColor="promptBorder" />}
        {live}
        {isBackground && !live && <Text dimColor>Runs in the background.</Text>}
        {isInterrupted && <Text color="error">Stopped.</Text>}
        {hidden > 0 && (
          <Text dimColor size="footnote">
            {hidden} lines above. The full command shows them.
          </Text>
        )}
        {lines.length > 0 && (
          <Box flexDirection="column">
            {lines.map(line => (
              <Text mono size="footnote" color={isErrored ? 'error' : undefined}>
                {line === '' ? ' ' : line}
              </Text>
            ))}
          </Box>
        )}
        {isOpen && (await row())}
      </Box>
    </Box>
  )
}

async function runCode($: EngineInterface, text: string, shouldRun: boolean) {
  const id = await addCode($, text)
  await openTab($, 'notebook')
  if (shouldRun) await runCells($, [id])
}

export function chat(on: On) {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => (await drawStrip($, e)) ?? next(e))

  on('tool.call', async ($, e, next) => {
    if (cellOf(e.tool, e) === null) return next(e)
    const id = e.tool_use_id
    const usesPython = takesPython(e)
    if (usesPython) {
      await prepare($)
      if (!(await letClaude($, id))) return { deny: CELL_RUNS }
    }
    const startedAt = await $.clock.now()
    await update($, runs, was => started(was, id, startedAt)).catch(() => undefined)
    let isAway = false
    try {
      const answer = await next(e)
      isAway = isInBackground(answer.result)

      return answer
    } finally {
      if (usesPython) claudeEnded($, id, isAway)
      const endedAt = await $.clock.now()
      await update($, runs, was => ended(was, id, endedAt)).catch(() => undefined)
    }
  })

  on('ui.render', { component: 'ToolGroup' }, ($, e, next) =>
    e.surface === 'desktop' && e.props.calls.some(one => cellOf(one.tool, one.input) !== null)
      ? next({ ...e, props: { ...e.props, isExpanded: true } })
      : next(e),
  )

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => (await drawCell($, e, () => next(e))) ?? next(e))

  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const isCell = (await read($, runs)).some(one => one.id === e.props.tool_use_id)
    if (e.surface !== 'desktop' || !isCell || (await read($, opened)) === e.props.tool_use_id) return next(e)
    const { Box } = $.ui.resolve(e)

    return <Box />
  })

  on('ui.render', { component: 'ContextMenu' }, ($, e, next) => {
    const { code, selection } = e.props
    const text = selection?.text ?? (code?.isBlock ? code.text : undefined)
    if (!text?.trim()) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        <Button key="colab-run" onPress={() => runCode($, text, true)}>
          Run on Colab <Text dimColor>As a new cell in the notebook</Text>
        </Button>
        <Button key="colab-add" onPress={() => runCode($, text, false)}>
          Add to the Colab notebook
        </Button>
      </Box>
    )
  })
}
