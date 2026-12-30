// The Notebook tab, drawn as Colab's own sheet: cells, their counts and their outputs.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { pngSize } from './files-model'
import { highlighted } from './highlight'
import { across, down, face, lift, lookButton, plate, sheetWidth, svg, svgIcon, tint } from './look'
import type { Icon, Paint } from './look'
import { isOpen, itemsOf, toggle } from './menus'
import {
  add,
  askRemove,
  bytesOf,
  clearOutputs,
  edit,
  getNotebook,
  move,
  nameOf,
  remove,
  run,
  runAll,
  show,
  stop,
  textIn,
  type,
  unqueue,
  view,
} from './notebook-actions'
import { glimpse, plain, took } from './notebook-model'
import { ground, hairline, picture, question, sheet, yesNo } from './parts'
import { drawProse } from './prose'
import { getWatch } from './state'
import type { Cell, CellOutput, Notebook } from '../types'

export { startNotebook } from './notebook-actions'

type Pane = RenderInput<'Pane'>
type Desktop = Extract<Pane, { surface: 'desktop' }>

/** Columns of the count off the desktop. */
const GUTTER = 6
/** Pixels: the count's place, how far code stands in from its cell's edge, and what is free at the right. */
const COUNT = 43
const DISC = 46
const SIDE = 24
const MOST_OUTPUTS = 10
const MOST_ROWS = 24
/** A longer cell is colored this far; its field has the rest. */
const MOST_COLORED = 80

export const titleOf = (book: Notebook) => (book.path ? nameOf(book.path) : 'New notebook')

