// The Machine tab: its type, Python on it, its packages and variables, Drive, and the way to Colab.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { cliPath, colab, isDone, pickSave } from './core'
import { claim, release } from './kernel'
import { ask } from './link'
import { down, lookButton, tint } from './look'
import type { Icon } from './look'
import { hasMemory, typeName, TYPES } from './model'
import { cleanLines, parsePackages, parseVariables } from './parse'
import type { Detailed, Variable } from './parse'
import { ground, hairline, titleRow } from './parts'
import { isGoing, isTurning, run, setConfirming, startMachine } from './power'
import type { End } from './power'
import { prices } from './poll'
import { changeControls, getControls, getWatch, openTab } from './state'
import { headerOf, priceLine } from './words'

const ROWS = 40
const MOUNT_TRIES_MS = 300_000
const FIRST_WAIT_MS = 20_000
const NEXT_WAIT_MS = 10_000

type Desk = {
  /** The machine all of this was read from. */
  machine: string | null
  typed: string
  output: string[]
  packages: { name: string; version: string }[] | null
  filter: string
  variables: { rows: Variable[]; more: number } | null
  /** Google's page to let this machine see the person's Drive. */
  link: string | null
}

type Part = 'type' | 'packages' | 'variables'
const EMPTY: Desk = {
  machine: null,
  typed: '',
  output: [],
  packages: null,
  filter: '',
  variables: null,
  link: null,
}

/** Lives as long as the work it tells of: a reload of the mod ends both. */
let desk = EMPTY
/** The part a menu asked for, which then stands first. */
let first: Part = 'type'

function set($: EngineInterface, change: Partial<Desk>) {
  desk = { ...desk, ...change }
  $.ui.invalidate('ui.render')
}

const NO_ANSWER: End = { isOk: false, note: 'The machine did not answer. Try again.' }

/** Runs a button's work on the machine that is on, and drops what was read from an older one. */
function onMachine(
  $: EngineInterface,
  key: string,
  label: string,
  work: (machine: string) => Promise<End>,
) {
  return run($, key, label, async () => {
    const machine = (await getWatch($)).machine?.name
    if (!machine) return { isOk: false, note: 'No machine is on. Start one first.' }
    if (desk.machine !== machine) set($, { ...EMPTY, typed: desk.typed, machine })

    return work(machine)
  })
}

async function loadPackages($: EngineInterface, machine: string): Promise<End> {
  const reply = await ask(
    $,
    machine,
    {
      do: 'shell',
      command: 'python3 -m pip list --format=json --disable-pip-version-check 2>/dev/null',
      cwd: '/content',
    },
    { timeoutMs: 60_000 },
  )
  const packages = reply && parsePackages(reply.output ?? '')
  if (!packages) return NO_ANSWER
  set($, { packages })

  return { isOk: true, note: `${packages.length} packages are installed` }
}

