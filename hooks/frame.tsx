// Colab's page around a tab: header, menus, toolbar, rail, sheet and bottom bar on the desktop, and
// a plain row of each on the other surfaces.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { connectState, connectWord } from './charts'
import {
  across,
  down,
  fitted,
  isNarrow,
  lift,
  lookButton,
  margin,
  mark,
  pageWidth,
  plate,
  REACH,
  tint,
  word,
  wordWidth,
} from './look'
import type { Icon } from './look'
import { openColab, openDesk } from './machine'
import { drawBar, drawOpen } from './menus'
import { typeName } from './model'
import { titleOf } from './notebook'
import { add, getNotebook, replace, runAll, show, stop, view } from './notebook-actions'
import { TONES } from './now'
import { question, sheet, yesNo } from './parts'
import type { Question } from './parts'
import {
  changeMachine,
  isGoing,
  isTurning,
  restartPython,
  setConfirming,
  startMachine,
  stopMachine,
} from './power'
import { getActions, getControls, getWatch, openTab } from './state'
import { headerOf, nowLine, withArticle } from './words'
import type { Action, Tab } from '../types'

type Pane = RenderInput<'Pane'>
type Desktop = Extract<Pane, { surface: 'desktop' }>

const TABS: { tab: Tab; label: string; icon: Icon }[] = [
  { tab: 'notebook', label: 'Notebook', icon: 'list' },
  { tab: 'now', label: 'Monitor', icon: 'chart' },
  { tab: 'files', label: 'Files', icon: 'folder' },
  { tab: 'terminal', label: 'Terminal', icon: 'terminal' },
  { tab: 'machine', label: 'Machine', icon: 'chip' },
]

const percent = (part: number, whole: number) => (whole > 0 ? (100 * part) / whole : 0)

function actionLine({ label, state, note }: Action): string | null {
  if (state === 'running') return `${label}...`
  if (state === 'failed') return `${label}: ${note ?? 'It did not work. Try again.'}`

  return note
}

/** The question that a pressed button waits on, whichever tab is open. */
async function asked($: EngineInterface): Promise<Question | null> {
  const { confirming, pick, isHighMemory } = await getControls($)
  const by = view.confirming
  if (confirming === 'stop') {
    return yesNo({
      key: 'stop',
      title: 'Stop the machine?',
      text: 'Files on it are lost.',
      yes: 'Stop it',
      no: 'Keep it',
      onYes: () => void stopMachine($),
      onNo: () => setConfirming($, null),
    })
  }
  if (confirming === 'change') {
    return yesNo({
      key: 'change',
      title: `Change to ${withArticle(typeName(pick, isHighMemory))}?`,
      text: 'This machine stops first. Files on it are lost.',
      yes: 'Change it',
      no: 'Keep it',
      onYes: () => void changeMachine($),
      onNo: () => setConfirming($, null),
    })
  }
  if (confirming === 'restart') {
    return yesNo({
      key: 'restart',
      title: 'Restart Python?',
      text: 'Variables are lost. Files stay.',
      yes: 'Restart it',
      no: 'Keep it',
      onYes: () => void restartPython($),
      onNo: () => setConfirming($, null),
    })
  }
  if (by !== 'new' && by !== 'open') return null

  return yesNo({
    key: 'replace',
    title: 'Leave this notebook?',
    text: 'What you changed since the last save is lost.',
    yes: 'Leave it',
    no: 'Keep it',
    onYes: () => replace($, by),
    onNo: () => show($, { confirming: null }),
  })
}

/** Starts a machine, or opens the one that is on in Colab: the one filled button of the header. */
async function drawMain($: EngineInterface, e: Desktop) {
  const { machine, canStart } = headerOf(await getWatch($), await $.clock.now())
  if (machine) {
    return {
      width: 142,
      button: lookButton($, e, {
        key: 'colab',
        kind: 'soft',
        icon: 'link',
        label: 'Open in Colab',
        state: isGoing('open') ? 'running' : 'idle',
        onPress: () => void openColab($),
      }),
    }
  }

  return {
    width: 130,
    button:
      canStart &&
      lookButton($, e, {
        key: 'start',
        kind: 'start',
        label: isTurning() ? 'Starting...' : 'Start machine',
        state: isTurning() ? 'running' : 'idle',
        onPress: () => void startMachine($),
      }),
  }
}

