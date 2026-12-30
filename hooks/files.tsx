// The Files tab: Colab's file panel, its icon row, its tree and its disk line.
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import {
  askDelete,
  download,
  enter,
  leave,
  makeFolder,
  now,
  openFile,
  PAGE,
  pressRefresh,
  remove,
  save,
  seen,
  set,
  type,
  upload,
} from './files-actions'
import type { Question } from './files-actions'
import {
  ageText,
  canEdit,
  crumbs,
  DRIVE,
  EDIT_MAX,
  goOn,
  isDeletable,
  join,
  nameOf,
  pngSize,
  shorten,
  shown,
  sizeText,
} from './files-model'
import { diskLine } from './charts'
import { across, down, lookButton, svg, svgIcon, tabWidth, tint } from './look'
import type { Icon } from './look'
import { ground, hairline, question as drawDialog, titleRow } from './parts'
import type { Files, Reading, RemoteFile } from '../types'

export { startFiles } from './files-actions'

type Pane = RenderInput<'Pane'>
type Open = NonNullable<Files['open']>

const CODE_MAX = 80_000

/** Columns a picture may take: the desktop's sheet is narrower than its pane. */
const columnsOf = (e: Pane) =>
  e.surface === 'desktop' ? Math.floor(across(tabWidth(e))) : e.props.bodyColumns - 4

/** The last picture read: a redraw every second should not read it from the disk again. */
let picture = { path: '', png: '', width: 1, height: 1 }

export async function drawFiles($: EngineInterface, e: Pane): Promise<RenderElement> {
  const { Box, Button, Input, Text } = $.ui.resolve(e)
  const { machine, reading, movedAt, files } = await seen($)
  const { folder, entries, open, deleting, note } = files
  const nowMs = await $.clock.now()
  const isDesktop = e.surface === 'desktop'
  const columns = isDesktop ? Math.floor(across(tabWidth(e))) : e.props.bodyColumns
  const quiet = tint(e, 'quiet')

  if (!machine && !open?.isDirty) {
    return (
      <Box flexDirection="column" gap="sm">
        {isDesktop && titleRow($, e, 'Files')}
        <Text color={quiet}>Start a machine to see its files.</Text>
      </Box>
    )
  }

  const tool = (key: string, icon: Icon, label: string, onPress: () => void) =>
    lookButton($, e, {
      key,
      kind: 'round',
      size: 32,
      icon,
      label: now.going.has(key) ? `${label}...` : label,
      state: now.going.has(key) ? 'running' : 'idle',
      onPress,
    })

  // The first icon and the first name stand under the title's first letter.
  const tools = (
    <Box flexWrap="wrap" gap="xs" marginLeft={isDesktop ? -across(6) : undefined}>
      {tool('upload', 'upload', 'Upload', () => goOn(upload($)))}
      {lookButton($, e, {
        key: 'refresh',
        kind: 'round',
        size: 32,
        icon: 'refresh',
        label: now.loading === folder ? 'Refresh...' : 'Refresh',
        state: now.loading === folder ? 'running' : 'idle',
        onPress: () => goOn(pressRefresh($)),
      })}
      {now.hasDrive && tool('drive', 'drive', 'Go to Drive', () => goOn(enter($, DRIVE)))}
      {tool('mkdir', 'newFolder', 'New folder', () => set($, { isNaming: !now.isNaming }))}
    </Box>
  )

  const crumb = (to: string, label: string) => {
    const key = `to:${to}`
    const onPress = () => goOn(enter($, to))
    if (isDesktop) {
      const paint = to === folder ? 'text' : 'quiet'

      return lookButton($, e, { key, kind: 'menu', label, paint, onPress })
    }

    return <Button key={key} plain dimColor={to !== folder} label={label} onPress={onPress} />
  }

  const path = (
    <Box flexWrap="wrap" alignItems="center" marginLeft={isDesktop ? -across(8) : undefined}>
      {crumbs(folder).map((part, at) => (
        <Box alignItems="center">
          {at > 1 && <Text color={quiet}>/</Text>}
          {crumb(
            part.path,
            `${shorten(part.label, 24)}${now.loading === part.path && part.path !== folder ? '...' : ''}`,
          )}
        </Box>
      ))}
    </Box>
  )

  const naming = now.isNaming && ground($, e, (
    <Input
      key="folder-name"
      label="New folder"
      placeholder="Name"
      submitLabel={now.going.has('mkdir') ? 'making it' : 'make it'}
      autoFocus
      onSubmit={name => goOn(makeFolder($, name))}
    />
  ))

  const list = entries && (
    <Box flexDirection="column">
      {entries.length === 0 && <Text color={quiet}>This folder is empty.</Text>}
      {entries.slice(0, now.room).map(entry => {
        const clock = reading && movedAt ? reading.t + (nowMs - movedAt) / 1000 : nowMs / 1000

        return drawEntry($, e, { entry, path: join(folder, entry.name), clock, columns, deleting })
      })}
      {entries.length > now.room && (
        <Box alignItems="center" gap="sm">
          <Text color={quiet}>and {entries.length - now.room} more</Text>
          {lookButton($, e, {
            key: 'more-rows',
            kind: 'text',
            label: 'Show more',
            onPress: () => set($, { room: now.room + PAGE }),
          })}
        </Box>
      )}
    </Box>
  )

  const waiting = !entries && !note && (
    <Text color={quiet}>
      {now.loading || reading
        ? 'Loading the files...'
        : 'Connecting to the machine to show its files.'}
    </Text>
  )

  return (
    <Box flexDirection="column" gap="sm">
      {isDesktop && titleRow($, e, 'Files')}
      {machine && !open && tools}
      {now.progress && <Text tabular color={tint(e, 'text')}>{now.progress}</Text>}
      {machine && path}
      {!open && naming}
      {now.question && drawQuestion($, e, now.question)}
      {note && <Text color={tint(e, 'badText')}>{note}</Text>}
      {open ? (
        await drawOpen($, e, open, entries)
      ) : (
        <Box
          flexDirection="column"
          borderStyle={isDesktop ? undefined : 'round'}
          borderColor={isDesktop ? undefined : tint(e, 'line')}
          paddingX={isDesktop ? undefined : 'sm'}
        >
          {waiting}
          {list}
        </Box>
      )}
      {!open && reading && hairline($, e)}
      {!open && reading && drawDisk($, e, reading.disk)}
    </Box>
  )
}

