// The Monitor tab: what runs, whether it passes, how hard the machine works, and the end of the log.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { gridNote, gridOf, levelChart, testGrid } from './charts'
import { across, lookButton, tabWidth, tint } from './look'
import type { Paint } from './look'
import { levelLine, picture, titleRow } from './parts'
import { isGoing, isTurning, setConfirming, stopJob } from './power'
import { getControls, getWatch } from './state'
import { headerOf, viewOf } from './words'
import type { Tone, View } from './words'

const isLogOpen = atom({ plugin: 'colab-pane', key: 'isLogOpen' } as const, false, {
  shape: 'log-1',
})

export const TONES: Record<Tone, Paint> = {
  plain: 'text',
  good: 'good',
  warn: 'warn',
  bad: 'badText',
}
/** Pixels the names beside the charts take, with the gap after them. */
const NAMES = 100

export async function drawNow($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const { Box, Progress, Text } = $.ui.resolve(e)
  const watch = await getWatch($)
  const time = await $.clock.now()
  const view = viewOf(watch, time)
  const header = headerOf(watch, time)
  const isOpen = await read($, isLogOpen)
  const { confirming } = await getControls($)
  const isTerminal = e.surface === 'terminal'
  const isDesktop = e.surface === 'desktop'
  const width = tabWidth(e)
  const ink = tint(e, 'text')
  const quiet = tint(e, 'quiet')
  const bad = tint(e, 'badText')
  const { job, log } = view
  // The other surfaces say what the header knows above every tab.
  const headline = view.headline ?? (isDesktop ? header.headline : undefined)
  const detail = view.headline ? view.detail : header.detail
  const facts = isDesktop && header.machine
    ? [header.machine.line, header.machine.cost, header.machine.others]
    : []

  const failures = ({ title, names, more }: NonNullable<View['leadFailures']>) => (
    <Box flexDirection="column">
      {title && (
        <Text color={bad} weight="semibold" size="heading">
          {title}
        </Text>
      )}
      {names.map(name => (
        <Text color={bad}>{name}</Text>
      ))}
      {more > 0 && names.length > 0 && <Text color={bad}>and {more} more</Text>}
    </Box>
  )

  const drawProgress = ({
    label,
    value = 0,
    max = 0,
    valueText,
    isFailing,
  }: NonNullable<NonNullable<View['job']>['progress']>) => (
    <Box flexDirection="column" gap="xs">
      <Box justifyContent="space-between" gap="sm">
        <Text color={ink}>{label}</Text>
        <Text tabular color={quiet}>
          {valueText}
        </Text>
      </Box>
      {levelLine($, e, max > 0 ? (100 * value) / max : 0, isFailing ? 'bad' : 'accent')}
    </Box>
  )

  const stop = (name: string, label: string) =>
    lookButton($, e, {
      key: `stop-job-${name}`,
      kind: 'outline',
      icon: 'stop',
      label: isGoing(`job-${name}`) ? 'Stopping...' : label,
      state: isGoing(`job-${name}`) ? 'running' : 'idle',
      onPress: () => void stopJob($, name),
    })

  const grid = job?.tests && !isTerminal ? gridOf(job.tests) : null
  const squares =
    grid &&
    picture(
      $,
      e,
      testGrid(grid, width),
      `Tests in the order they ran: ${grid.squares.filter(one => one === 'f').length} red squares of ${grid.squares.length}`,
    )
  const note = grid && gridNote(grid)
  const hasCharts = !isTerminal && view.levels.some(level => level.history.length > 0)

  return (
    <Box flexDirection="column" gap="md">
      <Box flexDirection="column">
        {isDesktop && titleRow($, e, 'Monitor')}
        <Box flexWrap="wrap" columnGap="md">
          {facts.map(fact => fact && <Text color={quiet}>{fact}</Text>)}
        </Box>
      </Box>
      {headline && (
        <Box flexDirection="column">
          <Text size="title" weight={isDesktop ? 'regular' : 'semibold'} color={tint(e, TONES[headline.tone])}>
            {headline.text}
          </Text>
          {detail && <Text color={ink}>{detail}</Text>}
          {!view.headline && header.left && <Text color={quiet}>{header.left}</Text>}
        </Box>
      )}
      {view.empty && <Text color={quiet}>{view.empty}</Text>}
      {view.notices.map(notice => (
        <Text weight="semibold" color={tint(e, TONES[notice.tone])}>
          {notice.text}
        </Text>
      ))}
      {view.isWasteful && confirming !== 'stop' && !isTurning() && (
        <Box>
          {lookButton($, e, {
            key: 'stop-idle',
            kind: 'pill',
            label: 'Stop machine',
            onPress: () => setConfirming($, 'stop'),
          })}
        </Box>
      )}
      {view.leadFailures && failures(view.leadFailures)}
      {job && (
        <Box flexDirection="column" gap="xs">
          {job.progress && (isDesktop ? drawProgress(job.progress) : (
            <Progress
              label={job.progress.label}
              value={job.progress.value}
              max={job.progress.max}
              valueText={job.progress.valueText}
              color={job.progress.isFailing ? 'error' : undefined}
            />
          ))}
          {job.now && (
            <Text color={quiet} wrap="truncate-end" maxLines={1}>
              {job.now}
            </Text>
          )}
          {job.time && (
            <Box justifyContent="space-between" alignItems="center" flexWrap="wrap">
              <Text tabular color={ink}>{job.time}</Text>
              {job.stop && stop(job.stop, 'Stop job')}
            </Box>
          )}
          {job.outcome && <Text color={ink}>{job.outcome}</Text>}
          {job.counts && (
            <Box flexWrap="wrap" columnGap="md">
              <Text tabular color={ink}>{job.counts.passed} passed</Text>
              <Text
                tabular
                color={job.counts.failed > 0 ? bad : quiet}
                weight={job.counts.failed > 0 ? 'semibold' : undefined}
              >
                {job.counts.failed} failed
              </Text>
              <Text tabular color={quiet}>
                {job.counts.skipped} skipped
              </Text>
            </Box>
          )}
          {squares}
          {note && (
            <Text color={quiet} size="footnote">
              {note}
            </Text>
          )}
        </Box>
      )}
      {view.otherFailures.map(failures)}
      {view.alsoRunning.length > 0 && (
        <Box flexWrap="wrap" gap="sm">
          {view.alsoRunning.map(name => stop(name, `Stop ${name}`))}
        </Box>
      )}
      {hasCharts ? (
        <Box flexDirection="column" gap="xs">
          {view.levels.map(level => (
            <Box alignItems="center" gap="sm">
              <Box width={across(NAMES - 8)} flexShrink={0} flexDirection="column">
                <Text color={quiet} size="footnote">
                  {level.label}
                </Text>
                <Text tabular weight="semibold" color={level.isHigh ? tint(e, 'warn') : ink}>
                  {level.percent}%
                </Text>
              </Box>
              <Box flexGrow={1} flexShrink={1} minWidth={0}>
                {picture(
                  $,
                  e,
                  levelChart(level.history, level.isHigh, width - NAMES),
                  `${level.label} over the last 10 minutes, now ${level.percent}%`,
                )}
              </Box>
            </Box>
          ))}
          <Box gap="sm">
            <Box width={across(NAMES - 8)} flexShrink={0} />
            <Box flexGrow={1} justifyContent="space-between">
              <Text color={quiet} size="caption">
                10 min ago
              </Text>
              <Text color={quiet} size="caption">
                now
              </Text>
            </Box>
          </Box>
        </Box>
      ) : (
        view.levels.length > 0 && (
          <Box flexDirection="column">
            {view.levels.map(level => (
              <Box alignItems="center" gap="sm">
                <Box width={12} flexShrink={0}>
                  <Text color={quiet}>{level.label}</Text>
                </Box>
                {levelLine($, e, level.percent, level.isHigh ? 'warn' : 'accent')}
                <Box width={5} flexShrink={0} justifyContent="flex-end">
                  <Text tabular color={level.isHigh ? tint(e, 'warn') : ink}>
                    {level.percent}%
                  </Text>
                </Box>
              </Box>
            ))}
          </Box>
        )
      )}
      {log && (
        <Box flexDirection="column">
          <Box justifyContent="space-between" alignItems="center">
            <Text color={quiet}>{log.title}</Text>
            {log.lines.length > log.shortCount && (
              lookButton($, e, {
                key: 'log',
                kind: 'text',
                label: isOpen ? 'Show less' : 'Show more',
                onPress: () => update($, isLogOpen, was => !was),
              })
            )}
          </Box>
          <Box mono flexDirection="column">
            {log.lines.slice(isOpen ? 0 : -log.shortCount).map(line => (
              <Text mono size="footnote" color={ink} wrap={isOpen ? 'wrap' : 'truncate-end'}>
                {line}
              </Text>
            ))}
          </Box>
        </Box>
      )}
      {view.otherJobs.length > 0 && (
        <Box flexDirection="column">
          <Text color={quiet}>Other jobs</Text>
          {view.otherJobs.map(line => (
            <Text color={ink}>{line}</Text>
          ))}
        </Box>
      )}
    </Box>
  )
}
