import { expect, test } from 'claude-code/testing'

import { begin, file, folder, SURFACES, words } from './fake-machine'

const list = [file('b.csv', 1536), folder('models'), file('a.txt', 12), folder('drive')]
type World = Awaited<ReturnType<typeof begin>>['it']
const withFiles = (it: World) => {
  it.folders.set('/content', list)
  it.folders.set('/content/models', [file('net.bin', 5 * 1024 ** 2)])
  it.put('/content/a.txt', 'one\r\ntwo\r\n')
  it.put('/content/b.csv', 'x,y\n1,2\n')
}

test('lists folders first with size and age, and draws on every surface', async ($, on) => {
  const { open } = await begin($, on, withFiles)

  for (const surface of SURFACES) {
    const ui = await open('files', surface)
    const text = words(await ui.drawn())
    const at = ['drive', 'models', 'a.txt', 'b.csv'].map(name => text.indexOf(name))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(at).not.toContain(-1)
    expect(text).toContain('1.5 KB')
    expect(text).toContain('2 h')
    expect(text).toContain('175 GB available')
    expect(text).toContain('Go to Drive')
    await ui.unmount()
  }
})

test('enters a folder and leaves it by the path', async ($, on) => {
  const { it, open } = await begin($, on, withFiles)
  const ui = await open('files')

  await ui.press({ key: 'item:/content/models' })
  expect(words(await ui.drawn())).toContain('net.bin')
  expect(words(await ui.drawn())).not.toContain('a.txt')

  await ui.press({ key: 'to:/content' })
  expect(words(await ui.drawn())).toContain('a.txt')
  expect(it.asked.filter(one => one.do === 'list').length).toBeGreaterThan(2)
  await ui.unmount()
})

test('an empty folder says so', async ($, on) => {
  const { open } = await begin($, on)
  const ui = await open('files')

  expect(words(await ui.drawn())).toContain('This folder is empty.')
  await ui.unmount()
})

test('a failed list keeps the old one, says so, and Refresh tries again', async ($, on) => {
  const { it, open } = await begin($, on, withFiles)
  const ui = await open('files')
  it.answer = asked =>
    asked.do === 'list' ? { isOk: false, error: 'The machine said: Permission denied.' } : undefined

  await ui.press({ key: 'item:/content/models' })
  expect(words(await ui.drawn())).toContain(
    'Could not list models. The machine said: Permission denied.',
  )
  expect(words(await ui.drawn())).toContain('a.txt')

  it.answer = undefined
  await ui.press({ key: 'refresh' })
  expect(words(await ui.drawn())).not.toContain('Could not')
  await ui.unmount()
})

test('a press shows it is going, and a late answer for a folder already left is dropped', async ($, on) => {
  const { it, clock, open } = await begin($, on, it => {
    withFiles(it)
    it.folders.set('/content/slow', [file('late.txt', 1)])
    it.folders.set('/content', [...list, folder('slow')])
  })
  const ui = await open('files')
  it.answer = asked => (asked.do === 'list' && asked.path === '/content/slow' ? null : undefined)

  await ui.press({ key: 'item:/content/slow' })
  expect(words(await ui.drawn())).toContain('slow...')
  expect(words(await ui.drawn())).toContain('a.txt')

  const slow = it.asked.at(-1)
  await ui.press({ key: 'item:/content/models' })
  expect(words(await ui.drawn())).toContain('net.bin')

  it.reply(slow?.id ?? '', { entries: [file('late.txt', 1)] })
  await clock.advance(5_000)
  expect(words(await ui.drawn())).toContain('net.bin')
  expect(words(await ui.drawn())).not.toContain('late.txt')
  await ui.unmount()
})

test('uploads several and names the one that failed', async ($, on) => {
  const { it, clock, open } = await begin($, on, withFiles)
  const ui = await open('files')
  it.picked = ['C:\\in\\one.txt', "C:\\in\\it's -2 数据.csv", 'C:\\in\\bad.bin']
  for (const path of it.picked) it.local.set(path.replaceAll('\\', '/'), new Uint8Array([65]))
  it.broken.add('bad.bin')

  it.transferMs = 1_000
  await ui.press({ key: 'upload' })
  expect(words(await ui.drawn())).toContain('Uploading 1 of 3')
  await clock.advance(1_000)
  expect(words(await ui.drawn())).toContain('Uploading 2 of 3')
  it.transferMs = 0
  await clock.advance(5_000)
  expect(words(await ui.drawn())).not.toContain('Uploading 3 of 3')

  expect(it.text('/content/one.txt')).toBe('A')
  expect(it.text("/content/it's -2 数据.csv")).toBe('A')
  expect(JSON.stringify(it.actions)).toContain(
    '2 of 3 uploaded. Not bad.bin. Press Upload to try again.',
  )
  await ui.unmount()
})