function drawQuestion($: EngineInterface, e: Pane, question: Question, goingLabel?: string) {
  const last = question.choices.length - 1

  return drawDialog(
    $,
    e,
    {
      ...question,
      choices: question.choices.map(({ key, label, run }, at) => ({
        key,
        label: at === last ? (goingLabel ?? label) : label,
        isGoing: at === last && goingLabel !== undefined,
        onPress: run,
      })),
    },
    { width: tabWidth(e), isInline: true },
  )
}

type Row = {
  entry: RemoteFile
  path: string
  clock: number
  columns: number
  deleting: string | null
}

function drawEntry($: EngineInterface, e: Pane, row: Row) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const { entry, path, clock, columns, deleting } = row
  const isGoing = now.loading === path || now.going.has(`open:${path}`)
  const name = shorten(entry.name, Math.max(12, columns - 25))
  const isMenuOpen = now.menu === path
  const press = () => goOn(entry.isFolder ? enter($, path) : openFile($, path, entry.size))
  const more = lookButton($, e, {
    key: `more:${path}`,
    kind: 'round',
    size: 24,
    icon: 'more',
    label: 'More',
    state: isMenuOpen ? 'open' : 'idle',
    onPress: () => set($, { menu: isMenuOpen ? null : path }),
  })
  const hasMenu = !entry.isFolder || isDeletable(path)
  const isDeleting = now.going.has(`delete:${path}`)

  return (
    <Box flexDirection="column">
      <Box
        key={`row:${path}`}
        alignItems="center"
        minHeight={e.surface === 'desktop' ? down(32) : 1}
        hover={{ backgroundColor: tint(e, 'hover') }}
      >
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          {e.surface === 'desktop' ? (
            drawName($, e, { key: `item:${path}`, name, entry, isGoing, press })
          ) : (
            <Button
              key={`item:${path}`}
              plain
              dimColor={isGoing}
              label={`${name}${entry.isFolder ? '/' : ''}${isGoing ? '...' : ''}`}
              onPress={press}
            />
          )}
        </Box>
        <Box width={8} flexShrink={0} justifyContent="flex-end">
          <Text color={tint(e, 'quiet')} tabular size="footnote">
            {entry.isFolder ? '' : sizeText(entry.size)}
          </Text>
        </Box>
        <Box width={7} flexShrink={0} justifyContent="flex-end">
          <Text color={tint(e, 'quiet')} tabular size="footnote">
            {ageText(entry.changed, clock)}
          </Text>
        </Box>
        <Box width={e.surface === 'desktop' ? 4 : 9} flexShrink={0} justifyContent="flex-end">
          {hasMenu &&
            (e.surface === 'desktop' && !isMenuOpen ? (
              <Box display="none" hover={{ display: 'flex' }}>
                {more}
              </Box>
            ) : (
              more
            ))}
        </Box>
      </Box>
      {isMenuOpen && deleting !== path && (
        <Box justifyContent="flex-end" gap="sm">
          {!entry.isFolder &&
            lookButton($, e, {
              key: `download:${path}`,
              kind: 'quiet',
              icon: 'download',
              label: now.going.has(`download:${path}`) ? 'Downloading...' : 'Download',
              state: now.going.has(`download:${path}`) ? 'running' : 'idle',
              onPress: () => goOn(download($, path)),
            })}
          {isDeletable(path) &&
            lookButton($, e, {
              key: `delete:${path}`,
              kind: 'quiet',
              icon: 'delete',
              label: 'Delete',
              onPress: () => goOn(askDelete($, path)),
            })}
        </Box>
      )}
      {deleting === path &&
        drawQuestion(
          $,
          e,
          {
            title: `Delete ${name}?`,
            text: entry.isFolder
              ? 'Everything in this folder is deleted from the machine.'
              : 'It is deleted from the machine.',
            choices: [
              { key: `keep:${path}`, label: 'Keep it', run: () => goOn(askDelete($, null)) },
              { key: `delete-now:${path}`, label: 'Delete it', run: () => goOn(remove($, path)) },
            ],
          },
          isDeleting ? 'Deleting...' : undefined,
        )}
    </Box>
  )
}

