// A text cell's markdown in the page's own sizes and colors: the surface's Markdown has neither.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { across, down, tint } from './look'
import { hairline } from './parts'

export type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'item'; mark: string; depth: number; text: string }
  | { kind: 'quote'; text: string }
  /** Code and tables: drawn letter under letter, as written. */
  | { kind: 'lines'; text: string }
  | { kind: 'rule' }

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*$/
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const FENCE = /^\s*(```|~~~)/
const TABLE = /^\s*\|/

export function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = []
  let isApart = true
  const lines = markdown.split('\n')
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!
    const last = blocks.at(-1)
    const wasApart = isApart
    isApart = false
    const heading = HEADING.exec(line)
    const item = ITEM.exec(line)
    if (line.trim() === '') isApart = true
    else if (FENCE.test(line)) {
      const from = at + 1
      const fence = FENCE.exec(line)![1]!
      do at++
      while (at < lines.length && !lines[at]!.trim().startsWith(fence))
      blocks.push({ kind: 'lines', text: lines.slice(from, at).join('\n') })
      isApart = true
    } else if (heading) {
      blocks.push({ kind: 'heading', level: heading[1]!.length, text: heading[2]! })
      isApart = true
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) blocks.push({ kind: 'rule' })
    else if (item) {
      const depth = Math.min(4, Math.floor(item[1]!.replaceAll('\t', '    ').length / 2))
      const mark = /\d/.test(item[2]!) ? item[2]! : '\u2022'
      blocks.push({ kind: 'item', mark, depth, text: item[3]! })
    } else if (TABLE.test(line)) {
      if (last?.kind === 'lines' && !wasApart) last.text += `\n${line.trim()}`
      else blocks.push({ kind: 'lines', text: line.trim() })
    } else {
      const isQuote = /^\s*>/.test(line)
      const text = line.replace(/^\s*>?\s?/, '').trim()
      const kind = isQuote ? 'quote' : 'paragraph'
      const goesOn =
        !wasApart && (last?.kind === kind || (!isQuote && last?.kind === 'item'))
      if (goesOn && last && 'text' in last) last.text += ` ${text}`
      else blocks.push({ kind, text })
    }
  }

  return blocks
}

export type Run = { text: string; style?: 'code' | 'strong' | 'soft'; href?: string }

const RUNS =
  /`([^`]+)`|\[([^\]]+)\]\((\S+?)(?:\s+"[^"]*")?\)|\*\*(.+?)\*\*|__(.+?)__|(?<!\w)\*(\S.*?)\*(?!\w)|(?<!\w)_(\S.*?)_(?!\w)|(https?:\/\/[^\s<>)]+)/g

/** A line of markdown in its runs: code, strong, soft and links. */
export function runsOf(text: string): Run[] {
  const runs: Run[] = []
  let end = 0
  for (const found of text.matchAll(RUNS)) {
    if (found.index > end) runs.push({ text: text.slice(end, found.index) })
    const [whole, code, label, href, strong, strong2, soft, soft2, bare] = found
    if (code !== undefined) runs.push({ text: code, style: 'code' })
    else if (label !== undefined) runs.push({ text: label, href })
    else if (bare !== undefined) runs.push({ text: bare, href: bare })
    else if (strong ?? strong2) runs.push({ text: (strong ?? strong2)!, style: 'strong' })
    else runs.push({ text: (soft ?? soft2)!, style: 'soft' })
    end = found.index + whole.length
  }
  if (end < text.length) runs.push({ text: text.slice(end) })

  return runs
}

export function drawProse(
  $: EngineInterface,
  e: Extract<RenderInput<'Pane'>, { surface: 'desktop' }>,
  markdown: string,
): RenderElement {
  const { Box, Link, Text } = $.ui.resolve(e)
  const ink = tint(e, 'text')
  const runs = (text: string) =>
    runsOf(text).map(({ text: part, style, href }) => {
      if (href !== undefined) {
        return /^https?:/.test(href) ? (
          <Link href={href}>
            <Text color={tint(e, 'accent')} underline>
              {part}
            </Text>
          </Link>
        ) : (
          part
        )
      }
      if (style === 'code') {
        return (
          <Text mono size="body" backgroundColor={tint(e, 'bar')}>
            {part}
          </Text>
        )
      }

      return style ? (
        <Text weight={style === 'strong' ? 'bold' : undefined} italic={style === 'soft'}>
          {part}
        </Text>
      ) : (
        part
      )
    })
  const draw = (block: Block) => {
    if (block.kind === 'rule') return hairline($, e)
    if (block.kind === 'heading') {
      return (
        <Text size={block.level < 4 ? 'title' : 'heading'} weight="regular" color={ink}>
          {runs(block.text)}
        </Text>
      )
    }
    if (block.kind === 'lines') {
      return (
        <Box mono flexDirection="column" overflowX="scroll">
          {block.text.split('\n').map(line => (
            <Text mono color={tint(e, 'code')}>
              {line === '' ? ' ' : line}
            </Text>
          ))}
        </Box>
      )
    }
    const words = (
      <Text size="heading" weight="regular" color={tint(e, block.kind === 'quote' ? 'quiet' : 'text')}>
        {runs(block.text)}
      </Text>
    )
    if (block.kind === 'paragraph') return words
    if (block.kind === 'quote') {
      return (
        <Box gap={across(12)}>
          <Box width={across(3)} flexShrink={0} backgroundColor={tint(e, 'line')} />
          <Box flexShrink={1}>{words}</Box>
        </Box>
      )
    }

    return (
      <Box marginLeft={across(22 + 20 * block.depth)}>
        <Box width={across(block.mark.length > 1 ? 24 : 18)} flexShrink={0}>
          <Text size="heading" weight={block.mark.length > 1 ? 'regular' : 'bold'} color={ink}>
            {block.mark}
          </Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} minWidth={0}>
          {words}
        </Box>
      </Box>
    )
  }

  const blocks = blocksOf(markdown)

  return (
    <Box flexDirection="column">
      {blocks.map((block, at) => {
        const before = blocks[at - 1]
        const isList = block.kind === 'item' && before?.kind === 'item'
        const room = before === undefined ? 0 : isList ? 2 : before.kind === 'heading' ? 26 : 9

        return (
          <Box flexDirection="column" marginTop={down(room)}>
            {draw(block)}
          </Box>
        )
      })}
    </Box>
  )
}