test('an upload over a file that is there asks first', async ($, on) => {
  const { it, open } = await begin($, on, withFiles)
  const ui = await open('files')
  it.picked = ['C:\\in\\b.csv']
  it.local.set('C:/in/b.csv', new Uint8Array([66]))

  await ui.press({ key: 'upload' })
  expect(words(await ui.drawn())).toContain('Replace b.csv?')
  expect(it.text('/content/b.csv')).toBe('x,y\n1,2\n')
  await ui.press({ key: 'keep' })
  expect(it.text('/content/b.csv')).toBe('x,y\n1,2\n')

  await ui.press({ key: 'upload' })
  await ui.press({ key: 'replace' })
  expect(it.text('/content/b.csv')).toBe('B')
  await ui.unmount()
})

test('a download goes where the Save box says, and nowhere when it is cancelled', async ($, on) => {
  const { it, open } = await begin($, on, withFiles)
  const ui = await open('files')
  await ui.press({ key: 'more:/content/b.csv' })

  await ui.press({ key: 'download:/content/b.csv' })
  expect(it.local.has('C:/out/b.csv')).toBe(false)
  expect(words(await ui.drawn())).not.toContain('Could not')

  it.saveTo = 'C:\\out\\b.csv'
  await ui.press({ key: 'download:/content/b.csv' })
  expect(new TextDecoder().decode(it.local.get('C:/out/b.csv'))).toBe('x,y\n1,2\n')
  await ui.unmount()
})

test('Delete asks, keeps on No, deletes on Yes, and is not offered in Drive', async ($, on) => {
  const { it, open } = await begin($, on, withFiles)
  const ui = await open('files')
  const deletes = () => it.asked.filter(one => one.do === 'delete')

  await ui.press({ key: 'more:/content/models' })
  await ui.press({ key: 'delete:/content/models' })
  expect(words(await ui.drawn())).toContain('Delete models?')
  await ui.press({ key: 'keep:/content/models' })
  expect(words(await ui.drawn())).not.toContain('Delete models?')
  expect(deletes()).toHaveLength(0)

  await ui.press({ key: 'delete:/content/models' })
  await ui.press({ key: 'delete-now:/content/models' })
  expect(deletes()).toMatchObject([{ path: '/content/models' }])
  expect(await ui.find({ key: 'item:/content/models' })).toBeUndefined()

  expect(await ui.find({ key: 'more:/content/drive' })).toBeUndefined()
  await ui.unmount()
})

test('a second press while the first one goes does nothing', async ($, on) => {
  const { it, clock, open } = await begin($, on, withFiles)
  const ui = await open('files')
  it.answer = asked => (asked.do === 'delete' ? null : undefined)
  await ui.press({ key: 'more:/content/a.txt' })
  await ui.press({ key: 'delete:/content/a.txt' })

  await ui.press({ key: 'delete-now:/content/a.txt' })
  expect(words(await ui.drawn())).toContain('Deleting...')
  await ui.press({ key: 'delete-now:/content/a.txt' })
  expect(it.asked.filter(one => one.do === 'delete')).toHaveLength(1)

  it.folders.set('/content', [folder('models')])
  it.reply(it.asked.find(one => one.do === 'delete')?.id ?? '', {})
  await clock.advance(5_000)
  expect(await ui.find({ key: 'item:/content/a.txt' })).toBeUndefined()
  await ui.unmount()
})

test('a delete that failed says so and keeps the file', async ($, on) => {
  const { it, open } = await begin($, on, withFiles)
  const ui = await open('files')
  it.answer = asked => (asked.do === 'delete' ? { isOk: false } : undefined)

  await ui.press({ key: 'more:/content/a.txt' })
  await ui.press({ key: 'delete:/content/a.txt' })
  await ui.press({ key: 'delete-now:/content/a.txt' })
  expect(words(await ui.drawn())).toContain('Could not delete a.txt. Press Delete to try again.')
  expect(await ui.find({ key: 'item:/content/a.txt' })).toBeDefined()
  await ui.unmount()
})

