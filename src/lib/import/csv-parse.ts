/**
 * CSV · TSV 의 판독과 파서 — CV-1 (F-09-12 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 CV-1] ② ③
 *
 * **판독** — BOM 을 떼고 UTF-8(엄격), 안 되면 CP949(`cp949.ts`)로 한 번 더. 한국어 엑셀의 "CSV(쉼표로 분리)" 저장이 CP949 다.
 * 둘 다 안 되면 null. NUL 글자가 든 것(UTF-16 · 이진 파일)도 null — 데이터베이스가 NUL 을 담지 못한다.
 *
 * **파서** — RFC 4180: 따옴표 · 따옴표 안의 구분자 · 줄바꿈 · `""` · CRLF/LF/CR · 끝 줄바꿈. 따옴표는 칸의 첫 글자일 때만 따옴표다. 닫는 따옴표
 * 뒤에 남은 글은 그 칸에 이어 붙인다(글이 사라지지 않게). 닫히지 않은 따옴표는 거부한다 — 파일의 나머지가 한 칸으로 삼켜진다. 끝의 빈 줄은 버린다.
 */

import { decodeCp949 } from './cp949.ts'

export type Delimiter = ',' | '\t'

export const delimiterOf = (fileName: string): Delimiter => (/\.tsv$/i.test(fileName) ? '\t' : ',')

export function decodeCsv(bytes: Uint8Array): string | null {
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  const body = bom ? bytes.subarray(3) : bytes
  let text: string | null
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    text = decodeCp949(body)
  }
  return text === null || text.includes('\u0000') ? null : text
}

/** 줄(레코드)의 목록. 닫히지 않은 따옴표면 null. 칸 안의 줄바꿈은 `\n` 으로 맞춘다. */
export function parseCsv(text: string, delimiter: Delimiter): string[][] | null {
  const records: string[][] = []
  let record: string[] = []
  let field = ''
  let quoted = false
  /** 지금 줄에 아직 옮기지 않은 것이 있다 — 끝 줄바꿈이 빈 줄을 만들지 않게. */
  let pending = false
  const n = text.length
  let i = 0
  const endField = () => {
    record.push(field)
    field = ''
  }
  const endRecord = () => {
    endField()
    records.push(record)
    record = []
    pending = false
  }
  while (i < n) {
    const ch = text[i]!
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        quoted = false
        i += 1
        continue
      }
      // 따옴표까지를 한 번에 — 큰 칸에서 글자마다 잇지 않는다
      let next = text.indexOf('"', i)
      if (next === -1) next = n
      field += text.slice(i, next).replace(/\r\n?/g, '\n')
      i = next
      continue
    }
    if (ch === '"' && field === '') {
      quoted = true
      pending = true
      i += 1
    } else if (ch === delimiter) {
      endField()
      pending = true
      i += 1
    } else if (ch === '\r' || ch === '\n') {
      endRecord()
      i += ch === '\r' && text[i + 1] === '\n' ? 2 : 1
    } else {
      field += ch
      pending = true
      i += 1
    }
  }
  if (quoted) return null
  if (pending) endRecord()
  while (records.length > 0) {
    const last = records[records.length - 1]!
    if (last.length !== 1 || last[0] !== '') break
    records.pop()
  }
  return records
}
