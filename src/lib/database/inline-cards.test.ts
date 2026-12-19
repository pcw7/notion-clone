/**
 * 본문 안의 카드 뷰를 다시 읽은 묶음과 맞추기 — 순수 (IB-5a · F-04-03 · F-04-05 · 정본 §3.5 [보강 IB-1])
 *
 *   ① 처음 그리는 카드 수 — 보드는 열의 합(하위 그룹이면 칸의 합은 열에 이미 모여 있다) · 갤러리는 행
 *   ② ★ 서 있던 행을 두면 **같은 참조**다 — 부품은 참조가 바뀔 때만 받아들인다(새 참조면 "더 보기"로 읽은 카드를 잃는다)
 *   ③ 행에 매이지 않은 것(권한 · 이름 · 설정)은 새 묶음의 것 · 모양이 다르면 둘 수 없다
 *   ④ 견주는 글 — 머리(커서 · 시각)와 수식의 지금은 빼고, 행이 하나라도 다르면 다르다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { cardsIn, contentText, isCardContent, keepCards } from './inline-cards.ts'

const group = (key: string, ids: readonly string[]) => ({ key, count: ids.length, rows: ids.map((id) => ({ id, title: id })), hasMore: false, nextCursor: null })
const material = (name: string) => ({ tableName: name, access: { canEditContent: name === '새' }, covers: { of: name }, rollupValues: { of: name }, formulaPlan: { sources: [], now: name } })

const board = (name: string, ids: readonly string[]) =>
  ({ shape: 'board', board: { ...material(name), groups: [group('a', ids), group('b', ['z'])], sub: { property: { id: 'p' }, lanes: [{ key: 'l', of: name }] } } }) as never
const gallery = (name: string, ids: readonly string[]) =>
  ({ shape: 'gallery', gallery: { ...material(name), rows: ids.map((id) => ({ id })), hasMore: name === '옛', nextCursor: name === '옛' ? 'c' : null } }) as never
const groupedGallery = (name: string, ids: readonly string[]) =>
  ({ shape: 'grouped_gallery', groupedGallery: { property: { id: 'p' }, calculation: null, groups: [group('a', ids)], gallery: material(name) } }) as never

test('① 처음 그리는 카드 수', () => {
  assert.equal(cardsIn(board('새', ['x', 'y'])), 3)
  assert.equal(cardsIn(gallery('새', ['x', 'y'])), 2)
  assert.equal(cardsIn(groupedGallery('새', ['x'])), 1)
  assert.equal(cardsIn({ shape: 'board', board: null }), 0, '그룹 속성이 지워진 보드는 카드가 없다')
  assert.deepEqual([board('새', []), gallery('새', []), groupedGallery('새', []), { shape: 'table' }, { shape: 'grouped' }].map((c) => isCardContent(c as never)), [true, true, true, false, false])
})

test('② ★ ③ 보드 — 열 · 미리보기 · rollup · 가로줄은 서 있던 참조 그대로, 권한 · 이름은 새것', () => {
  const shown = board('옛', ['x', 'y']) as { board: Record<string, unknown> }
  const kept = keepCards(board('새', ['x']), shown as never) as unknown as { board: Record<string, unknown> }
  for (const key of ['groups', 'covers', 'rollupValues', 'sub']) assert.equal(kept.board[key], shown.board[key], `${key} 는 같은 참조다`)
  assert.deepEqual([kept.board.tableName, kept.board.access, kept.board.formulaPlan], ['새', { canEditContent: true }, { sources: [], now: '새' }])
})

test('② ★ ③ 갤러리 — 행과 그 "더 보기" 커서는 짝이다(한쪽만 새것이면 사이를 건너뛴다)', () => {
  const shown = gallery('옛', ['x', 'y']) as { gallery: Record<string, unknown> }
  const kept = keepCards(gallery('새', ['x']), shown as never) as unknown as { gallery: Record<string, unknown> }
  assert.equal(kept.gallery.rows, shown.gallery.rows)
  assert.equal(kept.gallery.covers, shown.gallery.covers)
  assert.deepEqual([kept.gallery.hasMore, kept.gallery.nextCursor, kept.gallery.tableName], [true, 'c', '새'])
})

test('② ★ 그룹마다의 갤러리 — 덩이의 행은 그대로 · 재료는 새것(미리보기 · rollup 은 행을 따른다)', () => {
  const shown = groupedGallery('옛', ['x', 'y']) as { groupedGallery: { groups: unknown; gallery: Record<string, unknown> } }
  const kept = keepCards(groupedGallery('새', ['x']), shown as never) as unknown as typeof shown
  assert.equal(kept.groupedGallery.groups, shown.groupedGallery.groups)
  assert.equal(kept.groupedGallery.gallery.covers, shown.groupedGallery.gallery.covers)
  assert.equal(kept.groupedGallery.gallery.tableName, '새')
})

test('③ 모양이 다르면 둘 수 없다 — 그룹이 생겼다 · 그룹 속성이 지워졌다', () => {
  assert.equal(keepCards(gallery('새', []), groupedGallery('옛', [])), null)
  assert.equal(keepCards(groupedGallery('새', []), gallery('옛', [])), null)
  assert.equal(keepCards(board('새', []), gallery('옛', [])), null)
  assert.equal(keepCards({ shape: 'board', board: null }, board('옛', [])), null)
  assert.equal(keepCards(board('새', []), { shape: 'board', board: null }), null)
})

test('④ ★ 견주는 글 — 읽을 때마다 다른 것(커서 · 시각 · 수식의 지금)은 빼고, 행이 다르면 다르다', () => {
  const of = (extra: object, now: string, ids: readonly string[]) => {
    const content = gallery('새', ids) as { gallery: object }
    return contentText({ ...content, ...extra, gallery: { ...content.gallery, formulaPlan: { sources: [], now } } } as never)
  }
  assert.equal(of({ cursor: '1', renderedAt: 1, toolbar: { a: 1 } }, '아침', ['x']), of({ cursor: '2', renderedAt: 2, toolbar: { a: 2 } }, '저녁', ['x']))
  assert.notEqual(of({}, '아침', ['x']), of({}, '아침', ['x', 'y']))
  assert.notEqual(contentText(gallery('새', [])), contentText(groupedGallery('새', [])))
  // 수식이 없는 표(formulaPlan 이 null · 없음)도 견줄 수 있다
  assert.equal(contentText({ shape: 'table', table: { rows: [], formulaPlan: null } } as never), contentText({ shape: 'table', table: { rows: [], formulaPlan: null } } as never))
})
