/**
 * 인박스의 리마인더 · 담당 줄 — 4c-3 · 6h (DOM · DB 없음)
 *
 *   ① 리마인더가 아니면 null(다른 줄이 그린다) · 속성 이름을 말한다 · 속성이 없어졌으면 "리마인더"만
 *   ② 담당이 아니면 null · 사람 속성의 이름을 말한다 · 속성이 없어졌으면 "사람 속성"
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { assignmentInboxLine, automationInboxLabel, automationInboxLine, inviteInboxLine, moderationInboxLine, reminderInboxLine, repeatPauseInboxLine, suggestionInboxLine } from './inbox-messages.ts'

test('⑥ 운영 조치(MN-1) — 아니면 null · 내렸다는 까닭 문구와 함께 · 모르는 까닭은 까닭 없이 · 되살렸다 · 모르는 종류는 null', () => {
  assert.equal(moderationInboxLine('page_taken_down', null), null)
  assert.equal(
    moderationInboxLine('page_taken_down', { reason: 'spam' }),
    '운영 정책에 따라 이 페이지의 웹 공개가 내려졌습니다 — 까닭: 스팸. 이의가 있으면 운영자에게 문의하세요.',
  )
  assert.equal(
    moderationInboxLine('page_taken_down', { reason: 'constructor' }),
    '운영 정책에 따라 이 페이지의 웹 공개가 내려졌습니다. 이의가 있으면 운영자에게 문의하세요.',
  )
  assert.equal(moderationInboxLine('page_reinstated', { reason: null }), '이 페이지를 다시 웹에 공개할 수 있습니다.')
  assert.equal(moderationInboxLine('mention', { reason: null }), null)
})

test('⑤ 반복 멈춤(RP-3) — 아니면 null · 표 · 템플릿 · 까닭 · 이어지는 법 · 이름이 없으면 "템플릿" · 모르는 까닭은 까닭 없이', () => {
  assert.equal(repeatPauseInboxLine(null, '할 일'), null)
  assert.equal(
    repeatPauseInboxLine({ templateTitle: '주간 회의', reason: 'failing' }, '할 일'),
    '할 일 · "주간 회의" 템플릿의 반복이 멈췄습니다 — 여러 번 연달아 실패했습니다. 다시 정하면 이어집니다.',
  )
  assert.equal(
    repeatPauseInboxLine({ templateTitle: '', reason: 'creator_left' }, ''),
    '템플릿의 반복이 멈췄습니다 — 정한 사람이 워크스페이스를 떠났습니다. 다시 정하면 이어집니다.',
  )
  assert.equal(repeatPauseInboxLine({ templateTitle: '주간 회의', reason: 'new_reason' }, ''), '"주간 회의" 템플릿의 반복이 멈췄습니다. 다시 정하면 이어집니다.')
})

test('④ 제안(SG-4) — 아니면 null · 새 제안은 미리보기와 함께 · 수락은 수락했다고', () => {
  assert.equal(suggestionInboxLine(null, '글'), null)
  assert.equal(suggestionInboxLine({ accepted: false }, '새 글'), '제안했습니다: 새 글')
  assert.equal(suggestionInboxLine({ accepted: false }, null), '제안했습니다.')
  assert.equal(suggestionInboxLine({ accepted: true }, '새 글'), '제안을 수락했습니다.')
})

test('① 리마인더가 아니면 null · 속성 이름 · 이름이 없으면 리마인더만', () => {
  assert.equal(reminderInboxLine(null), null)
  assert.equal(reminderInboxLine({ propertyName: '마감' }), '"마감" 날짜의 리마인더가 울렸습니다.')
  assert.equal(reminderInboxLine({ propertyName: null }), '리마인더가 울렸습니다.')
})

test('② 담당이 아니면 null · 사람 속성 이름 · 이름이 없으면 사람 속성', () => {
  assert.equal(assignmentInboxLine(null), null)
  assert.equal(assignmentInboxLine({ propertyName: '담당' }), '"담당"에 회원님을 추가했습니다.')
  assert.equal(assignmentInboxLine({ propertyName: null }), '사람 속성에 회원님을 추가했습니다.')
})

test('⑥ 공유 초대(SN-1) — 아니면 null · 이름 · 제목 · 레벨 · 이름을 모르면 "초대받았습니다" · 모르는 레벨은 레벨 없이 · 제목이 비면 "제목 없음"', () => {
  assert.equal(inviteInboxLine(null, '문서'), null)
  assert.equal(inviteInboxLine({ level: 'edit', actorName: '김하나' }, '기획서'), '김하나 님이 「기획서」에 초대했습니다 · 편집 허용')
  assert.equal(inviteInboxLine({ level: 'view', actorName: null }, '기획서'), '「기획서」에 초대받았습니다 · 읽기 허용')
  assert.equal(inviteInboxLine({ level: 'new_level', actorName: '김하나' }, ''), '김하나 님이 「제목 없음」에 초대했습니다')
})

test('③ 알림 보내기 — 머리는 자동화 · 버튼, 한 줄은 보낸 이: 메시지 (보낸 이를 모르면 메시지만 · 메시지가 비면 알림)', () => {
  assert.equal(automationInboxLabel({ via: 'automation' }), '자동화')
  assert.equal(automationInboxLabel({ via: 'button' }), '버튼')
  assert.equal(automationInboxLine({ message: '새 행: 견적서', senderName: '김하나' }), '김하나: 새 행: 견적서')
  assert.equal(automationInboxLine({ message: '새 행: 견적서', senderName: null }), '새 행: 견적서')
  assert.equal(automationInboxLine({ message: '' }), '알림')
  assert.equal(automationInboxLine({ message: '', senderName: '김하나' }), '김하나: 알림')
})
