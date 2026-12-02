/**
 * XML 훑기 — 채팅 첨부 파일의 OOXML 부품을 읽는 가장 작은 토크나이저 (순수 · 의존성 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] · [FI-1] · 10-ai-features.md F-10-16
 *
 *   · 한 번에 앞으로만 간다(선형 시간) · 재귀 없음 — 깊이가 깊은 파일도 스택을 먹지 않는다
 *   · 사건(event)을 하나씩 내놓는다 — 여는 태그(접두사 뗀 이름 · 속성은 접두사 뗀 키로도 찾는다) · 닫는 태그 · 글(엔티티 풀림)
 *   · **엔티티는 미리 정의된 5개 + 숫자 참조만 푼다** — DTD 의 엔티티 선언은 읽지도 펼치지도 않는다(billion-laughs 에 안전).
 *     모르는 `&이름;` 은 글자 그대로 둔다
 *   · 주석 · 처리 명령(`<?…?>`) · `<!DOCTYPE …>`(내부 부분집합 `[...]` 포함)는 건너뛴다 · CDATA 는 글로 낸다
 *   · 태그 · 주석 · CDATA 도중에 입력이 끝나면 `XmlMalformedError` — 부르는 쪽이 `corrupt` 로 옮긴다
 *   · 짝이 맞는지는 검사하지 않는다(OOXML 을 읽는 데 필요 없다) — 닫는 태그는 본 대로 낸다
 */

export class XmlMalformedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'XmlMalformedError'
  }
}

export type XmlEvent =
  | {
      readonly kind: 'open'
      /** 접두사 뗀 이름(`w:p` → `p`). */
      readonly name: string
      /** 쓴 그대로의 이름(`w:p`). */
      readonly qname: string
      /**
       * 키는 쓴 그대로의 이름(`r:id`)과 접두사 뗀 이름(`id`) 둘 다다. 접두사 뗀 키가 겹치면 **접두사 없는 속성이 이긴다**
       * (`<p:sldId id="256" r:id="rId2">` 의 `id` 는 256). 접두사 달린 쪽을 찾으려면 `prefixedAttr`. 값은 엔티티가 풀려 있다.
       */
      readonly attrs: Readonly<Record<string, string>>
      readonly selfClosing: boolean
    }
  | { readonly kind: 'close'; readonly name: string; readonly qname: string }
  | { readonly kind: 'text'; readonly text: string }