export async function drawNotebook($: EngineInterface, e: Pane): Promise<RenderElement> {
  const { Box, Text } = $.ui.resolve(e)
  const book = await getNotebook($)
  const { machine } = await getWatch($)
  const isDesktop = e.surface === 'desktop'
  const columns = isDesktop
    ? Math.floor(across(sheetWidth(e) - COUNT - DISC - 2 * SIDE))
    : e.props.bodyColumns - GUTTER - 4
  const room: Room = { columns: Math.max(10, columns), bytes: PICTURE_BYTES }
  const cells: RenderElement[] = []
  for (const cell of book.cells) cells.push(await drawCell($, e, book, cell, room))
  const none = book.cells.length === 0 && (
    <Text color={tint(e, 'quiet')}>No cells. Press + Code to add one.</Text>
  )
  if (isDesktop) {
    return (
      <Box flexDirection="column" gap={down(10)} paddingTop={down(28)} paddingRight={across(SIDE)}>
        {cells}
        {none && <Box paddingLeft={across(COUNT)}>{none}</Box>}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" gap="md">
      {await drawTools($, e, book)}
      {!machine && <Text dimColor>No machine is on. You can write and save, not run.</Text>}
      {cells}
      {none}
    </Box>
  )
}

/** What the desktop has in its title, its File menu and its toolbar. */
async function drawTools($: EngineInterface, e: Pane, book: Notebook) {
  const { Box, Text } = $.ui.resolve(e)
  const isOn = book.cells.some(cell => cell.state === 'running' || cell.state === 'queued')
  const item = (key: string, label: string, onPress: () => void | Promise<unknown>) =>
    lookButton($, e, { key, kind: 'quiet', label, onPress })

  return (
    <Box flexDirection="column">
      <Box flexWrap="wrap" alignItems="center" columnGap="xs">
        {item('notebook-add-code', '+ Code', () => add($, view.chosen, 'code'))}
        {item('notebook-add-text', '+ Text', () => add($, view.chosen, 'markdown'))}
        {isOn
          ? item('notebook-stop', view.isStopping ? 'Stopping' : 'Stop', () => stop($))
          : item('notebook-run-all', 'Run all', () => runAll($))}
        {item('menu:file', 'File', () => toggle($, 'File'))}
      </Box>
      {isOpen('File') && (
        <Box flexWrap="wrap" columnGap="xs">
          {(await itemsOf($, 'File')).flat().map(({ key, label, onPress }) => item(key, label, onPress))}
          {item('notebook-clear', 'Clear outputs', () => clearOutputs($))}
        </Box>
      )}
      <Text dimColor size="footnote" wrap="truncate-end">
        {titleOf(book)}
        {book.isDirty ? ', not saved' : ''}
      </Text>
    </Box>
  )
}

async function drawCell(
  $: EngineInterface,
  e: Pane,
  book: Notebook,
  cell: Cell,
  room: Room,
): Promise<RenderElement> {
  const { Box } = $.ui.resolve(e)
  const isChosen = view.chosen === cell.id
  const isCode = cell.type === 'code'
  const isEdited = book.editing === cell.id
  const isFramed = isCode || isChosen || isEdited
  const isAsking = typeof view.confirming === 'object' && view.confirming?.delete === cell.id
  const body = isCode ? drawCode($, e, cell) : drawText($, e, cell, isEdited)
  const outputs = isCode ? await drawOutputs($, e, cell, room) : null
  const count = isCode && drawCount($, e, cell)
  const more = lookButton($, e, {
    key: `more:${cell.id}`,
    kind: 'round',
    icon: 'more',
    size: 28,
    glyph: 20,
    label: 'More',
    onPress: () => show($, { chosen: cell.id }),
  })
  const asked =
    isAsking &&
    question(
      $,
      e,
      yesNo({
        key: 'delete',
        title: 'Delete this cell?',
        text: 'Its text and its output are lost.',
        yes: 'Delete it',
        no: 'Keep it',
        onYes: () => remove($, cell.id),
        onNo: () => show($, { confirming: null }),
      }),
      { width: sheetWidth(e) - COUNT - SIDE, isInline: true },
    )

  if (e.surface !== 'desktop') {
    const isLit = isChosen || cell.state === 'running'
    const edge = tint(e, cell.state === 'failed' ? 'bad' : isLit ? 'accent' : 'line')

    return (
      <Box key={`cell:${cell.id}`} flexDirection="column">
        <Box gap="xs">
          <Box width={GUTTER} flexShrink={0} flexDirection="column" alignItems="center">
            {count}
          </Box>
          <Box
            flexDirection="column"
            flexGrow={1}
            flexShrink={1}
            minWidth={0}
            paddingX={isFramed ? 'xs' : undefined}
            borderStyle={isFramed ? 'round' : undefined}
            borderColor={isFramed ? edge : undefined}
          >
            {body}
            {outputs}
            {isChosen ? drawBar($, e, book, cell) : more}
          </Box>
        </Box>
        {asked}
      </Box>
    )
  }

  const edge = cell.state === 'failed' ? 'bad' : isChosen ? 'chosen' : 'line'
  const place = { flexGrow: 1, flexShrink: 1, minWidth: 0 }
  const inside = [body, outputs && hairline($, e), outputs]

  return (
    <Box key={`cell:${cell.id}`} flexDirection="column" gap={down(8)}>
      <Box position="relative">
        <Box width={across(COUNT)} flexShrink={0} justifyContent="center" paddingTop={down(9)}>
          {count}
        </Box>
        {isFramed ? (
          sheet($, e, { paint: 'sheet', radius: 8, behind: 'sheet', edge }, { place }, inside)
        ) : (
          <Box flexDirection="column" {...place} paddingX={across(1)} paddingY={down(1)}>
            {inside}
          </Box>
        )}
        {isChosen ? (
          <Box position="absolute" top={-down(20)} right={across(16)}>
            {drawBar($, e, book, cell)}
          </Box>
        ) : (
          <Box
            position="absolute"
            top={down(5)}
            right={across(6)}
            display="none"
            hover={{ display: 'flex' }}
          >
            {more}
          </Box>
        )}
        {isChosen && (
          <Box
            position="absolute"
            bottom={-down(16)}
            left={across(COUNT)}
            right={0}
            justifyContent="center"
            gap={1}
            display="none"
            hover={{ display: 'flex' }}
          >
            {drawBelow($, e, cell.id)}
          </Box>
        )}
      </Box>
      {asked && (
        <Box flexDirection="column" paddingLeft={across(COUNT)}>
          {asked}
        </Box>
      )}
    </Box>
  )
}

/** Colab's `+ Code` and `+ Text` between two cells, under the chosen one. */
function drawBelow($: EngineInterface, e: Pane, id: string) {
  return (['code', 'markdown'] as const).map(kind => {
    const text = kind === 'code' ? 'Code' : 'Text'

    return lookButton($, e, {
      key: `below-${kind}:${id}`,
      kind: 'float',
      icon: 'add',
      text,
      label: `Add ${text.toLowerCase()} below`,
      onPress: () => add($, id, kind),
    })
  })
}

/** A way the cell cannot move: Colab keeps its arrow in place, faded. */
function drawFaded($: EngineInterface, e: Pane, icon: Icon) {
  if (e.surface !== 'desktop') return null
  const { Svg } = $.ui.resolve(e)
  const drawn = face('round', { icon, size: 32, glyph: 20, paint: 'quiet', state: 'queued' })

  return <Svg {...drawn} alt="" />
}

/** Colab's floating bar on the chosen cell. */
function drawBar($: EngineInterface, e: Pane, book: Notebook, cell: Cell) {
  const { Box } = $.ui.resolve(e)
  const { id } = cell
  const at = book.cells.findIndex(one => one.id === id)
  const round = (key: string, label: string, icon: Icon, onPress: () => void | Promise<unknown>) =>
    lookButton($, e, {
      key: `${key}:${id}`,
      kind: 'round',
      size: 32,
      glyph: 20,
      paint: 'quiet',
      label,
      icon,
      onPress,
    })
  const isFirst = at === 0
  const isLast = at === book.cells.length - 1
  const buttons = [
    isFirst ? drawFaded($, e, 'up') : round('up', 'Move up', 'up', () => move($, id, -1)),
    isLast ? drawFaded($, e, 'down') : round('down', 'Move down', 'down', () => move($, id, 1)),
    cell.type === 'markdown' &&
      book.editing !== id &&
      round('edit', 'Edit', 'edit', () => edit($, id)),
    cell.state !== 'running' && round('delete', 'Delete', 'delete', () => askRemove($, cell)),
  ].filter(one => !!one)
  if (e.surface !== 'desktop') {
    return (
      <Box flexWrap="wrap" alignItems="center" columnGap="xs">
        {buttons}
        {drawBelow($, e, id)}
      </Box>
    )
  }
  const { Svg } = $.ui.resolve(e)

  return (
    <Box position="relative">
      <Box position="absolute" top={0} left={0}>
        <Svg {...plate(buttons.length * 32 + 16, 34, { radius: 8 })} alt="" />
      </Box>
      <Box position="relative" paddingX={across(8)} paddingY={down(1)}>
        {lift($, e)}
        {buttons}
      </Box>
    </Box>
  )
}

const MARKS: Partial<
  Record<Cell['state'], { icon: Icon; paint: Paint; glyph: string; alt: string }>
> = {
  ok: { icon: 'check', paint: 'good', glyph: '\u2713', alt: 'Ran' },
  failed: { icon: 'close', paint: 'bad', glyph: '\u2717', alt: 'Failed' },
  stopped: { icon: 'stop', paint: 'quiet', glyph: '\u25a0', alt: 'Stopped' },
}

/** The count outside the cell, and under it how the run went and the seconds it took. */
function drawCount($: EngineInterface, e: Pane, cell: Cell) {
  const { Box, Text } = $.ui.resolve(e)
  const mark = MARKS[cell.state]
  const color = tint(e, cell.state === 'failed' ? 'badText' : 'quiet')

  return (
    <Box flexDirection="column" alignItems="center">
      <Text mono size="caption" color={color}>
        {cell.state === 'running' ? '[*]' : `[${cell.count ?? ' '}]`}
      </Text>
      {mark &&
        (picture(
          $,
          e,
          svg(16, 16, svgIcon(mark.icon, { x: 0, y: 0, size: 16, paint: mark.paint })),
          mark.alt,
        ) ?? <Text color={tint(e, mark.paint)}>{mark.glyph}</Text>)}
      {cell.seconds !== null && (mark || cell.state === 'running') && (
        <Text size="caption" tabular color={color}>
          {took(cell.seconds)}
        </Text>
      )}
    </Box>
  )
}

const rowsOf = (text: string) => Math.min(MOST_ROWS, Math.max(2, text.split('\n').length))

/** The round button at the left of the code: what it does follows the cell. */
function drawDisc($: EngineInterface, e: Pane, { id, state }: Cell) {
  const disc = (label: string, face: 'idle' | 'running' | 'queued', onPress: () => Promise<unknown>) =>
    lookButton($, e, { key: `run:${id}`, kind: 'run', label, state: face, onPress })
  if (state === 'running') {
    return disc(view.isStopping ? 'Stopping' : 'Stop', 'running', () => stop($))
  }
  if (state === 'queued') return disc('Do not run', 'queued', () => unqueue($, id))

  return disc('Run', 'idle', () => {
    view.chosen = id

    return run($, [id])
  })
}

function drawCode($: EngineInterface, e: Pane, cell: Cell) {
  const { Box, Input, Text } = $.ui.resolve(e)
  const { id } = cell
  const text = textIn(cell)
  const field = ground($, e, (
    <Input
      key={`code:${id}`}
      value={text}
      rows={rowsOf(text)}
      placeholder="Start coding"
      submitLabel="Run"
      onInput={value => type($, id, value)}
      onSubmit={value => {
        type($, id, value)
        void run($, [id])
      }}
    />
  ))
  const waiting = cell.state === 'queued' && (
    <Text color={tint(e, 'quiet')}>Waiting for its turn</Text>
  )
  if (e.surface === 'desktop') {
    const isField = view.chosen === id || text.trim() === ''

    return (
      <Box paddingY={down(isField ? 6 : 8)} paddingRight={across(isField ? 8 : 12)}>
        <Box
          width={across(DISC)}
          flexShrink={0}
          alignSelf="flex-start"
          paddingLeft={across(8)}
          marginTop={down(isField ? 2 : -4)}
        >
          {drawDisc($, e, cell)}
        </Box>
        <Box flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0}>
          {isField ? field : drawColored($, e, id, text)}
          {waiting}
        </Box>
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      <Box gap="xs">
        <Box flexShrink={0}>{drawDisc($, e, cell)}</Box>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {field}
        </Box>
      </Box>
      {waiting}
    </Box>
  )
}

/** Code in Colab's colors, which a field cannot show: a press puts the field in its place. */
function drawColored($: EngineInterface, e: Desktop, id: string, text: string) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const lines = highlighted(text)
  const more = lines.length - MOST_COLORED

  return (
    <Button key={`write:${id}`} plain label="Edit the code" onPress={() => show($, { chosen: id })}>
      <Box mono flexDirection="column" alignItems="flex-start">
        {lines.slice(0, MOST_COLORED).map(pieces => (
          <Text mono color={tint(e, 'code')}>
            {pieces.length === 0
              ? ' '
              : pieces.map(one => <Text color={tint(e, one.paint)}>{one.text}</Text>)}
          </Text>
        ))}
        {more > 0 && <Text color={tint(e, 'quiet')}>and {more} more lines</Text>}
      </Box>
    </Button>
  )
}

