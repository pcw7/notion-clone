/**
 * 멘션이 그릴 글자 — 커스텀 이모지(인접 제품 7c-3a · F-13-16 · 순수 · DOM 없음)
 *
 * 이 파일이 지키는 것(정본 §3.4 [보강] 커스텀 이모지 ⑦).
 *
 *   ① 멘션 attr 에서 커스텀 이모지 id 를 꺼낸다(소문자로) · 사람 · 페이지 멘션은 아니다 · 사람 · 페이지 대상도 커스텀 이모지를 모른다
 *   ② ★ 글자로 그릴 때 — 이름을 알면 `:이름:`(지운 것도) · 이 워크스페이스에 없으면 "이모지" · 아직 모르면 `:…:`
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { customEmojiIdOf, customEmojiText, groupMemberCountLabel, mentionDisplay, mentionTargetOf } from './mention-label.ts'

const ID = '0A1B2C3D-0000-4000-8000-00000000E0E0'

describe('① id 꺼내기', () => {
  test('커스텀 이모지 attr 이면 id(소문자) · 아니면 null · 사람 · 페이지 대상과 섞이지 않는다', () => {
    const attrs = { type: 'custom_emoji', custom_emoji: { id: ID } }
    assert.equal(customEmojiIdOf(attrs), ID.toLowerCase())
    assert.equal(mentionTargetOf(attrs), null)
    for (const other of [{ type: 'user', user: { id: ID } }, { type: 'custom_emoji' }, { type: 'custom_emoji', custom_emoji: { id: 7 } }, null, {}]) {
      assert.equal(customEmojiIdOf(other), null, JSON.stringify(other))
    }
  })
})

describe('③ 그룹 멘션(GM-1)', () => {
  test('attr → 대상 · 이름이 있으면 @이름 · 모르면(null) 알 수 없는 그룹 · 아직이면 @…', () => {
    assert.deepEqual(mentionTargetOf({ type: 'group', group: { id: ID } }), { kind: 'group', id: ID })
    assert.equal(mentionTargetOf({ type: 'group', group: {} }), null)
    assert.equal(mentionDisplay('group', '디자인팀').text, '@디자인팀')
    assert.equal(mentionDisplay('group', null).text, '@알 수 없는 그룹')
    assert.equal(mentionDisplay('group', undefined).text, '@…')
    assert.equal(mentionDisplay('group', null).denied, false)
  })

  test('"멤버 N명" 문구(GM-2) · 모르거나 음수면 0명', () => {
    assert.equal(groupMemberCountLabel(1), '멤버 1명')
    assert.equal(groupMemberCountLabel(12), '멤버 12명')
    assert.equal(groupMemberCountLabel(0), '멤버 0명')
    assert.equal(groupMemberCountLabel(undefined), '멤버 0명')
    assert.equal(groupMemberCountLabel(-3), '멤버 0명')
  })
})

describe('② ★ 글자로 그릴 때', () => {
  test('이름을 알면 :이름: — 지운 것도 · 없으면 이모지 · 모르면 :…:', () => {
    assert.equal(customEmojiText({ name: 'party', deleted: false }), ':party:')
    assert.equal(customEmojiText({ name: 'gone', deleted: true }), ':gone:')
    assert.equal(customEmojiText(null), '이모지')
    assert.equal(customEmojiText(undefined), ':…:')
  })
})