const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`

function install($: EngineInterface, typed: string) {
  const names = typed.trim().split(/\s+/).filter(Boolean)

  return onMachine($, 'install', `Installing ${names.join(' ').slice(0, 60) || 'packages'}`, async machine => {
    if (names.length === 0) return { isOk: false, note: 'Type a package name first.' }
    set($, { output: [] })
    const packages = names.map(quoted).join(' ')
    const reply = await ask(
      $,
      machine,
      {
        do: 'shell',
        // What `colab install` runs, but its output comes as it is written and its failure is told.
        command: `uv pip install --system ${packages} || python3 -m pip install ${packages}`,
        cwd: '/content',
      },
      {
        timeoutMs: 600_000,
        onPart: async part => set($, { output: cleanLines(part.output ?? '', 12) }),
      },
    )
    if (!reply) return NO_ANSWER
    if (reply.exitCode !== 0) {
      return { isOk: false, note: 'It was not installed. The last lines below say why.' }
    }
    set($, { typed: desk.typed === typed ? '' : desk.typed, output: [] })
    if (desk.packages) await loadPackages($, machine)

    return { isOk: true, note: `Installed ${names.join(' ').slice(0, 60)}` }
  })
}

/** Opens the Machine tab at one of its parts, the variables with what they are now. */
export async function openDesk($: EngineInterface, part: Part) {
  first = part
  await openTab($, 'machine')
  const { machine, cli } = await getWatch($)
  if (part === 'variables' && machine && !machine.isBusy && cli === 'ok') void showVariables($)
}

function showVariables($: EngineInterface) {
  return onMachine($, 'variables', 'Reading the variables', async machine => {
    const file = `${$.plugin.root}/remote/variables.py`
    if (!(await claim($))) {
      return { isOk: false, note: 'Python is running something. Try again when it is free.' }
    }
    const args = ['exec', '-s', machine, '-f', file, '--timeout', '30']
    const ran = await colab($, args, 60_000).finally(release)
    const variables = isDone(ran) ? parseVariables(ran.output) : null
    if (!variables) return { isOk: false, note: 'Python did not answer. Try again when it is free.' }
    set($, { variables })

    return { isOk: true, note: null }
  })
}

/** Runs the mount once. Its own test of the sign-in is the only one there is, so it is run again until it passes. */
async function tryMount($: EngineInterface, machine: string, waitMs: number) {
  const cli = await cliPath($)
  // Keeps the command from opening the page by itself each time: the person presses the link.
  const python = cli.replace('/.local/bin/colab.exe', '/AppData/Roaming/uv/tools/google-colab-cli/Scripts/python.exe')
  const { token } = await $.process.open({
    argv: [cli, 'drivemount', '-s', machine],
    env: { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', BROWSER: `"${python}" -c pass %s` },
  })
  let output = ''
  let isAsked = false
  try {
    for (;;) {
      const piece = await $.process.read({ token })
      if ('exit' in piece) break
      if ('text' in piece) output += piece.text
      const link = /(https:\/\/accounts\.google\.com\/\S+)\s/.exec(output)
      if (link && !isAsked) {
        isAsked = true
        set($, { link: link[1]! })
        await $.clock.sleep(waitMs)
        await $.process.send({ token, text: '\n' })
      }
    }
  } finally {
    await $.process.close({ token }).catch(() => undefined)
  }

  return { isMounted: /(?:Mounted at|already mounted)/.test(output), isAsked }
}

function mountDrive($: EngineInterface) {
  return onMachine($, 'drive', 'Mounting your Drive', async machine => {
    const startedAt = await $.clock.now()
    try {
      for (let wait = FIRST_WAIT_MS; ; wait = NEXT_WAIT_MS) {
        const { isMounted, isAsked } = await tryMount($, machine, wait)
        if (isMounted) return { isOk: true, note: 'Your Drive is in /content/drive' }
        if (!isAsked) return { isOk: false, note: 'Drive did not mount. Try again.' }
        if ((await $.clock.now()) - startedAt > MOUNT_TRIES_MS) {
          return { isOk: false, note: 'Google has not let it in yet. Press Mount Drive to try again.' }
        }
      }
    } finally {
      set($, { link: null })
    }
  })
}

function saveSession($: EngineInterface) {
  return onMachine($, 'save-session', 'Saving the session', async machine => {
    const path = await pickSave(
      $,
      'Notebook (*.ipynb)|*.ipynb|Markdown (*.md)|*.md|Text (*.txt)|*.txt',
      `${machine}.ipynb`,
    )
    if (path === undefined) return { isOk: true, note: 'Nothing was saved' }
    const ran = await colab($, ['log', '-s', machine, '-o', path])
    if (typeof ran === 'object' && ran.output.includes('No history found')) {
      return { isOk: false, note: 'Nothing has run yet, so there is nothing to save.' }
    }

    return isDone(ran)
      ? { isOk: true, note: `Saved ${path.split(/[\\/]/).at(-1)}` }
      : { isOk: false, note: 'It was not saved. Pick another place and try again.' }
  })
}

export function openColab($: EngineInterface) {
  return onMachine($, 'open', "Opening Colab's page", async machine =>
    isDone(await colab($, ['url', '-s', machine, '--open']))
      ? { isOk: true, note: 'Opened in your browser' }
      : { isOk: false, note: 'It did not open. Try again.' },
  )
}

function buyUnits($: EngineInterface) {
  return run($, 'pay', "Opening Colab's price page", async () =>
    isDone(await colab($, ['pay']))
      ? { isOk: true, note: 'Opened in your browser' }
      : { isOk: false, note: 'It did not open. Try again.' },
  )
}

/** The machine-type picker. */
async function drawPicker($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const { Box, Select, Text } = $.ui.resolve(e)
  const isDesktop = e.surface === 'desktop'
  const { pick, isHighMemory } = await getControls($)

  return (
    <Box flexWrap="wrap" alignItems="center" gap="sm">
      {isDesktop && <Text color={tint(e, 'quiet')}>Type</Text>}
      {ground($, e, (
        <Select
          key="type"
          {...(isDesktop ? {} : { label: 'Type' })}
          value={pick}
          options={TYPES.map(({ value }) => ({ value, label: typeName(value, false) }))}
          onSelect={value =>
            void changeControls($, one => ({
              ...one,
              pick: value,
              isHighMemory: one.isHighMemory && hasMemory(value),
              confirming: null,
            }))
          }
        />
      ))}
      {hasMemory(pick) &&
        lookButton($, e, {
          key: 'memory',
          kind: 'outline',
          icon: isHighMemory ? 'check' : 'add',
          label: `More memory: ${isHighMemory ? 'on' : 'off'}`,
          text: 'More memory',
          onPress: () =>
            changeControls($, one => ({
              ...one,
              isHighMemory: !one.isHighMemory,
              confirming: null,
            })),
        })}
    </Box>
  )
}

export async function drawMachine($: EngineInterface, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const { Box, Input, Link, Text } = $.ui.resolve(e)
  const watch = await getWatch($)
  const { machine, cli } = watch
  // status.json carries the cores; the shared type does not name them.
  const reading = watch.reading as Detailed | null
  const ink = tint(e, 'text')
  const quiet = tint(e, 'quiet')

  const button = (key: string, icon: Icon, label: string, onPress: () => void) =>
    lookButton($, e, {
      key,
      kind: 'outline',
      icon,
      label: isGoing(key) ? `${label}...` : label,
      state: isGoing(key) ? 'running' : 'idle',
      onPress,
    })
  const buy = button('pay', 'add', 'Buy units', () => void buyUnits($))
  if (machine === null || cli !== 'ok') return drawOff($, e, buy)

  const mine = desk.machine === machine.name ? desk : { ...EMPTY, typed: desk.typed }
  const isBusy = machine.isBusy || isGoing('drive')
  const gb = (mb: number) => `${(mb / 1024).toFixed(mb < 10_240 ? 1 : 0)} GB`
  const details: [string, string][] = reading
    ? [
        ['GPU', reading.gpu?.name ?? 'None'],
        ...(reading.gpu
          ? [['GPU memory', `${gb(reading.gpu.mem_used_mb)} of ${gb(reading.gpu.mem_total_mb)}`] as [string, string]]
          : []),
        ...(reading.cpu.cores > 0 ? [['Cores', String(reading.cpu.cores)] as [string, string]] : []),
        ['Memory', `${gb(reading.ram.used_mb)} of ${gb(reading.ram.total_mb)}`],
        ['Disk', `${reading.disk.used_gb} of ${reading.disk.total_gb} GB`],
      ]
    : []
  const filter = mine.filter.trim().toLowerCase()
  const found = (mine.packages ?? []).filter(one => one.name.toLowerCase().includes(filter))
  const row = (name: string, value: string) => (
    <Box
      justifyContent="space-between"
      alignItems="center"
      gap="sm"
      minHeight={e.surface === 'desktop' ? down(26) : 1}
    >
      <Text color={quiet} wrap="truncate-end">
        {name}
      </Text>
      <Text tabular color={ink}>
        {value}
      </Text>
    </Box>
  )
  const line = headerOf(watch, await $.clock.now()).machine

  const type = (
    <Box flexDirection="column" gap="sm">
      {titleRow(
        $,
        e,
        'Runtime',
        lookButton($, e, {
          key: 'stop-here',
          kind: 'text',
          label: isGoing('stop') ? 'Stopping...' : 'Stop machine',
          state: isTurning() ? 'running' : 'idle',
          onPress: async () => {
            if (!isTurning()) await setConfirming($, 'stop')
          },
        }),
      )}
      {line && (
        <Text color={quiet}>{[line.line, line.cost, line.others].filter(Boolean).join('. ')}</Text>
      )}
      <Box flexDirection="column">
        {details.length === 0 && <Text color={quiet}>Waiting for its first numbers.</Text>}
        {details.map(([name, value]) => row(name, value))}
      </Box>
      {await drawPicker($, e)}
      <Box flexWrap="wrap" gap="sm">
        {button('change', 'chip', 'Change type', () => {
          if (!isTurning()) void setConfirming($, 'change')
        })}
        {button('restart', 'refresh', 'Restart', () => {
          if (!isTurning()) void setConfirming($, 'restart')
        })}
      </Box>
    </Box>
  )

  const packages = (
    <Box flexDirection="column" gap="sm">
      {titleRow($, e, 'Packages')}
      {ground($, e, (
        <Input
          key="install-name"
          placeholder="numpy pandas==2.2"
          submitLabel="install"
          value={desk.typed}
          onInput={value => {
            desk = { ...desk, typed: value }
          }}
          onSubmit={value => void install($, value)}
        />
      ))}
      <Box flexWrap="wrap" alignItems="center" gap="sm">
        {lookButton($, e, {
          key: 'install',
          kind: 'pill',
          label: isGoing('install') ? 'Installing...' : 'Install packages',
          text: isGoing('install') ? 'Installing...' : 'Install',
          state: isGoing('install') ? 'running' : 'idle',
          onPress: () => void install($, desk.typed),
        })}
        {button('packages', 'list', mine.packages ? 'Refresh list' : 'Show installed', () => {
          void onMachine($, 'packages', 'Reading the packages', name => loadPackages($, name))
        })}
      </Box>
      {mine.output.length > 0 && (
        <Box mono flexDirection="column">
          {mine.output.map(one => (
            <Text mono size="footnote" color={ink}>
              {one}
            </Text>
          ))}
        </Box>
      )}
      {mine.packages && ground($, e, (
        <Input
          key="filter"
          placeholder="Filter by name"
          submitLabel="filter"
          value={mine.filter}
          onInput={value => set($, { filter: value })}
          onSubmit={value => set($, { filter: value })}
        />
      ))}
      <Box flexDirection="column">{found.slice(0, ROWS).map(one => row(one.name, one.version))}</Box>
      {found.length > ROWS && (
        <Text color={quiet}>and {found.length - ROWS} more, filter to find one</Text>
      )}
      {mine.packages && found.length === 0 && (
        <Text color={quiet}>No installed package has that name.</Text>
      )}
    </Box>
  )

  const variables = (
    <Box flexDirection="column" gap="sm">
      {titleRow($, e, 'Variables')}
      {isBusy && !isGoing('variables') ? (
        <Text color={quiet}>Python is busy. They can be read when it is free.</Text>
      ) : (
        <Box>
          {button('variables', 'braces', mine.variables ? 'Refresh variables' : 'Show variables', () => {
            void showVariables($)
          })}
        </Box>
      )}
      {mine.variables?.rows.length === 0 && (
        <Text color={quiet}>Python holds no variables yet.</Text>
      )}
      {mine.variables?.rows.map(one => (
        <Box flexDirection="column">
          <Box justifyContent="space-between" gap="sm">
            <Text mono weight="semibold" color={ink} wrap="truncate-end">
              {one.name}
            </Text>
            <Text color={quiet}>{one.size ? `${one.type}, ${one.size}` : one.type}</Text>
          </Box>
          <Text mono size="footnote" color={quiet} wrap="truncate-end" maxLines={1}>
            {one.value}
          </Text>
        </Box>
      ))}
      {mine.variables && mine.variables.more > 0 && (
        <Text color={quiet}>and {mine.variables.more} more</Text>
      )}
    </Box>
  )

  const colab = (
    <Box flexDirection="column" gap="sm">
      {titleRow($, e, 'Drive and Colab')}
      {mine.link && (
        <Box flexDirection="column">
          <Link href={mine.link} label="Sign in to Google Drive" />
          <Text color={quiet}>
            Let this machine in on that page. It then finishes here by itself.
          </Text>
        </Box>
      )}
      <Box flexWrap="wrap" gap="sm">
        {button('drive', 'drive', 'Mount Drive', () => void mountDrive($))}
        {button('save-session', 'save', 'Save session', () => void saveSession($))}
        {button('open', 'link', 'Open in Colab', () => void openColab($))}
        {buy}
      </Box>
      <Text color={quiet}>
        Sharing, comments, version history, secrets and Gemini are only on Colab's own page.
      </Text>
    </Box>
  )

  const parts: Record<Part, RenderElement> = { type, packages, variables }
  const rest = (['type', 'packages', 'variables'] as const).filter(one => one !== first)

  return (
    <Box flexDirection="column" gap="md">
      {parts[first]}
      {rest.map(one => (
        <Box flexDirection="column" gap="md">
          {hairline($, e)}
          {parts[one]}
        </Box>
      ))}
      {hairline($, e)}
      {colab}
    </Box>
  )
}

/** The tab with no machine on: why, which type to start, and what it cost last time. */
async function drawOff(
  $: EngineInterface,
  e: RenderInput<'Pane'>,
  buy: RenderElement,
): Promise<RenderElement> {
  const { Box, Text } = $.ui.resolve(e)
  const { headline, detail, left, canStart } = headerOf(await getWatch($), await $.clock.now())
  const { pick, isHighMemory } = await getControls($)
  const type = typeName(pick, isHighMemory)
  const facts = [
    left,
    canStart && priceLine(type, (await prices($))[type]),
    'Its packages, variables and Drive show here when a machine is on.',
  ].filter(Boolean)

  return (
    <Box flexDirection="column" gap="sm">
      {titleRow($, e, 'Runtime')}
      {headline && (
        <Text size="heading" weight="regular" color={tint(e, 'text')}>
          {headline.text}
        </Text>
      )}
      {detail && <Text color={tint(e, 'text')}>{detail}</Text>}
      {canStart && (await drawPicker($, e))}
      {facts.map(fact => (
        <Text color={tint(e, 'quiet')}>{fact}</Text>
      ))}
      <Box flexWrap="wrap" alignItems="center" gap="sm">
        {canStart &&
          lookButton($, e, {
            key: 'start-here',
            kind: 'pill',
            label: isTurning() ? 'Starting...' : 'Start machine',
            state: isTurning() ? 'running' : 'idle',
            onPress: () => void startMachine($),
          })}
        {buy}
      </Box>
    </Box>
  )
}
