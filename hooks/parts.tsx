// The pieces more than one view is made of: a picture, a rounded sheet, a level line, a question.
import type {
  BoxProps,
  EngineInterface,
  RenderChildren,
  RenderElement,
  RenderInput,
} from 'claude-code'

import { across, corner, CORNERS, down, isLight, lift, lookButton, tint, word } from './look'
import type { Drawn, Paint } from './look'

type Pane = RenderInput<'Pane'>

/** A drawing, or nothing on the terminal, which has no Svg. */
export function picture(
  $: EngineInterface,
  e: Pane,
  drawn: Drawn,
  alt: string,
): RenderElement | null {
  if (e.surface === 'terminal') return null
  const { Svg } = $.ui.resolve(e)

  return <Svg source={drawn.source} alt={alt} />
}

/**
 * A rounded sheet of any size, which a Box alone cannot be. Say what lies `behind` it where that is
 * one color: its corners are then covered. A sheet that floats over mixed content leaves it out, and
 * is put together from round corners and two bands. Elsewhere than on the desktop it is a plain Box.
 */
export function sheet(
  $: EngineInterface,
  e: Pane,
  look: { paint: Paint; radius: number; behind?: Paint; edge?: Paint },
  /** `place` is for the sheet among its siblings, `layout` for what it holds. */
  { place, layout }: { place?: BoxProps; layout?: BoxProps },
  children: RenderChildren,
): RenderElement {
  const { Box } = $.ui.resolve(e)
  if (e.surface !== 'desktop') {
    return (
      <Box flexDirection="column" {...layout}>
        {children}
      </Box>
    )
  }
  const { Svg } = $.ui.resolve(e)
  const { paint, radius, behind, edge } = look
  const fill = tint(e, paint)
  const [past, border] = [behind ? 1 : 0, edge ? 1 : 0]
  // Short of the radius, so that the bands reach under the round corners whatever a cell measures.
  const inset = 0.9 * radius

  return (
    <Box
      position="relative"
      flexDirection="column"
      backgroundColor={behind && tint(e, edge ?? paint)}
      paddingX={across(border)}
      paddingY={down(border)}
      {...place}
    >
      {!behind && (
        <Box
          position="absolute"
          top={down(inset)}
          bottom={down(inset)}
          left={0}
          right={0}
          backgroundColor={fill}
        />
      )}
      {!behind && (
        <Box
          position="absolute"
          top={0}
          bottom={0}
          left={across(inset)}
          right={across(inset)}
          backgroundColor={fill}
        />
      )}
      {!behind && corners()}
      <Box
        position="relative"
        flexDirection="column"
        flexGrow={1}
        backgroundColor={behind && fill}
        {...layout}
      >
        {!behind && lift($, e)}
        {children}
      </Box>
      {behind && corners()}
    </Box>
  )

  function corners() {
    return CORNERS.map((at, turn) => {
      const place = Object.fromEntries(
        Object.keys(at).map(side => [
          side,
          side === 'top' || side === 'bottom' ? -down(past) : -across(past),
        ]),
      )

      return (
        <Box position="absolute" {...place}>
          <Svg {...corner(turn, radius, paint, behind, edge)} alt="" />
        </Box>
      )
    })
  }
}

/** One pixel across all of its place. */
export function hairline($: EngineInterface, e: Pane, paint: Paint = 'line'): RenderElement | null {
  if (e.surface !== 'desktop') return null
  const { Box } = $.ui.resolve(e)

  return <Box height={down(1)} flexShrink={0} backgroundColor={tint(e, paint)} />
}

/** How far along, as a line as wide as its place. The surface refuses a part of a percent. */
export function levelLine(
  $: EngineInterface,
  e: Pane,
  percent: number,
  paint: Paint = 'accent',
): RenderElement {
  const { Box } = $.ui.resolve(e)
  const height = e.surface === 'terminal' ? 1 : down(4)

  return (
    <Box height={height} flexGrow={1} backgroundColor={tint(e, 'line')}>
      <Box
        width={`${Math.round(Math.min(100, Math.max(0, percent)))}%`}
        height={height}
        backgroundColor={tint(e, paint)}
      />
    </Box>
  )
}

/**
 * A field or a picker, whose letters are the app's and not ours: the light site gives it the app's
 * own ground, so that a dark app's light letters do not vanish on white.
 */
export function ground($: EngineInterface, e: Pane, field: RenderElement): RenderElement {
  const { Box } = $.ui.resolve(e)

  return (
    <Box
      flexDirection="column"
      backgroundColor={e.surface === 'desktop' && isLight() ? 'userMessageBackground' : undefined}
    >
      {field}
    </Box>
  )
}

/** What a tab or a panel is called, as `Table of contents` is, and what stands at its right. */
export function titleRow(
  $: EngineInterface,
  e: Pane,
  title: string,
  tools?: RenderChildren,
): RenderElement {
  const { Box } = $.ui.resolve(e)
  const isDesktop = e.surface === 'desktop'

  return (
    <Box
      justifyContent="space-between"
      alignItems="center"
      gap="sm"
      minHeight={isDesktop ? down(32) : 1}
    >
      {word($, e, title, { size: 16 })}
      {tools && <Box marginRight={isDesktop ? -across(12) : undefined}>{tools}</Box>}
    </Box>
  )
}

export type Question = {
  title: string
  text?: string | null
  /** From the way back to what is lost; the last one is the filled button. */
  choices: { key: string; label: string; onPress: () => void | Promise<unknown>; isGoing?: boolean }[]
}

/** Colab's dialog: over the page, or `isInline` in its place on a sheet. */
export function question(
  $: EngineInterface,
  e: Pane,
  { title, text, choices }: Question,
  { width, isInline = false }: { width: number; isInline?: boolean },
): RenderElement {
  const { Box, Text } = $.ui.resolve(e)
  const isDesktop = e.surface === 'desktop'

  return sheet(
    $,
    e,
    isInline
      ? { paint: 'bar', radius: 28, behind: 'sheet' }
      : { paint: 'sheet', radius: 28 },
    {
      place: isInline ? undefined : { width: across(width) },
      layout: isDesktop
        ? { gap: down(16), paddingX: across(24), paddingTop: down(24), paddingBottom: down(20) }
        : { gap: 'sm', borderStyle: 'round', borderColor: tint(e, 'line') },
    },
    [
      word($, e, title, { size: 22, room: width - 48 }),
      text && <Text color={tint(e, 'text')}>{text}</Text>,
      <Box justifyContent="flex-end" flexWrap="wrap" alignItems="center" gap={1}>
        {choices.map(({ key, label, onPress, isGoing }, at) =>
          lookButton($, e, {
            key,
            kind: at === choices.length - 1 ? 'pill' : 'text',
            label,
            state: isGoing ? 'running' : 'idle',
            onPress,
          }),
        )}
      </Box>,
    ],
  )
}

/** The two choices of a plain yes or no. */
export const yesNo = (ask: {
  key: string
  title: string
  text: string
  yes: string
  no: string
  onYes: () => void | Promise<unknown>
  onNo: () => void | Promise<unknown>
}): Question => ({
  title: ask.title,
  text: ask.text,
  choices: [
    { key: `${ask.key}-no`, label: ask.no, onPress: ask.onNo },
    { key: `${ask.key}-yes`, label: ask.yes, onPress: ask.onYes },
  ],
})
