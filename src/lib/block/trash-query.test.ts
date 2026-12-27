import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  NO_TRASH_FILTERS,
  TRASH_QUERY_MAX,
  decodeTrashCursor,
  encodeTrashCursor,
  isTrashFiltered,
  likePattern,
  parseTrashParams,
  trashPlace,
  trashSearchParams,
  type PlaceBlock,
} from './trash-query.ts'

const ID = '01890000-0000-7000-8000-000000000001'
const AT = '2026-12-27 10:11:12.123456+09'
const parse = (query: string) => parseTrashParams(new URLSearchParams(query))

test('커서는 마이크로초까지 그대로 오간다', () => {
  assert.deepEqual(decodeTrashCursor(encodeTrashCursor({ at: AT, id: ID })), { at: AT, id: ID })
  for (const bad of ['', AT, `${AT}|x`, `어제|${ID}`, `${AT}|${ID}|1`, `2026-02-30 00:00:00+00|${ID}`, `2026-13-01 00:00:00+00|${ID}`]) {
    assert.equal(decodeTrashCursor(bad), null, bad)
  }
})

test('검색어의 %, _, \\ 는 글자다', () => {
  assert.equal(likePattern('100%_a\\b'), '%100\\%\\_a\\\\b%')
})

test('매개변수 — 모르는 이름 · 되풀이 · 모양이 아닌 값은 거절', () => {
  assert.deepEqual(parse(''), { filters: NO_TRASH_FILTERS, cursor: null })
  assert.deepEqual(parse(`q=%20회의%20&by=me&editor=${ID}&in=private&teamspace=${ID}`)?.filters, { q: '회의', by: 'me', editor: ID, in: 'private', teamspace: ID })
  assert.equal(parse(`q=${'a'.repeat(TRASH_QUERY_MAX + 5)}`)?.filters.q.length, TRASH_QUERY_MAX)
  for (const bad of ['x=1', 'q=a&q=b', 'by=abc', 'editor=1', 'in=shared', 'teamspace=me', 'cursor=abc']) assert.equal(parse(bad), null, bad)
})

test('화면이 만든 주소를 서버가 그대로 읽는다', () => {
  const filters = { q: 'a&b=c', by: 'me', editor: null, in: ID, teamspace: null }
  const query = trashSearchParams(filters, encodeTrashCursor({ at: AT, id: ID }))
  assert.deepEqual(parseTrashParams(new URLSearchParams(query)), { filters, cursor: { at: AT, id: ID } })
  assert.equal(trashSearchParams(NO_TRASH_FILTERS), '')
  assert.equal(isTrashFiltered({ ...NO_TRASH_FILTERS, q: '  ' }), false)
  assert.equal(isTrashFiltered(filters), true)
})

const block = (title: string, over: Partial<PlaceBlock> = {}): PlaceBlock => ({ id: title, type: 'page', title, lifecycle: 'live', visible: true, ...over })

test('원래 자리 — 마지막 두 단 · 휴지통 표시 · 페이지가 아닌 블록은 건너뛴다', () => {
  assert.equal(trashPlace([block('가'), block('나'), block('다', { lifecycle: 'trashed' }), block('열', { type: 'column' })], null), '나 › 다 (휴지통)')
  assert.equal(trashPlace([block('', { type: 'database' })], null), '제목 없음')
})

test('원래 자리 — 부모를 볼 수 없거나 영구 삭제됐으면 없다 · 할아버지만 못 보면 부모만', () => {
  assert.equal(trashPlace([block('가'), block('나', { visible: false })], null), null)
  assert.equal(trashPlace([block('나', { lifecycle: 'purged' })], null), null)
  assert.equal(trashPlace([block('가', { visible: false }), block('나')], null), '나')
})

test('최상위는 구역 이름', () => {
  const root = { parentType: 'workspace', teamspaceName: null, owner: 'none' } as const
  assert.equal(trashPlace([], root), '워크스페이스 페이지')
  assert.equal(trashPlace([], { ...root, owner: 'me' }), '개인 페이지')
  assert.equal(trashPlace([], { ...root, owner: 'other' }), '공유됨')
  assert.equal(trashPlace([], { parentType: 'teamspace', teamspaceName: '디자인', owner: 'none' }), '디자인')
  assert.equal(trashPlace([], { parentType: 'teamspace', teamspaceName: null, owner: 'none' }), '공유됨')
})