function drawText($: EngineInterface, e: Pane, cell: Cell, isEdited: boolean) {
  const { Box, Input, Markdown, Text } = $.ui.resolve(e)
  const text = textIn(cell)
  const isEmpty = text.trim() === ''
  const isDesktop = e.surface === 'desktop'
  if (!isEdited) {
    if (e.surface !== 'desktop') {
      return isEmpty ? <Text dimColor>Empty text cell</Text> : <Markdown text={plain(text)} />
    }

    return (
      <Box flexDirection="column" paddingX={across(9)} paddingTop={down(17)} paddingBottom={down(12)}>
        {isEmpty ? (
          <Text size="heading" weight="regular" italic color={tint(e, 'quiet')}>
            Empty text cell
          </Text>
        ) : (
          drawProse($, e, plain(text))
        )}
      </Box>
    )
  }

  return (
    <Box
      flexDirection="column"
      gap={isDesktop ? down(6) : undefined}
      paddingX={isDesktop ? across(8) : undefined}
      paddingY={isDesktop ? down(8) : undefined}
    >
      {ground($, e, (
        <Input
          key={`text:${cell.id}`}
          value={text}
          rows={rowsOf(text)}
          placeholder="Write text"
          submitLabel="Done"
          onInput={value => type($, cell.id, value)}
          onSubmit={value => {
            type($, cell.id, value)
            void edit($, null)
          }}
        />
      ))}
      <Box>
        {lookButton($, e, {
          key: `done:${cell.id}`,
          kind: 'quiet',
          icon: 'check',
          label: 'Done',
          onPress: () => edit($, null),
        })}
      </Box>
    </Box>
  )
}