const ENTITY = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|amp|lt|gt|quot|apos);/g
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** 엔티티 풀기 — 정해진 5개와 숫자 참조만. 범위 밖 · 서로게이트 · NUL 은 그대로 둔다. */
export function decodeXmlEntities(text: string): string {
  if (text.indexOf('&') === -1) return text
  return text.replace(ENTITY, (whole, body: string) => {
    if (body.charCodeAt(0) !== 35) return NAMED[body] ?? whole
    const code = body.charCodeAt(1) === 120 ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
    if (!(code > 0) || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole
    return String.fromCodePoint(code)
  })
}

const localOf = (qname: string): string => {
  const colon = qname.indexOf(':')
  return colon === -1 ? qname : qname.slice(colon + 1)
}

const isSpace = (c: number): boolean => c === 32 || c === 9 || c === 10 || c === 13

/** 접두사가 무엇이든 `…:local` 로 쓴 속성의 값(`r:id` 를 접두사 이름에 기대지 않고 찾는다). 없으면 undefined. */
export function prefixedAttr(attrs: Readonly<Record<string, string>>, local: string): string | undefined {
  const suffix = `:${local}`
  for (const key of Object.keys(attrs)) if (key.endsWith(suffix)) return attrs[key]
  return undefined
}

function setAttr(attrs: Record<string, string>, qname: string, value: string): void {
  attrs[qname] = value
  const local = localOf(qname)
  if (local === qname) attrs[local] = value
  else if (!(local in attrs)) attrs[local] = value
}

function endOrThrow(text: string, token: string, from: number, what: string): number {
  const at = text.indexOf(token, from)
  if (at === -1) throw new XmlMalformedError(`${what} 이(가) 닫히지 않고 끝났다`)
  return at
}

/** `<!DOCTYPE …>` 의 끝(`>` 다음 자리) — `[...]` 안과 따옴표 안의 `>` 는 끝이 아니다. */
function skipDeclaration(text: string, from: number): number {
  let depth = 0
  let quote = 0
  for (let i = from; i < text.length; i += 1) {
    const c = text.charCodeAt(i)
    if (quote !== 0) {
      if (c === quote) quote = 0
    } else if (c === 34 || c === 39) quote = c
    else if (c === 91) depth += 1
    else if (c === 93) depth = Math.max(0, depth - 1)
    else if (c === 62 && depth === 0) return i + 1
  }
  throw new XmlMalformedError('선언이 닫히지 않고 끝났다')
}

/** `<` 바로 다음(`from`)부터 여는 태그를 읽는다. 끝난 자리와 사건을 돌려준다. */
function readOpenTag(text: string, from: number): { end: number; event: XmlEvent } {
  let i = from
  const n = text.length
  while (i < n && !isSpace(text.charCodeAt(i)) && text.charCodeAt(i) !== 62 && text.charCodeAt(i) !== 47) i += 1
  const qname = text.slice(from, i)
  if (qname === '') throw new XmlMalformedError('태그 이름이 없다')
  const attrs: Record<string, string> = Object.create(null) as Record<string, string>
  for (;;) {
    while (i < n && isSpace(text.charCodeAt(i))) i += 1
    if (i >= n) throw new XmlMalformedError('태그가 닫히지 않고 끝났다')
    const c = text.charCodeAt(i)
    if (c === 62) return { end: i + 1, event: { kind: 'open', name: localOf(qname), qname, attrs, selfClosing: false } }
    if (c === 47) {
      if (text.charCodeAt(i + 1) === 62) return { end: i + 2, event: { kind: 'open', name: localOf(qname), qname, attrs, selfClosing: true } }
      if (i + 1 >= n) throw new XmlMalformedError('태그가 닫히지 않고 끝났다')
      i += 1
      continue
    }
    const nameStart = i
    while (i < n) {
      const d = text.charCodeAt(i)
      if (isSpace(d) || d === 61 || d === 62 || d === 47) break
      i += 1
    }
    const attrName = text.slice(nameStart, i)
    while (i < n && isSpace(text.charCodeAt(i))) i += 1
    if (text.charCodeAt(i) !== 61) {
      // 값이 없는 속성(HTML 식) — OOXML 에는 없지만 멈추지 않는다
      if (i >= n) throw new XmlMalformedError('태그가 닫히지 않고 끝났다')
      if (attrName === '') i += 1
      else setAttr(attrs, attrName, '')
      continue
    }
    i += 1
    while (i < n && isSpace(text.charCodeAt(i))) i += 1
    const q = text.charCodeAt(i)
    if (q !== 34 && q !== 39) {
      if (i >= n) throw new XmlMalformedError('태그가 닫히지 않고 끝났다')
      // 따옴표 없는 값 — 공백 · `>` 까지
      const vs = i
      while (i < n && !isSpace(text.charCodeAt(i)) && text.charCodeAt(i) !== 62) i += 1
      setAttr(attrs, attrName, decodeXmlEntities(text.slice(vs, i)))
      continue
    }
    const close = text.indexOf(q === 34 ? '"' : "'", i + 1)
    if (close === -1) throw new XmlMalformedError('속성 값이 닫히지 않고 끝났다')
    setAttr(attrs, attrName, decodeXmlEntities(text.slice(i + 1, close)))
    i = close + 1
  }
}

/** XML 글을 사건으로 훑는다. 깨진 곳을 만나면 그 자리에서 `XmlMalformedError` 를 던진다. */
export function* scanXml(text: string): Generator<XmlEvent, void, undefined> {
  const n = text.length
  let pos = 0
  while (pos < n) {
    const lt = text.indexOf('<', pos)
    if (lt === -1) {
      yield { kind: 'text', text: decodeXmlEntities(text.slice(pos)) }
      return
    }
    if (lt > pos) yield { kind: 'text', text: decodeXmlEntities(text.slice(pos, lt)) }
    if (text.startsWith('<!--', lt)) {
      pos = endOrThrow(text, '-->', lt + 4, '주석') + 3
    } else if (text.startsWith('<![CDATA[', lt)) {
      const end = endOrThrow(text, ']]>', lt + 9, 'CDATA')
      if (end > lt + 9) yield { kind: 'text', text: text.slice(lt + 9, end) }
      pos = end + 3
    } else if (text.startsWith('<?', lt)) {
      pos = endOrThrow(text, '?>', lt + 2, '처리 명령') + 2
    } else if (text.startsWith('<!', lt)) {
      pos = skipDeclaration(text, lt + 2)
    } else if (text.charCodeAt(lt + 1) === 47) {
      const end = endOrThrow(text, '>', lt + 2, '닫는 태그')
      const qname = text.slice(lt + 2, end).trim()
      yield { kind: 'close', name: localOf(qname), qname }
      pos = end + 1
    } else {
      const { end, event } = readOpenTag(text, lt + 1)
      yield event
      if (event.kind === 'open' && event.selfClosing) yield { kind: 'close', name: event.name, qname: event.qname }
      pos = end
    }
  }
}