type Name = { key: string; name: string; entry: RemoteFile; isGoing: boolean; press: () => void }

function drawName($: EngineInterface, e: Extract<Pane, { surface: 'desktop' }>, row: Name) {
  const { Box, Button, Svg, Text } = $.ui.resolve(e)
  const { key, name, entry, isGoing, press } = row
  const glyph = svg(
    18,
    18,
    svgIcon(entry.isFolder ? 'folder' : 'file', { x: 0, y: 0, paint: 'quiet' }),
  )

  return (
    <Button key={key} plain label={`${entry.isFolder ? 'Folder' : 'File'} ${name}`} onPress={press}>
      <Box alignItems="center" gap="sm">
        <Svg {...glyph} alt={entry.isFolder ? 'Folder' : 'File'} />
        <Text wrap="truncate-end" color={tint(e, isGoing ? 'quiet' : 'text')}>
          {name}
          {isGoing ? '...' : ''}
        </Text>
      </Box>
    </Button>
  )
}

async function drawOpen($: EngineInterface, e: Pane, open: Open, entries: RemoteFile[] | null) {
  const { Box, Text } = $.ui.resolve(e)
  const name = nameOf(open.path)
  const isGoing = now.going.has(`download:${open.path}`)
  const isKnown = open.text !== null || open.image !== null
  const getIt = {
    key: `download:${open.path}`,
    icon: 'download',
    label: isGoing ? 'Downloading...' : 'Download',
    state: isGoing ? 'running' : 'idle',
    onPress: () => goOn(download($, open.path)),
  } as const

  return (
    <Box
      flexDirection="column"
      gap="sm"
      borderStyle={e.surface === 'desktop' ? undefined : 'round'}
      borderColor={e.surface === 'desktop' ? undefined : tint(e, 'line')}
    >
      <Box alignItems="center" justifyContent="space-between" gap="sm">
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          <Text size="heading" weight="regular" color={tint(e, 'text')} wrap="truncate-end">
            {shorten(name, Math.max(12, e.props.bodyColumns - 26))}
          </Text>
        </Box>
        <Box flexShrink={0} gap="xs">
          {isKnown && lookButton($, e, { ...getIt, kind: 'round', size: 32 })}
          {lookButton($, e, {
            key: 'close',
            kind: 'round',
            size: 32,
            icon: 'close',
            label: 'Close',
            onPress: () => goOn(leave($)),
          })}
        </Box>
      </Box>
      {open.image !== null && (await drawPicture($, e, open.image, name))}
      {open.text !== null && drawText($, e, open, open.text)}
      {!isKnown && (
        <Box flexDirection="column" gap="sm" alignItems="flex-start">
          <Text color={tint(e, 'text')}>
            {sizeText(entries?.find(one => one.name === name)?.size ?? null) || 'Size unknown'}. The
            pane opens pictures, and text up to 200 KB. Download it to open it on this PC.
          </Text>
          {lookButton($, e, { ...getIt, kind: 'pill' })}
        </Box>
      )}
    </Box>
  )
}