/** Pixels from the page's top to its toolbar, and to the panel of an open menu. */
const HEAD = { wide: { bar: 54, menu: 54 }, narrow: { bar: 74, menu: 70 } }
const MARK = 54

async function drawHeader($: EngineInterface, e: Desktop, bar: RenderElement) {
  const { Box, Svg } = $.ui.resolve(e)
  const book = await getNotebook($)
  const main = await drawMain($, e)
  const isSmall = isNarrow(e)
  // At this width the name needs the room more than a word that all is well.
  const kept = book.isDirty ? 'Not saved' : book.path && !isSmall ? 'Saved' : ''
  const from = isSmall ? 34 : MARK + 8
  const room = pageWidth(e) - from - main.width - wordWidth(kept, 12) - 24
  const title = (
    <Box alignItems="center" gap={1} height={down(isSmall ? 40 : 26)}>
      {word($, e, fitted(titleOf(book), room, 18), { size: 18 })}
      {kept !== '' && word($, e, kept, { size: 12, paint: 'quiet' })}
    </Box>
  )
  const pill = <Box flexShrink={0}>{main.button}</Box>
  if (isSmall) {
    return (
      <Box flexDirection="column" height={down(HEAD.narrow.bar)}>
        <Box justifyContent="space-between" alignItems="center">
          <Box alignItems="center">
            <Box width={across(from)} flexShrink={0} paddingLeft={across(2)}>
              <Svg {...mark(26)} alt="" />
            </Box>
            {title}
          </Box>
          {pill}
        </Box>
        <Box marginTop={down(4)}>{bar}</Box>
      </Box>
    )
  }

  return (
    <Box justifyContent="space-between" alignItems="flex-start" height={down(HEAD.wide.bar)}>
      <Box>
        <Box width={across(MARK)} flexShrink={0} paddingLeft={across(8)} paddingTop={down(8)}>
          <Svg {...mark(36)} alt="" />
        </Box>
        <Box flexDirection="column">
          <Box paddingLeft={across(8)}>{title}</Box>
          <Box marginTop={down(2)}>{bar}</Box>
        </Box>
      </Box>
      <Box paddingTop={down(2)} paddingRight={across(8)}>
        {pill}
      </Box>
    </Box>
  )
}

/** The machine at the right end of the toolbar, or that none is on. A press opens its tab. */
async function drawConnect($: EngineInterface, e: Desktop) {
  const { reading, ...watch } = await getWatch($)
  const { machine } = headerOf({ ...watch, reading }, await $.clock.now())
  const levels = reading && {
    ram: percent(reading.ram.used_mb, reading.ram.total_mb),
    disk: percent(reading.disk.used_gb, reading.disk.total_gb),
  }
  const isStarting = isGoing('start', 'change')
  const label = !machine
    ? isStarting
      ? 'Connecting'
      : 'Connect'
    : levels
      ? `Connected to ${machine.name}. Memory ${Math.round(levels.ram)}% full, disk ${Math.round(levels.disk)}% full`
      : `Connected to ${machine.name}`

  return lookButton($, e, {
    key: 'connect',
    kind: 'quiet',
    label,
    drawn: machine
      ? connectState(isNarrow(e) && levels ? undefined : machine.name, levels)
      : connectWord(isStarting),
    onPress: () => openDesk($, 'type'),
  })
}

async function drawToolbar($: EngineInterface, e: Desktop) {
  const { Box } = $.ui.resolve(e)
  const book = await getNotebook($)
  const isRunning = book.cells.some(one => one.state === 'running' || one.state === 'queued')
  const isSmall = isNarrow(e)
  const inBook = (work: () => Promise<unknown>) => async () => {
    await openTab($, 'notebook')
    await work()
  }
  const plus = (key: string, label: string, icon: Icon, type: 'code' | 'markdown') =>
    lookButton($, e, {
      key: `notebook-add-${key}`,
      kind: 'quiet',
      icon: 'add',
      label,
      then: isSmall ? icon : undefined,
      text: isSmall ? '' : label,
      onPress: inBook(() => add($, view.chosen, type)),
    })

  return sheet(
    $,
    e,
    { paint: 'bar', radius: 20, behind: 'page' },
    {
      layout: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingX: across(6),
        paddingY: down(4),
      },
    },
    [
      <Box alignItems="center" gap={across(4)}>
        {plus('code', 'Code', 'code', 'code')}
        {plus('text', 'Text', 'text', 'markdown')}
        <Box width={across(1)} height={down(20)} backgroundColor={tint(e, 'line')} />
        {isRunning
          ? lookButton($, e, {
              key: 'notebook-stop',
              kind: 'quiet',
              icon: 'stop',
              label: view.isStopping ? 'Stopping' : 'Stop',
              text: isSmall ? '' : view.isStopping ? 'Stopping' : 'Stop',
              state: view.isStopping ? 'running' : 'idle',
              onPress: () => stop($),
            })
          : lookButton($, e, {
              key: 'notebook-run-all',
              kind: 'quiet',
              icon: 'runAll',
              label: 'Run all',
              text: isSmall ? '' : 'Run all',
              onPress: inBook(() => runAll($)),
            })}
      </Box>,
      await drawConnect($, e),
    ],
  )
}

