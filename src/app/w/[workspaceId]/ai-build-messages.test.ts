/**
 * AI 로 데이터베이스 만들기 — 화면 문구 · 요청 본문 (BA-2 · F-10-15 · 순수)
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  AI_BUILD_EXAMPLES,
  AI_BUILD_PROMPT_MAX,
  allViewsRemoved,
  buildApplyBody,
  buildDialogText,
  buildExtendApplyBody,
  buildFailureMessage,
  canRemoveProperty,
  draftOf,
  droppedHeading,
  droppedReasonText,
  extendDraftOf,
  isAlreadyThere,
  nothingLeftToAdd,
  promptRemaining,
  promptSendable,
  propertyTypeLabel,
  viewTypeLabel,
  type Draft,
  type ProposedExtend,
  type ProposedSpec,
} from './ai-build-messages.ts'

const SPEC: ProposedSpec = {
  name: '프로젝트 관리',
  icon: '📋',
  properties: [
    { name: '작업', type: 'title' },
    { name: '상태', type: 'select', options: [{ name: '할 일', color: 'gray' }, { name: '완료', color: 'green' }] },
    { name: '마감일', type: 'date' },
  ],
  views: [
    { name: '전체', type: 'table' },
    { name: '상태별', type: 'board', groupBy: '상태' },
    { name: '일정', type: 'calendar', dateProperty: '마감일' },
  ],
}

describe('실패 코드 → 한국어', () => {
  test('알려진 코드', () => {
    assert.equal(buildFailureMessage({ error: 'unparseable' }), '제안을 읽지 못했습니다. 다시 시도해 주세요.')
    assert.equal(buildFailureMessage({ error: 'build_failed' }), '만들지 못했습니다. 아무것도 만들어지지 않았습니다.')
    assert.equal(buildFailureMessage({ error: 'not_found' }), '여기에 만들 수 없습니다.')
    assert.equal(buildFailureMessage({ error: 'forbidden' }), '여기에 만들 수 없습니다.')
    assert.match(buildFailureMessage({ error: 'discarded' }), /버린 제안/)
    assert.match(buildFailureMessage({ error: 'input_too_long' }), /2,000자/)
  })
  test('한도 · 바쁨은 기존 AI 문구', () => {
    assert.equal(buildFailureMessage({ error: 'ai_limit_reached', limit: 'trial', resetsAt: null }), '체험 응답을 모두 썼습니다. 운영자에게 보충을 요청하세요.')
    assert.match(buildFailureMessage({ error: 'ai_limit_reached', limit: 'window', resetsAt: '2026-12-06T12:00:00.000Z' }), /6시간 한도에 닿았습니다\. 12월 6일 12:00 \(UTC\)부터/)
    assert.equal(buildFailureMessage({ error: 'ai_busy', retryAfter: 7 }), 'AI 서비스가 잠시 바쁩니다 — 7초 뒤 다시 시도하세요.')
    assert.equal(buildFailureMessage({ error: 'ai_busy' }), 'AI 서비스가 잠시 바쁩니다 — 잠시 뒤 다시 시도하세요.')
  })
  test('멈춤은 오류가 아니라 빈 글 · 모르는 코드 · 비어 있는 입력은 일반 문구', () => {
    assert.equal(buildFailureMessage({ error: 'stopped' }), '')
    for (const f of [{ error: 'zzz' }, {}, null, undefined, { error: 42 }]) assert.equal(buildFailureMessage(f), '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.')
  })
})

describe('더하기 모드 (BA-4)', () => {
  const EXT: ProposedExtend = {
    properties: [
      { name: '우선순위', type: 'select', options: [{ name: '높음', color: 'red' }] },
      { name: '시작일', type: 'date' },
    ],
    views: [
      { name: '시작일 캘린더', type: 'calendar', dateProperty: '시작일' },
      { name: '기존 상태 보드', type: 'board', groupBy: '상태' },
    ],
  }
  test('문구 — 모드별 제목 · 머리 · 단추', () => {
    assert.equal(buildDialogText('create').title, 'AI로 데이터베이스 만들기')
    assert.equal(buildDialogText('create').propsHead, null)
    assert.equal(buildDialogText('create').apply, '만들기')
    const ext = buildDialogText('extend')
    assert.equal(ext.title, 'AI로 속성 · 뷰 추가')
    assert.equal(ext.propsHead, '더할 프로퍼티')
    assert.equal(ext.viewsHead, '더할 뷰')
    assert.equal(ext.apply, '추가')
    assert.equal(ext.examples.length, 3)
  })
  test('실패 코드 — nothing_to_add · 더하기의 not_found · forbidden', () => {
    assert.equal(buildFailureMessage({ error: 'nothing_to_add' }, 'extend'), '더할 것이 없습니다 — 설명을 바꿔 보세요.')
    assert.equal(buildFailureMessage({ error: 'nothing_to_add' }), '더할 것이 없습니다 — 설명을 바꿔 보세요.')
    assert.equal(buildFailureMessage({ error: 'forbidden' }, 'extend'), '이 데이터베이스의 구조를 고칠 수 없습니다.')
    assert.equal(buildFailureMessage({ error: 'not_found' }, 'extend'), '이 데이터베이스의 구조를 고칠 수 없습니다.')
    assert.equal(buildFailureMessage({ error: 'forbidden' }), '여기에 만들 수 없습니다.')
    assert.match(buildFailureMessage({ error: 'build_failed' }, 'extend'), /바뀌지 않았습니다/)
  })
  test('뺀 것 — 머리와 까닭 글', () => {
    assert.equal(droppedHeading('create', ['exists']), '만들 수 없어 뺀 것')
    assert.equal(droppedHeading('extend', ['exists', 'title_exists']), '이미 있어 뺀 것')
    assert.equal(droppedHeading('extend', ['formula']), '만들 수 없어 뺀 것')
    assert.equal(droppedHeading('extend', ['exists', 'formula']), '이미 있거나 만들 수 없어 뺀 것')
    assert.equal(isAlreadyThere('exists'), true)
    assert.equal(isAlreadyThere('title_exists'), true)
    assert.equal(isAlreadyThere('formula'), false)
    assert.equal(droppedReasonText('exists', ''), '같은 이름의 속성이 이미 있어 뺐습니다. 있는 속성은 고치지 않습니다.')
    assert.equal(droppedReasonText('title_exists', ''), '제목 속성은 이미 있어 뺐습니다.')
    assert.equal(droppedReasonText('exists', '서버의 글'), '서버의 글')
  })
  test('적용 본문 — 이름 · 아이콘이 없고 지운 것이 빠진다', () => {
    const body = buildExtendApplyBody(extendDraftOf(EXT))
    assert.deepEqual(Object.keys(body.spec).sort(), ['properties', 'views'])
    assert.equal(body.spec.properties.length, 2)
    assert.equal(body.spec.views.length, 2)
    const d = extendDraftOf(EXT)
    const removed: Draft = { ...d, properties: d.properties.map((p) => (p.was === '우선순위' ? { ...p, removed: true } : p)), views: d.views.map((v) => (v.name === '기존 상태 보드' ? { ...v, removed: true } : v)) }
    const after = buildExtendApplyBody(removed)
    assert.deepEqual(after.spec.properties.map((p) => p.name), ['시작일'])
    assert.deepEqual(after.spec.views.map((v) => v.name), ['시작일 캘린더'])
  })
  test('새 프로퍼티의 고친 이름은 뷰가 따라가고 있는 이름은 그대로다', () => {
    const d = extendDraftOf(EXT)
    const renamed: Draft = { ...d, properties: d.properties.map((p) => (p.was === '시작일' ? { ...p, name: '착수일' } : p)) }
    const body = buildExtendApplyBody(renamed)
    assert.equal(body.spec.views[0]!.dateProperty, '착수일')
    assert.equal(body.spec.views[1]!.groupBy, '상태', '있는 프로퍼티 이름은 그대로')
  })
  test('지운 새 프로퍼티를 가리키는 뷰는 그대로 보낸다(서버가 정규화)', () => {
    const d = extendDraftOf(EXT)
    const gone: Draft = { ...d, properties: d.properties.map((p) => (p.was === '시작일' ? { ...p, removed: true } : p)) }
    const body = buildExtendApplyBody(gone)
    assert.equal(body.spec.views[0]!.dateProperty, '시작일')
    assert.deepEqual(body.spec.properties.map((p) => p.name), ['우선순위'])
  })
  test('지우기 · 다 지움', () => {
    assert.equal(canRemoveProperty(0, 'extend'), true)
    assert.equal(canRemoveProperty(0), false)
    assert.equal(canRemoveProperty(0, 'create'), false)
    const d = extendDraftOf(EXT)
    assert.equal(nothingLeftToAdd(d), false)
    assert.equal(nothingLeftToAdd({ ...d, properties: d.properties.map((p) => ({ ...p, removed: true })) }), false)
    assert.equal(nothingLeftToAdd({ ...d, properties: d.properties.map((p) => ({ ...p, removed: true })), views: d.views.map((v) => ({ ...v, removed: true })) }), true)
  })
})

describe('라벨 · 설명 칸', () => {
  test('타입 라벨 — 모르는 타입은 원문', () => {
    assert.equal(propertyTypeLabel('select'), '선택')
    assert.equal(propertyTypeLabel('multi_select'), '다중 선택')
    assert.equal(propertyTypeLabel('title'), '제목')
    assert.equal(propertyTypeLabel('zzz'), 'zzz')
    assert.equal(viewTypeLabel('board'), '보드')
    assert.equal(viewTypeLabel('zzz'), 'zzz')
  })
  test('남은 글자 · 보낼 수 있는가 · 예시 셋', () => {
    assert.equal(promptRemaining(''), AI_BUILD_PROMPT_MAX)
    assert.equal(promptRemaining('가나다'), AI_BUILD_PROMPT_MAX - 3)
    assert.equal(promptRemaining('x'.repeat(AI_BUILD_PROMPT_MAX + 5)), 0)
    assert.equal(promptSendable('  '), false)
    assert.equal(promptSendable('독서'), true)
    assert.equal(promptSendable('x'.repeat(AI_BUILD_PROMPT_MAX + 1)), false)
    assert.deepEqual(AI_BUILD_EXAMPLES, ['프로젝트 관리', '독서 기록', '채용 지원자 관리'])
  })
})

describe('고친 구조 → 적용 본문', () => {
  test('손대지 않으면 제안 그대로', () => {
    assert.deepEqual(buildApplyBody(draftOf(SPEC)), { spec: SPEC })
  })
  test('지운 프로퍼티 · 뷰는 빠지고 고친 이름이 실린다', () => {
    const d = draftOf(SPEC)
    const edited = {
      ...d,
      name: '내 프로젝트',
      properties: d.properties.map((p, i) => (i === 2 ? { ...p, removed: true } : i === 1 ? { ...p, name: '진행' } : p)),
      views: d.views.map((v, i) => (i === 0 ? { ...v, removed: true } : v)),
    }
    const body = buildApplyBody(edited)
    assert.equal(body.spec.name, '내 프로젝트')
    assert.deepEqual(body.spec.properties.map((p) => p.name), ['작업', '진행'])
    assert.deepEqual(body.spec.views.map((v) => v.name), ['상태별', '일정'])
    // 이름을 바꾼 프로퍼티를 가리키던 보드의 그룹은 따라간다 · 지운 프로퍼티를 가리키던 캘린더는 그대로(서버가 정리한다)
    assert.equal(body.spec.views[0]!.groupBy, '진행')
    assert.equal(body.spec.views[1]!.dateProperty, '마감일')
    assert.ok(!('was' in body.spec.properties[0]!) && !('removed' in body.spec.views[0]!))
  })
  test('자리 — teamspaceId 는 있을 때만', () => {
    assert.equal('teamspaceId' in buildApplyBody(draftOf(SPEC), { teamspaceId: null }), false)
    assert.equal(buildApplyBody(draftOf(SPEC), { teamspaceId: 't-1' }).teamspaceId, 't-1')
  })
  test('제목은 지울 수 없다 · 뷰를 다 지우면 알아본다', () => {
    assert.equal(canRemoveProperty(0), false)
    assert.equal(canRemoveProperty(1), true)
    const d = draftOf(SPEC)
    assert.equal(allViewsRemoved(d), false)
    assert.equal(allViewsRemoved({ ...d, views: d.views.map((v) => ({ ...v, removed: true })) }), true)
    assert.deepEqual(buildApplyBody({ ...d, views: d.views.map((v) => ({ ...v, removed: true })) }).spec.views, [])
  })
})
