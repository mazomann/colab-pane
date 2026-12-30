// Colab's menus, File to Help: what each holds now, the bar, and the one that is open.
// A menu holds only what can be done at the moment, where Colab would draw it grey.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { across, down, face, isLight, lift, lookButton, svg, switchSite, tint } from './look'
import type { Icon } from './look'
import { openColab, openDesk } from './machine'
import {
  add,
  askRemove,
  askReplace,
  clearOutputs,
  exportPython,
  getNotebook,
  move,
  runAll,
  save,
  stop,
  view,
} from './notebook-actions'
import { isTurning, setConfirming } from './power'
import { getWatch, openTab } from './state'

type Pane = RenderInput<'Pane'>
type Desktop = Extract<Pane, { surface: 'desktop' }>

const NAMES = ['File', 'Edit', 'View', 'Insert', 'Runtime', 'Tools', 'Help'] as const
export type Name = (typeof NAMES)[number]
type Item = { key: string; label: string; icon: Icon; onPress: () => void | Promise<unknown> }

/** Closes at a reload, as every menu does. */
const menu = { open: null as Name | null }

const keyOf = (name: Name) => `menu:${name.toLowerCase()}`

export const isOpen = (name: Name) => menu.open === name

export function toggle($: EngineInterface, name: Name) {
  menu.open = menu.open === name ? null : name
  $.ui.invalidate('ui.render')
}

/** Any press closes the open menu, but for one on its own name, which `toggle` sees to. */
export function closeOn($: EngineInterface, pressed: string) {
  if (menu.open === null || pressed === keyOf(menu.open)) return
  menu.open = null
  $.ui.invalidate('ui.render')
}

/** What a menu holds, in its groups. */
export async function itemsOf($: EngineInterface, name: Name): Promise<Item[][]> {
  const book = await getNotebook($)
  const { machine } = await getWatch($)
  const isOn = machine !== null
  const at = book.cells.findIndex(one => one.id === view.chosen)
  const cell = book.cells[at]
  const isRunning = book.cells.some(one => one.state === 'running' || one.state === 'queued')
  const item = (key: string, label: string, icon: Icon, onPress: Item['onPress']): Item => ({
    key,
    label,
    icon,
    onPress,
  })
  /** What changes or runs cells shows them too, from whichever tab it was pressed. */
  const inBook = (work: () => Promise<unknown> | void) => async () => {
    await openTab($, 'notebook')
    await work()
  }
  const ask = (what: 'restart' | 'stop') => () => (isTurning() ? undefined : setConfirming($, what))
  const groups: Record<Name, (Item | false | undefined)[][]> = {
    File: [
      [
        item('notebook-new', 'New notebook', 'file', inBook(() => askReplace($, 'new'))),
        item('notebook-open', 'Open notebook', 'folder', inBook(() => askReplace($, 'open'))),
      ],
      [item('notebook-save', 'Save', 'save', () => save($, false))],
      [
        item('notebook-save-as', 'Download .ipynb', 'download', () => save($, true)),
        item('notebook-export', 'Download .py', 'download', () => exportPython($)),
        isOn && item('menu-colab', 'Open in Colab', 'link', () => void openColab($)),
      ],
    ],
    Edit: [
      [
        cell && at > 0 && item('menu-up', 'Move cell up', 'up', inBook(() => move($, cell.id, -1))),
        cell &&
          at < book.cells.length - 1 &&
          item('menu-down', 'Move cell down', 'down', inBook(() => move($, cell.id, 1))),
        cell &&
          cell.state !== 'running' &&
          item('menu-delete', 'Delete cell', 'delete', inBook(() => askRemove($, cell))),
      ],
      [item('notebook-clear', 'Clear all outputs', 'close', inBook(() => clearOutputs($)))],
    ],
    View: [
      [
        item('menu-notebook', 'Notebook', 'list', () => openTab($, 'notebook')),
        item('menu-monitor', 'Machine monitor', 'chart', () => openTab($, 'now')),
        item('menu-files', 'Files', 'folder', () => openTab($, 'files')),
      ],
    ],
    Insert: [
      [
        item('menu-code', 'Code cell', 'code', inBook(() => add($, view.chosen, 'code'))),
        item('menu-text', 'Text cell', 'text', inBook(() => add($, view.chosen, 'markdown'))),
      ],
    ],
    Runtime: [
      [
        item('menu-run', 'Run all', 'runAll', inBook(() => runAll($))),
        isRunning && item('menu-interrupt', 'Interrupt execution', 'stop', () => stop($)),
      ],
      [
        isOn &&
          item('menu-restart', 'Restart session', 'refresh', ask('restart')),
        item('menu-type', 'Change runtime type', 'chip', () => openDesk($, 'type')),
      ],
      [
        isOn &&
          item('stop', 'Disconnect and delete runtime', 'power', ask('stop')),
      ],
    ],
    Tools: [
      [
        item('menu-terminal', 'Terminal', 'terminal', () => openTab($, 'terminal')),
        item('menu-packages', 'Packages', 'box', () => openDesk($, 'packages')),
        item('menu-variables', 'Variables', 'braces', () => openDesk($, 'variables')),
      ],
      [
        item('menu-site', `Site theme: ${isLight() ? 'light' : 'dark'}`, 'theme', () =>
          switchSite($),
        ),
      ],
    ],
    Help: [
      [item('menu-help', 'Enter runs a cell, Shift+Enter adds a line', 'play', () => {})],
    ],
  }

  return groups[name].map(group => group.filter(one => !!one)).filter(group => group.length > 0)
}