test('a text opens, is edited and saved with the line ends it had', async ($, on) => {
  const { it, clock, open } = await begin($, on, withFiles)
  const ui = await open('files')

  await ui.press({ key: 'item:/content/a.txt' })
  const key = 'text:/content/a.txt'
  expect((await ui.find({ key }))?.props.value).toBe('one\ntwo\n')
  expect(await ui.find({ key: 'save' })).toBeUndefined()

  void ui.input({ key, text: 'one\ntwo\nthree', kind: 'change' })
  await clock.settle()
  // The field is not drawn again with a text while the person types.
  expect((await ui.find({ key }))?.props.value).toBe('one\ntwo\n')
  await ui.press({ key: 'save' })
  expect(it.text('/content/a.txt')).toBe('one\r\ntwo\r\nthree')
  expect(words(await ui.drawn())).toContain('Saved on the machine.')

  await clock.advance(3_000)
  expect((await ui.find({ key }))?.props.value).toBe('one\ntwo\nthree')
  await ui.unmount()
})

test('an unsaved edit is not thrown away without asking', async ($, on) => {
  const { it, clock, open } = await begin($, on, withFiles)
  const ui = await open('files')
  await ui.press({ key: 'item:/content/a.txt' })
  void ui.input({ key: 'text:/content/a.txt', text: 'mine', kind: 'change' })
  await clock.advance(3_000)

  await ui.press({ key: 'to:/' })
  expect(words(await ui.drawn())).toContain('Save a.txt?')
  await ui.press({ key: 'stay' })
  expect((await ui.find({ key: 'text:/content/a.txt' }))?.props.value).toBe('mine')

  await ui.press({ key: 'close' })
  await ui.press({ key: 'discard' })
  expect(await ui.find({ key: 'text:/content/a.txt' })).toBeUndefined()
  expect(it.text('/content/a.txt')).toBe('one\r\ntwo\r\n')

  await ui.press({ key: 'item:/content/a.txt' })
  void ui.input({ key: 'text:/content/a.txt', text: 'mine', kind: 'change' })
  await clock.settle()
  await ui.press({ key: 'close' })
  await ui.press({ key: 'save-leave' })
  expect(it.text('/content/a.txt')).toBe('mine')
  expect(await ui.find({ key: 'text:/content/a.txt' })).toBeUndefined()
  await ui.unmount()
})

test('a save that failed keeps the edit and says so', async ($, on) => {
  const { it, clock, open } = await begin($, on, withFiles)
  const ui = await open('files')
  await ui.press({ key: 'item:/content/a.txt' })
  void ui.input({ key: 'text:/content/a.txt', text: 'mine', kind: 'change' })
  await clock.advance(3_000)
  it.brokenTo.add('/content/a.txt')

  await ui.press({ key: 'save' })
  expect((await ui.find({ key: 'text:/content/a.txt' }))?.props.value).toBe('mine')
  expect(words(await ui.drawn())).toContain('Could not save a.txt. Press Save to try again.')
  expect(await ui.find({ key: 'save' })).toBeDefined()
  await ui.unmount()
})

test('a picture opens as a picture on every surface, one that cannot be read offers Download', async ($, on) => {
  const { it, open } = await begin($, on, it => {
    it.folders.set('/content', [file('plot.png', 900), file('odd.jpg', 900)])
    it.put('/content/plot.png', 'png')
    it.put('/content/odd.jpg', 'not a picture')
  })

  for (const surface of SURFACES) {
    const ui = await open('files', surface)
    await ui.press({ key: 'item:/content/plot.png' })
    const image = await ui.find({ type: 'Image' })
    expect(image?.props).toMatchObject({
      columns: surface === 'desktop' ? 47 : 46,
      rows: 12,
      alt: 'plot.png',
    })
    await ui.press({ key: 'close' })
    await ui.unmount()
  }
  expect([...it.local.keys()].filter(path => /\.(png|bin)$/.test(path))).toEqual([])

  it.isPictureBad = true
  const ui = await open('files')
  await ui.press({ key: 'item:/content/odd.jpg' })
  expect(words(await ui.drawn())).toContain('Download')
  await ui.unmount()
})

