/**
 * 평문 안의 `http(s)://` 주소 — 코멘트를 **그릴 때** 링크로 보인다 (CF-1 · 순수 · 저장은 바꾸지 않는다)
 *
 * 끝의 문장 부호(`.` `,` `)` `」` …)는 주소에서 뺀다. 닫는 괄호는 주소 안에 짝이 있으면 남긴다(`…/wiki/A_(b)`).
 */

export type TextPiece = { readonly text: string; readonly href: string | null }

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`「」『』《》〈〉【】“”‘’]+/gi
const TRAILING = /[.,;:!?。、，．：；！？…~*_]$/
const PAIRS: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{', '）': '（' }

function count(text: string, ch: string): number {
  return text.split(ch).length - 1
}

/** 주소 뒤에 붙은 문장 부호를 뗀다. */
function trimUrl(url: string): string {
  let out = url
  for (;;) {
    const last = out.at(-1) ?? ''
    const open = PAIRS[last]
    if (TRAILING.test(out) || (open !== undefined && count(out, last) > count(out, open))) out = out.slice(0, -1)
    else return out
  }
}

/** 글을 주소와 나머지 조각으로 — 주소가 없으면 조각 하나다. */
export function splitLinks(text: string): TextPiece[] {
  const out: TextPiece[] = []
  let from = 0
  for (const match of text.matchAll(URL_IN_TEXT)) {
    const url = trimUrl(match[0])
    if (/^https?:\/\/$/i.test(url)) continue
    if (match.index > from) out.push({ text: text.slice(from, match.index), href: null })
    out.push({ text: url, href: url })
    from = match.index + url.length
  }
  if (from < text.length) out.push({ text: text.slice(from), href: null })
  return out
}