function drawRail($: EngineInterface, e: Desktop, open: Tab) {
  const { Box, Svg } = $.ui.resolve(e)
  const isFlat = isNarrow(e)
  const disc = isFlat ? 32 : 40
  const long = TABS.length * (disc + 4) + 4
  const wide = disc + 8

  return (
    <Box position="relative" alignSelf="flex-start" flexShrink={0}>
      <Box position="absolute" top={0} left={0}>
        <Svg {...plate(isFlat ? long : wide, isFlat ? wide : long)} alt="" />
      </Box>
      <Box
        position="relative"
        flexDirection={isFlat ? 'row' : 'column'}
        rowGap={isFlat ? undefined : down(4)}
        columnGap={isFlat ? across(4) : undefined}
        paddingX={across(4)}
        paddingY={down(4)}
      >
        {lift($, e)}
        {TABS.map(({ tab, label, icon }) =>
          lookButton($, e, {
            key: `tab:${tab}`,
            kind: 'round',
            size: disc,
            glyph: isFlat ? 20 : 24,
            icon,
            label,
            state: tab === open ? 'open' : 'idle',
            onPress: () => openTab($, tab),
          }),
        )}
      </Box>
    </Box>
  )
}

/** Variables, Terminal, and what runs now. */
async function drawBottom($: EngineInterface, e: Desktop) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const now = nowLine(await getWatch($), await $.clock.now())
  const lines = (await getActions($)).filter(one => one.state !== 'failed').map(actionLine)
  const said = lines.filter(one => one !== null).join(', ')
  const isSmall = isNarrow(e)
  const item = (key: string, label: string, icon: Icon, onPress: () => Promise<unknown>) =>
    lookButton($, e, { key, kind: 'quiet', label, text: isSmall ? '' : label, icon, onPress })
  const line = said === '' ? now.text : said
  // Cut here and not by the surface: what a button holds is as wide as it likes.
  const most = Math.floor((pageWidth(e) - (isSmall ? 110 : 250)) / 6.5)

  return sheet(
    $,
    e,
    { paint: 'bar', radius: 17, behind: 'page' },
    {
      place: { marginTop: down(8), flexShrink: 0 },
      layout: { flexDirection: 'row', alignItems: 'center', gap: across(8), paddingX: across(8), paddingY: down(1) },
    },
    [
      item('bar:variables', 'Variables', 'braces', () => openDesk($, 'variables')),
      item('bar:terminal', 'Terminal', 'terminal', () => openTab($, 'terminal')),
      <Box flexGrow={1} flexShrink={1} minWidth={0} justifyContent="flex-end">
        <Button key="bar:now" plain label={line} onPress={() => openTab($, 'now')}>
          <Text
            tabular
            wrap="truncate-end"
            color={tint(e, said === '' && now.tone !== 'plain' ? TONES[now.tone] : 'quiet')}
          >
            {line.length > most ? `${line.slice(0, most - 1).trimEnd()}\u2026` : line}
          </Text>
        </Button>
      </Box>,
    ],
  )
}