const PANEL = { padding: 8, rule: 13, row: 32, shade: 6 }

/** The names in a row, and how far each stands from the first, for the panel under it. */
export function drawBar($: EngineInterface, e: Desktop) {
  const { Box } = $.ui.resolve(e)
  const at: Partial<Record<Name, number>> = {}
  let x = 0
  for (const name of NAMES) {
    at[name] = x
    x += face('menu', { text: name }).width
  }

  return {
    at,
    bar: (
      <Box>
        {NAMES.map(name =>
          lookButton($, e, {
            key: keyOf(name),
            kind: 'menu',
            label: name,
            state: isOpen(name) ? 'open' : 'idle',
            onPress: () => toggle($, name),
          }),
        )}
      </Box>
    ),
  }
}

/** The open menu, over the page: draw it last, from the top left of its name at `left` and `top`. */
export async function drawOpen(
  $: EngineInterface,
  e: Desktop,
  { at, left, top, room }: { at: Partial<Record<Name, number>>; left: number; top: number; room: number },
): Promise<RenderElement | null> {
  const name = menu.open
  if (name === null) return null
  const { Box, Svg } = $.ui.resolve(e)
  const groups = await itemsOf($, name)
  const needed = groups.flat().map(({ label, icon }) => face('item', { text: label, icon }).width)
  const width = Math.max(200, ...needed.map(one => one + 10))
  const height =
    groups.flat().length * PANEL.row + (groups.length - 1) * PANEL.rule + 2 * PANEL.padding
  const { shade } = PANEL
  // A soft shadow in three steps, since a menu may lie on its own color.
  const back = [1, 2, 3]
    .map(step => {
      const out = shade - 2 * step + 2

      return `<rect x="${shade - out}" y="${shade - out + 2}" width="${width + 2 * out}" height="${height + 2 * out}" rx="${8 + out}" opacity="${isLight() ? 0.04 : 0.1}"/>`
    })
    .join('')
  const drawn = svg(
    width + 2 * shade,
    height + 2 * shade + 2,
    `${back}<rect class="f-menu" x="${shade}" y="${shade}" width="${width}" height="${height}" rx="8"/>`,
  )
  const x = Math.max(0, Math.min(left + (at[name] ?? 0), room - width))

  return (
    <Box
      position="absolute"
      top={down(top)}
      left={across(x)}
      width={across(width)}
      flexDirection="column"
      paddingY={down(PANEL.padding)}
    >
      <Box position="absolute" top={-down(shade)} left={-across(shade)}>
        <Svg {...drawn} alt="" />
      </Box>
      <Box position="relative" flexDirection="column">
        {lift($, e)}
        {groups.map((group, index) => (
          <Box flexDirection="column">
            {index > 0 && (
              <Box marginY={down((PANEL.rule - 1) / 2)} height={down(1)} backgroundColor={tint(e, 'line')} />
            )}
            {group.map(({ key, label, icon, onPress }) =>
              lookButton($, e, { key, kind: 'item', label, icon, width, onPress }),
            )}
          </Box>
        ))}
      </Box>
    </Box>
  )
}
