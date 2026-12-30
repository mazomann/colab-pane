// Python as Colab colors it: a text cut into pieces, each with its paint. Pure.
import type { Paint } from './look'

export type Piece = { text: string; paint: Paint }

const KEYWORDS = new Set(
  'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None'.split(
    ' ',
  ),
)

const PIECES =
  /(?<comment>#.*)|(?<string>[rbfuRBFU]{0,2}(?:'''[^]*?(?:'''|(?![^]))|"""[^]*?(?:"""|(?![^]))|'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?))|(?<magic>(?<=^[ \t]*)[!%].*)|(?<number>\b\d[\w.]*)|(?<name>[A-Za-z_]\w*)/gm

function paintOf(found: Record<string, string | undefined>, isCalled: boolean): Paint {
  if (found.comment !== undefined) return 'codeComment'
  if (found.string !== undefined) return 'codeString'
  if (found.magic !== undefined) return 'codeMagic'
  if (found.number !== undefined) return 'codeNumber'
  if (KEYWORDS.has(found.name ?? '')) return 'codeKeyword'

  return isCalled ? 'codeCall' : 'code'
}

/** The lines of `source`, each in its pieces; neighbours of one color are one piece. */
export function highlighted(source: string): Piece[][] {
  const lines: Piece[][] = [[]]
  const put = (text: string, paint: Paint) => {
    for (const [at, part] of text.split('\n').entries()) {
      if (at > 0) lines.push([])
      const line = lines.at(-1)!
      const last = line.at(-1)
      if (part === '') continue
      if (last?.paint === paint) last.text += part
      else line.push({ text: part, paint })
    }
  }
  let end = 0
  for (const match of source.matchAll(PIECES)) {
    put(source.slice(end, match.index), 'code')
    end = match.index + match[0].length
    put(match[0], paintOf(match.groups ?? {}, /^[ \t]*\(/.test(source.slice(end, end + 20))))
  }
  put(source.slice(end), 'code')

  return lines
}