// Outputs

async function drawOutputs($: EngineInterface, e: Pane, cell: Cell, room: Room) {
  const { Box, Text } = $.ui.resolve(e)
  if (cell.outputs.length === 0) return null
  const isDesktop = e.surface === 'desktop'
  const isWhole = view.whole === cell.id
  const outputs = isWhole ? cell.outputs : cell.outputs.slice(-MOST_OUTPUTS)
  const texts = cell.outputs.flatMap(one => (one.kind === 'image' ? [] : glimpse(one.text)))
  const isLong = cell.outputs.length > MOST_OUTPUTS || texts.some(one => one.isCut)
  const lines = texts.reduce((sum, one) => sum + one.lines, 0).toLocaleString('en-US')
  const drawn: (RenderElement | null)[] = []
  for (const one of outputs) {
    drawn.push(
      one.kind === 'image'
        ? await drawPicture($, e, one.path, room)
        : drawWords($, e, one, isWhole ? one.text.trimEnd() : glimpse(one.text).text),
    )
  }

  return (
    <Box
      flexDirection="column"
      paddingLeft={isDesktop ? across(DISC) : undefined}
      paddingRight={isDesktop ? across(12) : undefined}
      paddingY={isDesktop ? down(8) : undefined}
    >
      {isLong && (
        <Box marginLeft={isDesktop ? -across(12) : undefined}>
          {lookButton($, e, {
            key: `whole:${cell.id}`,
            kind: 'text',
            label: isWhole ? 'Show less' : `Show all ${lines} lines`,
            onPress: () => show($, { whole: isWhole ? null : cell.id }),
          })}
        </Box>
      )}
      {drawn}
      {cell.state === 'stopped' && <Text color={tint(e, 'quiet')}>Stopped</Text>}
    </Box>
  )
}

