/**
 * CSV 의 판독 · 파서 · 유형 알아보기 · 머리 이름 · 계획 — CV-1 (F-09-12 · DB 없음)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { decodeCp949 } from './cp949.ts'
import { MAX_CSV_CELLS, MAX_CSV_COLUMNS, MAX_CSV_ROWS, planCsv } from './csv-database.ts'
import { delimiterOf, parseCsv } from './csv-parse.ts'
import { columnNames, csvCheckbox, csvDate, csvNumber, detectColumnType, type CsvColumnType } from './csv-types.ts'
import { importKindOf } from './kinds.ts'
import { decodeText } from './text-decode.ts'
import { buildZipTree } from './zip-tree.ts'

const utf8 = (text: string) => new TextEncoder().encode(text)

test('① 파서 표 — 따옴표 · 따옴표 안의 쉼표 · 줄바꿈 · "" · CRLF/LF/CR · 끝 줄바꿈 · 칸 수가 다른 줄 · 빈 파일', () => {
  const cases: [string, string[][]][] = [
    ['a,b\n1,2', [['a', 'b'], ['1', '2']]],
    ['a,b\r\n1,2\r\n', [['a', 'b'], ['1', '2']]],
    ['a,b\r1,2\r', [['a', 'b'], ['1', '2']]],
    ['"a,1","b ""c"" d"\n', [['a,1', 'b "c" d']]],
    ['"첫\r\n둘\n셋",x', [['첫\n둘\n셋', 'x']]],
    ['a,b,c\n1\n1,2,3,4', [['a', 'b', 'c'], ['1'], ['1', '2', '3', '4']]],
    ['a,\n,b', [['a', ''], ['', 'b']]],
    ['a\n\nb\n\n\n', [['a'], [''], ['b']]],
    ['""', []],
    ['"",x', [['', 'x']]],
    ['a "b" c,d', [['a "b" c', 'd']]],
    ['"a"b,c', [['ab', 'c']]],
    ['', []],
    ['\n', []],
    ['a,b', [['a', 'b']]],
    ['a,', [['a', '']]],
  ]
  for (const [text, expected] of cases) assert.deepEqual(parseCsv(text, ','), expected, JSON.stringify(text))
  assert.equal(parseCsv('a,"b\n1,2', ','), null, '닫히지 않은 따옴표')
  assert.deepEqual(parseCsv('a\tb,c\n"1\t2"\t3', '\t'), [['a', 'b,c'], ['1\t2', '3']])
  assert.equal(delimiterOf('표.TSV'), '\t')
  assert.equal(delimiterOf('표.csv'), ',')
})

test('② 판독 — UTF-8 · BOM · UTF-16 · CP949 · 어느 것도 아닌 것 · NUL', () => {
  assert.equal(decodeText(utf8('이름,값')), '이름,값')
  assert.equal(decodeText(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('a,b')])), 'a,b')
  // CP949 — "한글" 과 완성형 밖의 "똠"(확장 영역)
  assert.equal(decodeText(Uint8Array.from([0xc7, 0xd1, 0xb1, 0xdb, 0x2c, 0x8c, 0x63])), '한글,똠')
  // UTF-16 은 BOM 이 있을 때만(KE-1 — 메모장의 "유니코드" · 엑셀의 "유니코드 텍스트")
  assert.equal(decodeText(Uint8Array.from([0xff, 0xfe, 0x00, 0xac, 0x2c, 0x00])), '가,')
  assert.equal(decodeText(Uint8Array.from([0xfe, 0xff, 0xac, 0x00, 0x00, 0x2c])), '가,')
  assert.equal(decodeText(Uint8Array.from([0xff, 0xfe, 0x41])), null, 'UTF-16 의 끊긴 짝')
  assert.equal(decodeText(Uint8Array.from([0xff, 0xfe, 0x00, 0xd8])), null, 'UTF-16 의 홀로 선 대리 글자')
  assert.equal(decodeText(Uint8Array.from([0x00, 0xac, 0x00, 0xb0])), null, 'BOM 없는 UTF-16 은 짐작하지 않는다')
  assert.equal(decodeText(utf8('a\u0000b')), 'a\u0000b', 'UTF-8 글의 NUL 은 부르는 쪽이 정한다')
  assert.deepEqual(planCsv('a.csv', utf8('a\u0000b')), { ok: false, reason: 'invalid_encoding' }, 'CSV 는 NUL 을 거부한다')
  assert.equal(decodeText(Uint8Array.from([0xc7, 0xd1, 0x00])), null, 'CP949 의 NUL 은 이진 파일로 본다')
  // 확장 영역의 처음 · 끝(81 41 = 갂 · C6 52 = 힣)과 앞 A1 대의 확장 — Node 의 euc-kr 은 여기를 조용히 깨뜨린다
  assert.equal(decodeText(Uint8Array.from([0x81, 0x41, 0xc6, 0x52, 0x41])), '갂힣A')
  assert.equal(decodeText(Uint8Array.from([0x8c, 0x63, 0xa2, 0xe6])), '똠€')
  assert.equal(decodeText(Uint8Array.from([0xc6, 0x53])), null, '확장 영역 밖')
  assert.equal(decodeText(Uint8Array.from([0x41, 0xc7])), null, '끊긴 짝')
  // 모든 음절이 꼭 하나의 바이트 짝에서 나온다(확장 8,822 + KS X 1001 2,350)
  const seen = new Set<string>()
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    for (let trail = 0x41; trail <= 0xfe; trail += 1) {
      // `decodeCp949` 를 곧장 — 짝 둘짜리는 UTF-8 로도 읽히는 것이 있다(C2~DF + 80~BF)
      const ch = decodeCp949(Uint8Array.of(lead, trail))
      if (ch !== null && ch >= '가' && ch <= '힣') seen.add(ch)
    }
  }
  assert.equal(seen.size, 11172)
})

test('③ 유형 알아보기 표 — 모두 맞을 때만 · 빈 값은 무시 · 앞자리 0 은 글', () => {
  const cases: [string[], CsvColumnType][] = [
    [['1', '-2', '0', '3.5', '', ' '], 'number'],
    [['1,234', '12,000.5'], 'number'],
    [['1e+21', '0.30000000000000004', '1.50'], 'number'],
    [['007', '12'], 'rich_text'],
    [['01012345678'], 'rich_text'],
    [['+821012345678'], 'rich_text'],
    [['1234567890123456789'], 'rich_text'],
    [['1,23'], 'rich_text'],
    [['1', '둘'], 'rich_text'],
    [['Yes', 'No', ''], 'checkbox'],
    [['true', 'FALSE', '예', '아니요'], 'checkbox'],
    [['1', '0'], 'number'],
    [['Yes', 'maybe'], 'rich_text'],
    [['2026-01-02', '2026-01-02T09:30:00+09:00', '2026-01-02 09:30', '2026-01-02 → 2026-01-05', '2026-01-02T00:00:00.000Z'], 'date'],
    [['2026-02-30'], 'rich_text'],
    [['2026-01-02T25:00'], 'rich_text'],
    [['0000-01-01'], 'rich_text'],
    [['2026-01-05 → 2026-01-02'], 'rich_text'],
    // DE-2 — 해가 적힌 꼴은 날짜다. 해가 없는 것 · 버전 번호 · 전화번호 · 해만 있는 값 · 차례가 애매한 것은 글이다
    [['2026/01/02', '2026. 1. 3.', 'October 15, 2026 3:00 PM', '2026년 10월 15일'], 'date'],
    // `2026.1` 은 전부터 수다 — 날짜가 되지 않는다
    [['2026.1', '2026.2'], 'number'],
    [['2026.1', '2026.1.2'], 'rich_text'],
    [['2026'], 'number'],
    [['010-1234-5678'], 'rich_text'],
    [['2026/01/02', '10/15'], 'rich_text'],
    [['2026-01-02', '내일'], 'rich_text'],
    [['03/04/2026'], 'rich_text'],
    [['October 2026'], 'rich_text'],
    [['https://a.example/x?q=1', 'http://b.kr'], 'url'],
    [['https://a.example', 'www.a.example'], 'rich_text'],
    [['a@b.co', 'x.y+z@sub.example.kr'], 'email'],
    [['a@b.co', 'a@b'], 'rich_text'],
    [['', '  '], 'rich_text'],
    [[], 'rich_text'],
  ]
  for (const [values, expected] of cases) assert.equal(detectColumnType(values), expected, JSON.stringify(values))
  assert.equal(csvNumber('1,234'), 1234)
  assert.equal(csvCheckbox('아니오'), false)
  assert.deepEqual(csvDate('2026-01-02 09:30'), { start: '2026-01-02T09:30:00+00:00', time_zone: 'UTC' })
  assert.deepEqual(csvDate('2026-01-02 09:30', 'Asia/Seoul'), { start: '2026-01-02T09:30:00+09:00', time_zone: 'Asia/Seoul' })
})

test('④ 머리 이름 — 비면 열 N · 겹치면 (2) · 머리에 없는 열 · 긴 이름은 줄이고 온전한 글을 남긴다', () => {
  assert.deepEqual(
    columnNames(['이름', '', ' 이름 ', '이름 (2)', '줄\n바꿈'], 7, 200).map((c) => c.name),
    ['이름', '열 2', '이름 (2)', '이름 (2) (2)', '줄 바꿈', '열 6', '열 7'],
  )
  const long = 'a'.repeat(210)
  const [first, second] = columnNames([long, long], 2, 200)
  assert.equal(first!.name, 'a'.repeat(200))
  assert.equal(second!.name, `${'a'.repeat(196)} (2)`)
  assert.equal(first!.full, long)
})

test('⑤ 계획 — 첫 열은 제목 · 상한은 거부 · 칸 하나의 길이 · 머리만 · 빈 파일', () => {
  const plan = (text: string, name = 'a.csv') => planCsv(name, utf8(text))
  const ok = plan('이름,수\n가,1\n나')
  assert.ok(ok.ok)
  assert.deepEqual(ok.plan.columns.map((c) => c.type), ['title', 'number'])
  assert.equal(ok.plan.rows.length, 2)
  assert.equal(ok.plan.cells, 3)
  const header = plan('이름,수\n')
  assert.ok(header.ok)
  assert.equal(header.plan.rows.length, 0)
  const empty = plan('')
  assert.ok(empty.ok)
  assert.equal(empty.plan.columns.length, 0)

  const rows = (n: number) => `a\n${'1\n'.repeat(n)}`
  assert.ok(plan(rows(MAX_CSV_ROWS)).ok)
  assert.deepEqual(plan(rows(MAX_CSV_ROWS + 1)), { ok: false, reason: 'too_many_rows', limit: MAX_CSV_ROWS })
  const cols = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`).join(',')
  assert.ok(plan(cols(MAX_CSV_COLUMNS)).ok)
  assert.deepEqual(plan(cols(MAX_CSV_COLUMNS + 1)), { ok: false, reason: 'too_many_columns', limit: MAX_CSV_COLUMNS })
  const width = 100
  const full = (n: number) => `${cols(width)}\n${`${Array(width).fill('1').join(',')}\n`.repeat(n)}`
  assert.ok(plan(full(MAX_CSV_CELLS / width)).ok)
  assert.deepEqual(plan(full(MAX_CSV_CELLS / width + 1)), { ok: false, reason: 'too_many_cells', limit: MAX_CSV_CELLS })
  assert.deepEqual(plan(`a\n${'가'.repeat(2001)}`), { ok: false, reason: 'value_too_long', limit: 2000 })
  assert.deepEqual(plan(`a,b\nx,${'가'.repeat(200_000)}`).ok, false)
  assert.deepEqual(plan('a\n"x'), { ok: false, reason: 'invalid_csv' })
  assert.deepEqual(planCsv('a.csv', Uint8Array.from([0xff, 0xff])), { ok: false, reason: 'invalid_encoding' })
})

test('⑥ 형식 — csv · tsv · ZIP 안의 CSV 는 페이지의 하위 데이터베이스다(ZC-1)', () => {
  assert.equal(importKindOf('A.CSV'), 'csv')
  assert.equal(importKindOf('a.tsv'), 'csv')
  const tree = buildZipTree([{ path: 'a.md', bytes: utf8('# a') }, { path: 'a/t.csv', bytes: utf8('x') }])
  assert.deepEqual(tree.roots.map((n) => [n.key, n.children.map((c) => [c.name, c.csv?.path])]), [['a', [['t', 'a/t.csv']]]])
  assert.deepEqual(tree.assets, [])
})
