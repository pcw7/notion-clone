import assert from 'node:assert/strict'
import { test } from 'node:test'

import { hasEditableCardColumn, isReadOnlyCardColumn, showsCardEdit } from './card-edit.ts'

test('읽기 전용 유형은 고칠 수 없다', () => {
  for (const type of ['rollup', 'unique_id', 'formula', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by']) {
    assert.equal(isReadOnlyCardColumn(type), true, type)
  }
  for (const type of ['text', 'select', 'relation', 'date', 'checkbox', 'people']) {
    assert.equal(isReadOnlyCardColumn(type), false, type)
  }
})

test('고칠 수 있는 칸이 하나라도 있어야 한다', () => {
  assert.equal(hasEditableCardColumn([]), false)
  assert.equal(hasEditableCardColumn([{ type: 'rollup' }, { type: 'formula' }]), false)
  assert.equal(hasEditableCardColumn([{ type: 'rollup' }, { type: 'rich_text' }]), true)
})

test('연필은 권한 · 잠금 · 칸이 모두 맞을 때만 선다', () => {
  const columns = [{ type: 'select' as const }]
  assert.equal(showsCardEdit({ canEditContent: true, locked: undefined, columns }), true)
  assert.equal(showsCardEdit({ canEditContent: true, locked: false, columns }), true)
  assert.equal(showsCardEdit({ canEditContent: false, locked: false, columns }), false)
  assert.equal(showsCardEdit({ canEditContent: true, locked: true, columns }), false)
  assert.equal(showsCardEdit({ canEditContent: true, locked: false, columns: [] }), false)
  assert.equal(showsCardEdit({ canEditContent: true, locked: false, columns: [{ type: 'formula' }] }), false)
})
