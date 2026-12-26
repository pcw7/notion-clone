import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { COPY_LINK_FAILED, ROW_MENU_LABEL, rowMenuItems, trashedRowNote } from './row-menu.ts'

describe('행 메뉴의 항목 (RW-1)', () => {
  test('모두 할 수 있고 피크 뷰면 다섯이 모두 서고 차례가 정해져 있다', () => {
    assert.deepEqual(rowMenuItems({ canCreateRows: true, canEditContent: true, peekAvailable: true }), ['open', 'peek', 'duplicate', 'copy-link', 'trash'])
  })

  test('볼 수만 있는 사람은 열기 · 링크 복사만 — 복제 · 휴지통이 서지 않는다', () => {
    assert.deepEqual(rowMenuItems({ canCreateRows: false, canEditContent: false, peekAvailable: true }), ['open', 'peek', 'copy-link'])
  })

  test('복제와 휴지통은 서로 다른 문이다 — 만들 수만 있으면 복제만 · 고칠 수만 있으면 휴지통만', () => {
    assert.deepEqual(rowMenuItems({ canCreateRows: true, canEditContent: false, peekAvailable: false }), ['open', 'duplicate', 'copy-link'])
    assert.deepEqual(rowMenuItems({ canCreateRows: false, canEditContent: true, peekAvailable: false }), ['open', 'copy-link', 'trash'])
  })

  test('전체 페이지 뷰에는 피크 항목이 없다 — 열기가 그 길이다', () => {
    assert.equal(rowMenuItems({ canCreateRows: true, canEditContent: true, peekAvailable: false }).includes('peek'), false)
  })

  test('행 사이에 새 행(IR-1) — 넣을 수 있을 때만 "복제" 바로 위에 위 · 아래가 선다', () => {
    const items = rowMenuItems({ canCreateRows: true, canEditContent: true, peekAvailable: false, canInsert: true })
    assert.deepEqual(items, ['open', 'insert-above', 'insert-below', 'duplicate', 'copy-link', 'trash'])
    assert.equal(rowMenuItems({ canCreateRows: true, canEditContent: true, peekAvailable: false, canInsert: false }).includes('insert-above'), false)
    assert.deepEqual([ROW_MENU_LABEL['insert-above'], ROW_MENU_LABEL['insert-below']], ['위에 행 추가', '아래에 행 추가'])
  })

  test('열기 · 링크 복사는 늘 선다', () => {
    const items = rowMenuItems({ canCreateRows: false, canEditContent: false, peekAvailable: false })
    assert.deepEqual(items, ['open', 'copy-link'])
  })

  test('모든 항목에 글자가 있다', () => {
    for (const item of rowMenuItems({ canCreateRows: true, canEditContent: true, peekAvailable: true })) assert.notEqual(ROW_MENU_LABEL[item], '')
  })
})

describe('휴지통 안내 · 링크 복사 실패 문구', () => {
  test('제목이 없으면 "제목 없음"', () => {
    assert.equal(trashedRowNote(''), '“제목 없음” 행을 휴지통으로 보냈습니다.')
    assert.equal(trashedRowNote('  '), '“제목 없음” 행을 휴지통으로 보냈습니다.')
    assert.equal(trashedRowNote('할 일'), '“할 일” 행을 휴지통으로 보냈습니다.')
  })

  test('복사 실패는 대안을 말한다', () => {
    assert.match(COPY_LINK_FAILED, /주소창/)
  })
})
