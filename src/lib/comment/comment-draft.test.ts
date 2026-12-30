/**
 * 코멘트의 멘션 이름표 (CM-1 · CF-1)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { mentionLabel } from './comment-draft.ts'

describe('mentionLabel', () => {
  test('@이름 · 줄바꿈은 공백 하나', () => {
    assert.equal(mentionLabel('철수', 'user'), '@철수')
    assert.equal(mentionLabel('기획\n  문서 ', 'page'), '@기획 문서')
  })

  test('이름을 모르면 종류마다 대신 글', () => {
    assert.equal(mentionLabel(null, 'user'), '@알 수 없는 사용자')
    assert.equal(mentionLabel('', 'group'), '@알 수 없는 그룹')
    assert.equal(mentionLabel(null, 'page'), '@접근할 수 없는 페이지')
  })
})