/** The whole page, with `body` on its sheet. */
export async function drawPage(
  $: EngineInterface,
  e: Desktop,
  tab: Tab,
  body: RenderElement,
): Promise<RenderElement> {
  const { Box, Text } = $.ui.resolve(e)
  const isSmall = isNarrow(e)
  const { at, bar } = drawBar($, e)
  const waiting = await asked($)
  const failed = (await getActions($)).filter(one => one.state === 'failed')
  const width = pageWidth(e)
  const dialog = Math.min(412, width - 16)
  const cover = {
    position: 'absolute',
    top: -down(REACH),
    bottom: -down(REACH),
    left: -across(REACH),
    right: -across(REACH),
  } as const
  const side = across(margin(e))

  return (
    <Box position="relative" flexDirection="column" minHeight={e.props.scroll.bodyRows}>
      <Box {...cover} backgroundColor={tint(e, 'page')} />
      <Box
        position="relative"
        flexDirection="column"
        flexGrow={1}
        marginX={-across(REACH)}
        marginTop={-down(REACH)}
      >
        {lift($, e)}
        {await drawHeader($, e, bar)}
        {await drawToolbar($, e)}
        <Box
          flexDirection={isSmall ? 'column' : 'row'}
          flexGrow={1}
          marginTop={down(8)}
          rowGap={isSmall ? down(8) : undefined}
          columnGap={isSmall ? undefined : across(8)}
        >
          {drawRail($, e, tab)}
          {sheet(
            $,
            e,
            { paint: 'sheet', radius: 24, behind: 'page' },
            { place: { flexGrow: 1, flexShrink: 1, minWidth: 0 }, layout: { paddingBottom: down(24) } },
            [
              ...failed.map(one => (
                <Box paddingX={side} paddingTop={down(16)}>
                  <Text color={tint(e, 'badText')}>{actionLine(one)}</Text>
                </Box>
              )),
              tab === 'notebook' ? (
                body
              ) : (
                <Box flexDirection="column" paddingX={side} paddingTop={down(16)}>
                  {body}
                </Box>
              ),
            ],
          )}
        </Box>
        {await drawBottom($, e)}
        {waiting && (
          <Box {...cover} backgroundColor={tint(e, 'scrim')} />
        )}
        {waiting && (
          <Box position="absolute" top={down(200)} left={across((width - dialog) / 2)}>
            {question($, e, waiting, { width: dialog })}
          </Box>
        )}
        {await drawOpen($, e, {
          at,
          left: isSmall ? 0 : MARK,
          top: isSmall ? HEAD.narrow.menu : HEAD.wide.menu,
          room: width,
        })}
      </Box>
    </Box>
  )
}

/** The same functions in plain rows, for a surface that keeps its own look. */
export async function drawPlain(
  $: EngineInterface,
  e: Pane,
  tab: Tab,
  body: RenderElement,
): Promise<RenderElement> {
  const { Box, Text } = $.ui.resolve(e)
  const { machine, headline, detail, left, canStart } = headerOf(
    await getWatch($),
    await $.clock.now(),
  )
  const waiting = await asked($)
  const lines = machine ? [machine.cost, machine.others] : [detail, left]

  return (
    <Box flexDirection="column" gap="md">
      <Box flexDirection="column">
        <Text weight="medium" color={headline && tint(e, TONES[headline.tone])}>
          {machine?.line ?? headline?.text}
        </Text>
        {lines.map(one => one && <Text dimColor>{one}</Text>)}
      </Box>
      <Box>
        {machine &&
          lookButton($, e, {
            key: 'stop',
            kind: 'text',
            label: isGoing('stop') ? 'Stopping...' : 'Stop machine',
            onPress: async () => {
              if (!isTurning()) await setConfirming($, 'stop')
            },
          })}
        {canStart &&
          lookButton($, e, {
            key: 'start',
            kind: 'start',
            label: isTurning() ? 'Starting...' : 'Start machine',
            onPress: () => void startMachine($),
          })}
      </Box>
      {waiting && question($, e, waiting, { width: 0 })}
      {(await getActions($)).map(one => {
        const line = actionLine(one)

        return (
          line && (
            <Text color={tint(e, one.state === 'failed' ? 'badText' : 'quiet')}>{line}</Text>
          )
        )
      })}
      <Box flexWrap="wrap">
        {TABS.map(one =>
          lookButton($, e, {
            key: `tab:${one.tab}`,
            kind: 'round',
            label: one.label,
            state: one.tab === tab ? 'open' : 'idle',
            onPress: () => openTab($, one.tab),
          }),
        )}
      </Box>
      {body}
    </Box>
  )
}