function drawText($: EngineInterface, e: Pane, open: Open, text: string) {
  const { Box, Code, Input, Text } = $.ui.resolve(e)
  const plain = shown(text)
  if (!open.isDirty && !canEdit(text)) {
    const isCut = plain.length > CODE_MAX
    const why = text.length > EDIT_MAX ? 'It is too long' : 'It has marks the editor would change'

    return (
      <Box flexDirection="column">
        <Text color={tint(e, 'quiet')}>
          {why}, so it is only shown here{isCut ? ', and only its start' : ''}.
        </Text>
        <Code
          source={plain.slice(0, CODE_MAX).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '?')}
          path={nameOf(open.path)}
          startLine={1}
        />
      </Box>
    )
  }
  const isSaving = now.going.has('save')
  const store = () => goOn(save($))

  return (
    <Box flexDirection="column" gap="sm">
      {ground($, e, (
        <Input
          key={`text:${open.path}`}
          value={plain}
          rows={Math.min(24, Math.max(8, plain.split('\n').length + 1))}
          submitLabel="save"
          onInput={value => goOn(type($, open.path, value))}
          onSubmit={value => {
            goOn(type($, open.path, value))
            store()
          }}
        />
      ))}
      <Box alignItems="center" justifyContent="space-between" gap="sm">
        <Text color={tint(e, 'quiet')} size="footnote">
          {open.isDirty ? 'Not saved yet. Enter saves.' : 'Saved on the machine.'}
        </Text>
        {(open.isDirty || isSaving) &&
          lookButton($, e, {
            key: 'save',
            kind: 'pill',
            label: isSaving ? 'Saving...' : 'Save',
            state: isSaving ? 'running' : 'idle',
            onPress: store,
          })}
      </Box>
    </Box>
  )
}

async function drawPicture($: EngineInterface, e: Pane, path: string, name: string) {
  const { Image, Text } = $.ui.resolve(e)
  if (picture.path !== path) {
    const file = await $.fs.read(path, { as: 'bytes' }).catch(() => null)
    if (!file)
      return <Text color={tint(e, 'quiet')}>The picture is gone from this PC. Close it and open it again.</Text>
    const head = Uint8Array.from(atob(file.base64.slice(0, 32)), one => one.charCodeAt(0))
    picture = { path, png: file.base64, ...pngSize(head) }
  }
  const columns = Math.min(80, Math.max(10, columnsOf(e)))
  // A cell is about twice as high as it is wide.
  const rows = Math.round((columns * picture.height) / picture.width / 2)

  return (
    <Image
      source={{ png: picture.png }}
      columns={columns}
      rows={Math.min(40, Math.max(1, rows))}
      alt={shorten(name, 60)}
    />
  )
}

function drawDisk($: EngineInterface, e: Pane, disk: Reading['disk']) {
  const free = `${Math.round(disk.total_gb - disk.used_gb)} GB available`
  if (e.surface === 'terminal') {
    const { Text } = $.ui.resolve(e)

    return <Text color={tint(e, 'quiet')}>Disk: {free}</Text>
  }
  const { Svg } = $.ui.resolve(e)
  const used = disk.total_gb > 0 ? Math.min(100, (100 * disk.used_gb) / disk.total_gb) : 0

  return <Svg {...diskLine(free, used, Math.min(420, tabWidth(e)))} alt={`Disk: ${free}`} />
}
