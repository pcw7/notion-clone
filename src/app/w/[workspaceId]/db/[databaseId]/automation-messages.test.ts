/**
 * DB automation 의 글자 (5b-3a · 5b-3b · F-08-09)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  actionSummary,
  automationProblemMessage,
  deliveryLabel,
  disabledMessage,
  nextRunText,
  runRowLabel,
  runStatusLabel,
  stepLine,
  subjectParticle,
  triggerSummary,
} from './automation-messages.ts'

const names = {
  property: (id: string) => ({ qty: '수량', state: '상태' })[id] ?? null,
  condition: ({ propertyId }: { propertyId: string }) => `${propertyId} 칩`,
}

test('★ 주어 조사 — 받침이 있으면 이 · 없으면 가 · 한글이 아니면 이(가)', () => {
  assert.equal(subjectParticle('수량'), '이')
  assert.equal(subjectParticle('상태'), '가')
  assert.equal(subjectParticle('Score'), '이(가)')
  assert.equal(subjectParticle(''), '이(가)')
})

test('★ 트리거 요약 — 행 추가 · 속성 편집 · 조건은 칩 · 여럿이면 또는 · 사라진 속성', () => {
  assert.equal(triggerSummary([{ type: 'page_added' }], names), '새 항목이 추가되면')
  assert.equal(triggerSummary([{ type: 'property_edited', propertyId: 'qty', condition: null }], names), '‘수량’이 바뀌면')
  assert.equal(
    triggerSummary([{ type: 'property_edited', propertyId: 'state', condition: { operator: 'equals' } }, { type: 'page_added' }], names),
    '‘상태’가 바뀌면 (state 칩) 또는 새 항목이 추가되면',
  )
  // 모드 all(DA-1) — "그리고"
  assert.equal(
    triggerSummary([{ type: 'property_edited', propertyId: 'qty', condition: null }, { type: 'page_added' }], names, 'all'),
    '‘수량’이 바뀌면 그리고 새 항목이 추가되면',
  )
  assert.equal(triggerSummary([{ type: 'property_edited', propertyId: 'gone', condition: null }], names), '‘지워진 속성’이 바뀌면')
  assert.equal(triggerSummary([], names), '트리거가 없습니다')
})

test('★ 정한 시각마다(AE-1) — 요약 · 다음 회차(규칙의 시간대 벽시계 · 올해가 아니면 연도) · 저장이 거절된 까닭', () => {
  const rule = { frequency: 'weekly', interval: 1, startDate: '2027-01-04', time: '09:00', timeZone: 'Asia/Seoul' } as const
  assert.equal(triggerSummary([{ type: 'schedule', rule }], names), '매주 월요일 오전 9:00')
  const now = new Date('2026-12-30T00:00:00Z') // 서울로 2026년
  assert.equal(nextRunText('2027-01-04T00:00:00.000Z', 'Asia/Seoul', now), '다음: 2027년 1월 4일 (월) 오전 9:00')
  assert.equal(nextRunText('2027-01-04T00:00:00.000Z', 'Asia/Seoul', new Date('2027-01-01T00:00:00Z')), '다음: 1월 4일 (월) 오전 9:00')
  assert.equal(automationProblemMessage('invalid_trigger', 'schedule_alone', undefined), '"정한 시각마다" 는 다른 트리거와 함께 쓸 수 없습니다.')
  assert.match(automationProblemMessage('invalid_trigger', 'invalid_schedule', 0) ?? '', /1번째 트리거: 반복 규칙을 확인하세요/)
  assert.match(automationProblemMessage('too_many', 'schedule_limit', undefined) ?? '', /200개까지/)
})

test('액션 요약 — 종류마다 몇 개 · 모르는 액션 · 없음', () => {
  assert.equal(actionSummary([{ type: 'edit_property' }]), '값 바꾸기')
  assert.equal(actionSummary([{ type: 'edit_property' }, { type: 'add_page_to' }, { type: 'add_page_to' }]), '값 바꾸기 · 다른 표에 항목 추가 2')
  assert.equal(actionSummary([{ type: 'insert_blocks' }]), '블록 넣기')
  assert.equal(actionSummary([{ type: 'define_variables' }]), '알 수 없는 액션')
  assert.equal(actionSummary([]), '할 일이 없습니다')
})

test('★ 꺼진 까닭 — 셋 · 사람이 껐으면 없음', () => {
  assert.equal(disabledMessage(null), null)
  assert.match(disabledMessage('creator_left') ?? '', /떠나/)
  assert.match(disabledMessage('trigger_broken') ?? '', /속성이 지워져/)
  assert.match(disabledMessage('failures') ?? '', /세 번 이어서 실패/)
  assert.match(disabledMessage('webhook_failed') ?? '', /웹훅을 네 번 보내지 못해/)
  assert.equal(disabledMessage('tired'), '꺼졌습니다.')
})

test('실행 기록 — 결과 · 단계 한 줄', () => {
  assert.equal(runStatusLabel('partial'), '일부 건너뜀')
  assert.equal(stepLine({ index: 0, type: 'edit_property', status: 'done' }), '1. 값 바꾸기 — 완료')
  assert.equal(stepLine({ index: 1, type: 'add_page_to', status: 'skipped', reason: 'forbidden' }), '2. 다른 표에 항목 추가 — 건너뜀(권한 없음)')
  assert.equal(stepLine({ index: 0, type: 'send_webhook', status: 'skipped', reason: 'plan' }), '1. 웹훅 보내기 — 건너뜀(요금제가 허락하지 않음)')
  assert.equal(stepLine({ index: 0, type: 'send_webhook', status: 'skipped', reason: 'webhooks_disabled' }), '1. 웹훅 보내기 — 건너뜀(워크스페이스가 웹훅을 껐음)')
})

test('★ 트리거된 항목 — 제목 · 제목 없음 · 볼 수 없음 · 지워짐(키 없음 · id 없음)', () => {
  const titles = { a: '회의', b: '', c: null }
  assert.deepEqual(runRowLabel('a', titles), { text: '회의', linkable: true })
  assert.deepEqual(runRowLabel('b', titles), { text: '제목 없음', linkable: true })
  assert.deepEqual(runRowLabel('c', titles), { text: '볼 수 없는 항목', linkable: false })
  assert.deepEqual(runRowLabel('d', titles), { text: '지워진 항목', linkable: false })
  assert.deepEqual(runRowLabel(null, titles), { text: '지워진 항목', linkable: false })
})

test('★ 저장 거절 — 이름 · 상한 · 몇 번째 트리거의 무엇 · 액션과 모르는 까닭은 부르는 쪽에', () => {
  assert.equal(automationProblemMessage('invalid_name', undefined, undefined), '이름은 1~100자로 넣으세요.')
  assert.equal(automationProblemMessage('too_many', undefined, undefined), '한 표의 자동화는 50개까지입니다.')
  assert.equal(automationProblemMessage('invalid_trigger', 'invalid_condition', 1), '2번째 트리거: 조건이 그 속성에 맞지 않습니다(여러 옵션은 서로 다른 옵션 2~10개까지입니다).')
  assert.equal(automationProblemMessage('invalid_trigger', 'no_triggers', undefined), '트리거를 하나 이상 넣으세요.')
  assert.equal(automationProblemMessage('invalid_action', 'invalid_value', 0), null)
  assert.equal(automationProblemMessage('forbidden', undefined, undefined), null)
})

test('★ 실행 기록의 "조건에 맞는 행 고치기" — 버튼과 같은 글(EP-1)', () => {
  const step = { index: 0, type: 'edit_pages_in' }
  assert.equal(stepLine({ ...step, status: 'done', edited: 2 }), '1. 조건에 맞는 행 고치기 — 행 2개를 고쳤습니다')
  assert.equal(stepLine({ ...step, status: 'done', edited: 0 }), '1. 조건에 맞는 행 고치기 — 맞는 행이 없습니다')
  assert.match(stepLine({ ...step, status: 'failed', reason: 'too_many_rows' }), /^1\. 조건에 맞는 행 고치기 — .*\(맞는 행이 200개를 넘어 고치지 않았습니다\)$/)
})

test('★ 웹훅 배달의 상태 — 보낼 차례 · 보냄 · 실패와 HTTP 상태 · 버림', () => {
  assert.equal(deliveryLabel({ status: 'pending', lastStatus: 503 }), '보낼 차례')
  assert.equal(deliveryLabel({ status: 'sent', lastStatus: 200 }), '보냄')
  assert.equal(deliveryLabel({ status: 'failed', lastStatus: 500 }), '실패(HTTP 500)')
  assert.equal(deliveryLabel({ status: 'failed', lastStatus: null }), '실패')
  assert.equal(deliveryLabel({ status: 'dropped', lastStatus: null }), '버림')
})
