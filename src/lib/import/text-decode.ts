/**
 * 가져온 글 파일의 판독 — KE-1 (F-09-12 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 KE-1] ①
 *
 * UTF-8(엄격) → UTF-16(BOM 이 있을 때만) → CP949(`cp949.ts`) 순. 옛 메모장의 "ANSI" 와 한국어 엑셀의 CSV 가 CP949 이고, 메모장의 "유니코드" 가
 * UTF-16 이다. BOM 이 없는 UTF-16 은 짐작하지 않는다.
 *
 * 어느 것도 아니면 null — 깨진 글을 조용히 넣지 않는다. NUL 은 온전한 UTF-8 글일 때만 그대로 돌려준다(부르는 쪽이 정한다 — 본문은 `\uFFFD` 로
 * 바꾸고 CSV 는 거부한다). 다른 부호화에서 NUL 이 나오면 이진 파일로 본다.
 */

import { decodeCp949 } from './cp949.ts'

function strict(label: string, bytes: Uint8Array): string | null {
  try {
    // BOM 은 판독기가 뗀다
    return new TextDecoder(label, { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function decodeOther(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return strict('utf-16le', bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return strict('utf-16be', bytes)
  return decodeCp949(bytes)
}

export function decodeText(bytes: Uint8Array): string | null {
  // UTF-16 의 BOM(FF FE · FE FF)은 UTF-8 에 나올 수 없는 바이트라 먼저 읽어도 갈린다
  const utf8 = strict('utf-8', bytes)
  if (utf8 !== null) return utf8
  const text = decodeOther(bytes)
  return text === null || text.includes('\u0000') ? null : text
}