test('a file too big is not fetched: it says its size and offers Download', async ($, on) => {
  const { it, open } = await begin($, on, it => {
    it.folders.set('/content', [file('big.log', 300 * 1024)])
  })
  const ui = await open('files')
  await ui.press({ key: 'item:/content/big.log' })

  expect(words(await ui.drawn())).toContain('300 KB')
  expect(await ui.find({ key: 'download:/content/big.log' })).toBeDefined()
  expect(it.local.size).toBeLessThan(6)
  await ui.unmount()
})

test('a text the editor would change is only shown', async ($, on) => {
  const { open } = await begin($, on, it => {
    it.folders.set('/content', [file('log.txt', 9)])
    it.put('/content/log.txt', '\x1b[1mbold')
  })
  const ui = await open('files')
  await ui.press({ key: 'item:/content/log.txt' })

  expect((await ui.find({ type: 'Code' }))?.text).toContain('bold')
  expect(await ui.find({ type: 'Input' })).toBeUndefined()
  await ui.unmount()
})

test('odd names open, download and delete as they are, and reach no shell', async ($, on) => {
  const names = [
    '-rf \'$(calc)\' "q".txt',
    'a\u2019; calc; \u2018.txt',
    `${'长'.repeat(200)}.txt`,
    'new\nline',
  ]
  const { it, open } = await begin($, on, it => {
    it.folders.set(
      '/content',
      names.map(name => file(name, 3)),
    )
    for (const name of names) it.put(`/content/${name}`, 'abc')
  })

  for (const surface of SURFACES) {
    const ui = await open('files', surface)
    for (const name of names) {
      await ui.press({ key: `item:/content/${name}` })
      expect((await ui.find({ key: `text:/content/${name}` }))?.props.value).toBe('abc')
      await ui.press({ key: `download:/content/${name}` })
      await ui.press({ key: 'close' })
    }
    await ui.unmount()
  }
  for (const script of it.saveScripts) {
    const line = script.split('\n').find(one => one.startsWith('$box.FileName')) ?? ''
    expect(line).toMatch(/^\$box\.FileName = '(?:[^'\u2018-\u201b]|'')*'$/)
  }

  const ui = await open('files')
  await ui.press({ key: `more:/content/${names[0]}` })
  await ui.press({ key: `delete:/content/${names[0]}` })
  await ui.press({ key: `delete-now:/content/${names[0]}` })
  expect(it.asked.filter(one => one.do === 'delete')).toMatchObject([
    { path: `/content/${names[0]}` },
  ])
  expect(it.asked.some(one => one.do === 'shell')).toBe(false)
  await ui.unmount()
})

test('a new folder is made here, and a bad name is refused', async ($, on) => {
  const { it, open } = await begin($, on, withFiles)
  const ui = await open('files')
  await ui.press({ key: 'mkdir' })

  await ui.input({ key: 'folder-name', text: 'a/b' })
  expect(words(await ui.drawn())).toContain('cannot have /')
  expect(it.asked.some(one => one.do === 'mkdir')).toBe(false)

  await ui.input({ key: 'folder-name', text: 'my data' })
  expect(await ui.find({ key: 'item:/content/my data' })).toBeDefined()
  expect(await ui.find({ key: 'folder-name' })).toBeUndefined()
  await ui.unmount()
})

test('no machine: says what to do, and offers nothing', async ($, on) => {
  const { open } = await begin($, on, it => {
    it.machine = null
  })

  for (const surface of SURFACES) {
    const ui = await open('files', surface)
    expect(words(await ui.drawn())).toContain('Start a machine to see its files.')
    expect(await ui.find({ key: 'upload' })).toBeUndefined()
    await ui.unmount()
  }
})

test('a new machine starts over, but keeps an edit that was not saved', async ($, on) => {
  const { it, clock, open } = await begin($, on, withFiles)
  const ui = await open('files')
  await ui.press({ key: 'item:/content/models' })
  expect(words(await ui.drawn())).toContain('net.bin')
  it.machine = 'gpu2'
  await clock.advance(70_000)
  expect(words(await ui.drawn())).toContain('a.txt')

  await ui.press({ key: 'item:/content/a.txt' })
  void ui.input({ key: 'text:/content/a.txt', text: 'mine', kind: 'change' })
  await clock.advance(3_000)
  it.machine = 'gpu3'
  await clock.advance(70_000)
  expect((await ui.find({ key: 'text:/content/a.txt' }))?.props.value).toBe('mine')
  expect(words(await ui.drawn())).toContain('from the machine before')
  await ui.unmount()
})
