// What the mod hooks: the session's start, the command, each press, and the pane's drawing.
import type { EngineInterface, Register, RenderElement, RenderInput } from 'claude-code'

import { chat, openTab } from './chat'
import { addCode, run as runCells } from './notebook-actions'
import { paint, switchLook } from './site-look'
import { drawFiles, startFiles } from './files'
import { drawPage, drawPlain } from './frame'
import { loadSite, tint } from './look'
import { drawMachine } from './machine'
import { closeOn } from './menus'
import { TICK_MS, TYPES } from './model'
import { drawNotebook, startNotebook } from './notebook'
import { drawNow, TONES } from './now'
import { PANE, sweep, tick } from './poll'
import { setConfirming, startMachine } from './power'
import { changeControls, getControls, getWatch, keepActions } from './state'
import { drawTerminal, startTerminal } from './terminal'
import { headerOf, viewOf } from './words'
import type { Tab } from '../types'

// Each tab by its own name: the loader follows `$` into a named function only, not through a table.
async function drawTab(
  $: EngineInterface,
  e: RenderInput<'Pane'>,
  tab: Tab,
): Promise<RenderElement> {
  if (tab === 'now') return drawNow($, e)
  if (tab === 'files') return drawFiles($, e)
  if (tab === 'terminal') return drawTerminal($, e)

  return tab === 'machine' ? drawMachine($, e) : drawNotebook($, e)
}

/** Minimized, the pane is a glance in the app's own look: the headline and how far along. */
async function drawGlance($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const { Box, Progress, Text } = $.ui.resolve(e)
  const known = await getWatch($)
  const now = await $.clock.now()
  const view = viewOf(known, now)
  const headline = view.headline ?? headerOf(known, now).headline
  const progress = view.job?.progress
  const color = { plain: undefined, good: 'success', warn: 'warning', bad: 'error' }

  return (
    <Box flexDirection="column" gap="sm">
      {headline && (
        <Text size="title" weight="semibold" color={color[headline.tone]}>
          {headline.text}
        </Text>
      )}
      {progress && (
        <Progress
          label={progress.label}
          value={progress.value}
          max={progress.max}
          valueText={progress.valueText}
          color={progress.isFailing ? 'error' : undefined}
        />
      )}
    </Box>
  )
}

async function drawPane($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  if (e.props.placement === 'widget') return drawGlance($, e)
  const { Text } = $.ui.resolve(e)
  await loadSite($)
  const { tab } = await getControls($)
  // One tab's fault must not take `Stop machine` away with it.
  const body = await drawTab($, e, tab).catch(() => (
    <Text color={tint(e, TONES.bad)}>
      This tab could not be drawn. Open another one, then come back.
    </Text>
  ))

  return e.surface === 'desktop' ? drawPage($, e, tab, body) : drawPlain($, e, tab, body)
}

const HOW = 'Type /colab to open it, or /colab with start T4, stop, run <code>, look on, or look off.'

async function command($: EngineInterface, args: string): Promise<string> {
  const [verb = '', ...rest] = args.trim().split(/\s+/)
  const more = args.trim().slice(verb.length).trim()
  if (verb === '') {
    await $.ui.open(PANE)

    return 'Colab pane opened.'
  }
  if (verb === 'look' && (more === 'on' || more === 'off')) return switchLook($, more === 'on')
  if (verb === 'stop') {
    if (!(await getWatch($)).machine) return 'No Colab machine is on.'
    await setConfirming($, 'stop')

    return 'Press Stop it above the message box to confirm.'
  }
  if (verb === 'start') {
    if ((await getWatch($)).machine) return 'A Colab machine is already on.'
    const type = TYPES.find(one => one.value.toLowerCase() === (rest[0] ?? 'T4').toLowerCase())
    if (!type) return `Pick one of these: ${TYPES.map(one => one.value).join(', ')}.`
    await changeControls($, was => ({ ...was, pick: type.value, isHighMemory: false }))
    void startMachine($)

    return `Starting ${type.value}.`
  }
  if (verb === 'run' && more !== '') {
    if (!(await getWatch($)).machine) return 'No Colab machine is on. Type /colab start T4 first.'
    await runCells($, [await addCode($, more)])
    await openTab($, 'notebook')

    return 'It runs as a new cell in the notebook.'
  }

  return HOW
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'colab',
      description: 'Show what the Colab machine is doing',
      immediate: true,
    })
    // What an earlier copy of this module had going ended with it.
    await keepActions($, one => one.state !== 'running')
    $.clock.every(TICK_MS, () => {
      void sweep($)
      void tick($)
    })
    void tick($)
    const unpainted = await paint($).catch(() => undefined)
    if (unpainted) $.ui.toast(unpainted)
    startFiles($)
    await startTerminal($)
    await startNotebook($)

    return next(e)
  })

  on('command.run', { command: 'colab' }, async ($, e) => ({ text: await command($, e.args) }))

  chat(on)

  on('ui.press', async ($, e, next) => {
    closeOn($, e.element)
    await keepActions($, one => one.state !== 'failed')

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: 'colab' }, ($, e) => drawPane($, e))
}