function drawWords(
  $: EngineInterface,
  e: Pane,
  output: Exclude<CellOutput, { kind: 'image' }>,
  text: string,
) {
  const { Box, Text } = $.ui.resolve(e)
  if (text === '') return null
  const size = e.surface === 'desktop' ? 'body' : 'footnote'
  const ink = tint(e, 'text')
  if (output.kind === 'error') {
    const cut = text.lastIndexOf('\n') + 1
    const bad = tint(e, 'badText')

    return (
      <Box mono flexDirection="column">
        {cut > 0 && (
          <Text mono size={size} color={bad}>
            {text.slice(0, cut - 1)}
          </Text>
        )}
        <Text mono weight="semibold" color={bad}>
          {text.slice(cut)}
        </Text>
      </Box>
    )
  }
  // A drawn table falls apart when its lines wrap: its rows slide sideways together instead.
  if (/[\u2500-\u257f]/.test(text)) {
    return (
      <Box mono flexDirection="column" overflowX="scroll">
        {text.split('\n').map(line => (
          <Text mono size={size} color={ink}>
            {line === '' ? ' ' : line}
          </Text>
        ))}
      </Box>
    )
  }

  return (
    <Box mono flexDirection="column">
      <Text mono size={size} color={ink}>
        {text}
      </Text>
    </Box>
  )
}

/** All the pictures of one drawing together may hold this many bytes. */
const PICTURE_BYTES = 2 * 1024 * 1024
const WIDEST_PICTURE = 4096
const PIXELS_A_COLUMN = 8

type Room = { columns: number; bytes: number }
type Held = { png: string; bytes: number; width: number; height: number }

/** Pictures read lately: a running cell redraws twice a second, and a path never changes content. */
const held = new Map<string, Held>()

async function pictureAt($: EngineInterface, path: string): Promise<Held | null> {
  const known = held.get(path)
  if (known) return known
  const png = await bytesOf($, path).catch(() => '')
  if (png === '') return null
  const size = pngSize(Uint8Array.from(atob(png.slice(0, 32)), one => one.charCodeAt(0)))
  const one = { png, bytes: (png.length / 4) * 3, ...size }
  if (held.size >= 30) held.clear()
  held.set(path, one)

  return one
}

async function drawPicture($: EngineInterface, e: Pane, path: string, room: Room) {
  const { Image, Text } = $.ui.resolve(e)
  const quiet = tint(e, 'quiet')
  const one = await pictureAt($, path)
  if (!one || one.width === 0) {
    return <Text color={quiet}>The picture is no longer on this PC.</Text>
  }
  const size = `${one.width} by ${one.height}`
  if (one.bytes > room.bytes || Math.max(one.width, one.height) > WIDEST_PICTURE) {
    return <Text color={quiet}>A picture of {size}, too large to show here. Save keeps it.</Text>
  }
  room.bytes -= one.bytes
  const columns = Math.min(room.columns, 255, Math.max(1, Math.round(one.width / PIXELS_A_COLUMN)))
  // A cell is about twice as tall as it is wide.
  const rows = Math.min(255, Math.max(1, Math.round((columns * one.height) / one.width / 2)))

  return <Image source={{ png: one.png }} columns={columns} rows={rows} alt={`Picture, ${size}`} />
}
