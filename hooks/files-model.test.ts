import { expect, test } from 'claude-code/testing'

import {
  ageText,
  asTyped,
  canEdit,
  crumbs,
  EDIT_MAX,
  isDeletable,
  isPicture,
  join,
  localName,
  nameProblem,
  pngSize,
  saveName,
  shorten,
  shown,
  sizeText,
  sorted,
} from './files-model'

const file = (name: string, isFolder = false) => ({ name, isFolder, size: 1, changed: 1 })

test('paths: joined, and split into a button per part', () => {
  expect(join('/', 'content')).toBe('/content')
  expect(join('/content', "-rf $(x) 'a'")).toBe("/content/-rf $(x) 'a'")
  expect(crumbs('/content/a b')).toEqual([
    { label: '/', path: '/' },
    { label: 'content', path: '/content' },
    { label: 'a b', path: '/content/a b' },
  ])
  expect(crumbs('/')).toEqual([{ label: '/', path: '/' }])
  expect(localName('C:\\my files\\naïve 数据.csv')).toBe('naïve 数据.csv')
})

test('folders come first, and names count as a person counts', () => {
  const names = sorted([file('b10.txt'), file('b2.txt'), file('zoo', true), file('A.txt')])

  expect(names.map(one => one.name)).toEqual(['zoo', 'A.txt', 'b2.txt', 'b10.txt'])
})

test('sizes and ages in words', () => {
  expect([null, 0, 1023, 1536, 200 * 1024, 5 * 1024 ** 3].map(sizeText)).toEqual([
    '',
    '0 B',
    '1023 B',
    '1.5 KB',
    '200 KB',
    '5 GB',
  ])
  expect(
    [null, 1000, 940, 1000 - 7200, 1000 - 3 * 86400, 1100].map(at => ageText(at, 1000)),
  ).toEqual(['', 'now', '1 min', '2 h', '3 d', 'now'])
})

test('only what is under /content, outside Drive, can be deleted', () => {
  const paths = ['/content/a', '/content', '/', '/etc/passwd', '/contents/a', '/content/drive']

  expect(paths.map(isDeletable)).toEqual([true, false, false, false, false, false])
  expect(isDeletable('/content/drive/MyDrive/a')).toBe(false)
  expect(isDeletable('/content/.colab-watch')).toBe(false)
  expect(isDeletable('/content/drive2')).toBe(true)
})

test('a new folder needs a name of its own', () => {
  expect(['', '  ', '.', '..', 'a/b'].map(name => nameProblem(name) === null)).toEqual([
    false,
    false,
    false,
    false,
    false,
  ])
  expect(nameProblem("-my folder's")).toBeNull()
})

test('a name offered to the Save box is one Windows takes, with no quote PowerShell ends on', () => {
  expect(saveName('a:b*c?"<>|\\d\n.txt')).toBe('a_b_c______d_.txt')
  expect(saveName('x\u2019; calc; \u2018y\u201a\u201b')).toBe("x'; calc; 'y''")
  expect(saveName('ends in dots...')).toBe('ends in dots')
  expect(saveName('...')).toBe('file')
  const long = saveName(`${'x'.repeat(400)}.parquet`)
  expect(long.length).toBeLessThanOrEqual(150)
  expect(long).toMatch(/\.parquet$/)
})

test('a long name keeps its end, and marks that turn text round are taken out', () => {
  expect(shorten('checkpoint-epoch-000123.safetensors', 20)).toBe('checkpoin...fetensors')
  expect(shorten('short.txt', 20)).toBe('short.txt')
  expect(shorten('a\u202egnp.exe\n', 20)).toBe('a?gnp.exe?')
})

test('what the field cannot hold comes back when it is saved', () => {
  const windows = '\uFEFFa\r\nb\r\n'
  expect(shown(windows)).toBe('a\nb\n')
  expect(asTyped('a\nb\nc', windows)).toBe('\uFEFFa\r\nb\r\nc')
  expect(asTyped('a\nb', 'x\ny')).toBe('a\nb')
})

test('a text the field would change is only read', () => {
  const texts = ['a\tb\n', 'a\r\nb\r\n', 'a\r\nb\n', 'a\rb', 'a\x1b[1m', 'x'.repeat(EDIT_MAX + 1)]

  expect(texts.map(canEdit)).toEqual([true, true, false, false, false, false])
})

test('pictures are known by their ending, and a PNG by its size', () => {
  expect(['a.PNG', 'b.jpeg', 'c.svg', 'png', '.png'].map(isPicture)).toEqual([
    true,
    true,
    false,
    false,
    true,
  ])
  const head = new Uint8Array(24)
  head.set([0x89, 0x50, 0x4e, 0x47])
  head.set([0, 0, 3, 32], 16)
  head.set([0, 0, 1, 144], 20)
  expect(pngSize(head)).toEqual({ width: 800, height: 400 })
})
