/**
 * 접근 요청의 문구 — 7e-1조각 (DOM · DB 없음)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  EDIT_REQUEST_SENT,
  OUTSIDER_NO_ACCESS_HINT,
  OUTSIDER_REQUEST_SENT,
  REQUEST_SENT,
  accessInboxLine,
  accessRequestFailureMessage,
  approveLevelOptions,
  approvedNotice,
  defaultApproveLevel,
  guestRequestApprovedNotice,
  guestRequestIgnoredNotice,
  ignoredNotice,
  inboxHref,
  requestKindLabel,
  requesterLabel,
} from './access-request-messages.ts'

test('★ 허락할 레벨 — 좁은 것부터(기본은 읽기) · 게스트에게는 전체 권한이 없다', () => {
  assert.deepEqual(approveLevelOptions(false).map((o) => o.value), ['view', 'comment', 'edit', 'full_access'])
  assert.deepEqual(approveLevelOptions(true).map((o) => o.value), ['view', 'comment', 'edit'])
  assert.equal(approveLevelOptions(false)[0]?.label, '읽기')
})

test('요청 줄의 사람 · 끝난 뒤의 한 줄 — 무시는 요청한 사람에게 알리지 않는다고 말한다', () => {
  assert.equal(requesterLabel({ name: '앤', email: 'ann@example.com', guest: true }), '앤 (ann@example.com) · 게스트')
  assert.equal(requesterLabel({ name: '밥', email: null, guest: false }), '밥')
  assert.equal(approvedNotice('앤', 'edit'), '앤 님에게 편집 권한을 줬습니다.')
  assert.match(ignoredNotice('앤'), /알리지 않습니다/)
  assert.match(REQUEST_SENT, /인박스/)
})

test('★ 인박스 줄 — 요청의 지금 상태 · 이름이 없으면 누구인지 말하지 않는다 · 요청이 아니면 null', () => {
  assert.equal(accessInboxLine('access_requested', { requesterName: '앤', status: 'pending' }), '앤 님이 접근을 요청했습니다 — 공유에서 처리하세요')
  assert.match(accessInboxLine('access_requested', { requesterName: '앤', status: 'approved' }) ?? '', /허락됨$/)
  assert.match(accessInboxLine('access_requested', { requesterName: '앤', status: 'ignored' }) ?? '', /무시함$/)
  assert.equal(accessInboxLine('access_requested', { requesterName: null, status: 'pending' }), '접근 요청이 왔습니다 — 공유에서 처리하세요')
  assert.equal(accessInboxLine('access_granted', null), '요청한 권한을 받았습니다.')
  assert.equal(accessInboxLine('comment', null), null)
})

test('★ (7e-2) 편집 요청 — 인박스 줄 · 요청 줄의 종류 · 허락의 기본 레벨은 요청한 레벨(게스트도 편집까지는 고른다)', () => {
  assert.equal(
    accessInboxLine('access_requested', { requesterName: '앤', status: 'pending', kind: 'edit_access' }),
    '앤 님이 편집 권한을 요청했습니다 — 공유에서 처리하세요',
  )
  assert.equal(accessInboxLine('access_requested', { requesterName: null, status: 'pending', kind: 'edit_access' }), '편집 권한 요청이 왔습니다 — 공유에서 처리하세요')
  assert.equal(requestKindLabel('edit_access'), '편집 요청')
  assert.equal(requestKindLabel('page_access'), '접근 요청')
  assert.equal(defaultApproveLevel(approveLevelOptions(false), 'edit'), 'edit')
  assert.equal(defaultApproveLevel(approveLevelOptions(true), 'edit'), 'edit')
  assert.equal(defaultApproveLevel(approveLevelOptions(false), null), 'view')
  assert.equal(defaultApproveLevel(approveLevelOptions(true), 'full_access'), 'view', '고를 수 없는 레벨이면 가장 좁은 것')
  assert.match(EDIT_REQUEST_SENT, /편집 권한을 요청했습니다/)
})

test('인박스에서 요청을 누르면 공유 패널을 연 채로 · 나머지는 페이지로', () => {
  assert.equal(inboxHref('w', 'p', 'access_requested'), '/w/w/p?share=1')
  assert.equal(inboxHref('w', 'p', 'access_granted'), '/w/w/p')
  assert.equal(inboxHref('w', 'p', 'mention'), '/w/w/p')
  assert.equal(inboxHref('w', 'p', 'comment_reply', false, 't'), '/w/w/p?d=t', '댓글 알림은 그 스레드의 링크(CL-1)')
  assert.equal(inboxHref('w', 'p', 'mention', false, 't'), '/w/w/p?d=t', '댓글 안 멘션도')
  assert.equal(inboxHref('w', 'd', 'mention', true, 't'), '/w/w/db/d', '표에는 댓글 패널이 없다')
  assert.equal(inboxHref('w', 'd', 'template_repeat_paused'), '/w/w/db/d', '반복 멈춤은 표 화면으로')
  assert.equal(inboxHref('w', 'p', 'page_taken_down'), '/w/w/p?share=1', '운영 조치(MN-1)는 공유 패널을 연 채로')
  assert.equal(inboxHref('w', 'p', 'page_reinstated'), '/w/w/p?share=1')
  assert.equal(inboxHref('w', 'd', 'page_taken_down', true), '/w/w/db/d?share=1')
})

test('★ (RQ-2) 데이터베이스 — 인박스 줄은 /db/… 로 · 허락 레벨에 "내용 편집"이 더 선다(페이지에는 없다)', () => {
  assert.equal(inboxHref('w', 'd', 'access_requested', true), '/w/w/db/d?share=1')
  assert.equal(inboxHref('w', 'd', 'access_granted', true), '/w/w/db/d')
  assert.equal(inboxHref('w', 'd', 'access_requested', false), '/w/w/d?share=1')
  assert.deepEqual(approveLevelOptions(false, true).map((o) => o.value), ['view', 'comment', 'edit_content', 'edit', 'full_access'])
  assert.deepEqual(approveLevelOptions(true, true).map((o) => o.value), ['view', 'comment', 'edit_content', 'edit'])
  assert.equal(approveLevelOptions(false, true)[2]?.label, '내용 편집')
  // 데이터베이스의 편집 요청은 내용 편집이 기본이다 — 고르개에 그 레벨이 있다
  assert.equal(defaultApproveLevel(approveLevelOptions(true, true), 'edit_content'), 'edit_content')
  assert.equal(defaultApproveLevel(approveLevelOptions(false), 'edit_content'), 'view', '페이지에는 없는 레벨이면 가장 좁은 것')
})

test('거부 코드마다 할 말 · 모르는 코드는 일반 문구', () => {
  for (const code of ['not_found', 'forbidden', 'decided', 'invalid_level', 'guest_level', 'invalid_principal', 'has_access', 'guest_limit']) {
    assert.notEqual(accessRequestFailureMessage(code), '처리하지 못했습니다.', code)
  }
  assert.equal(accessRequestFailureMessage('something_new'), '처리하지 못했습니다.')
})

test('★ (7g-2) 워크스페이스 밖의 사람 — 요청 줄은 "워크스페이스 밖" · 허락하면 게스트로 들어왔다고 · 그 사람의 화면은 게스트가 된다고', () => {
  const outsider = { name: '앤', email: 'ann@x.io', guest: true, outsider: true }
  assert.equal(requesterLabel(outsider), '앤 (ann@x.io) · 워크스페이스 밖')
  assert.equal(requesterLabel({ ...outsider, outsider: false }), '앤 (ann@x.io) · 게스트')
  assert.equal(approvedNotice('앤', 'comment', true), '앤 님이 게스트로 들어와 댓글 권한을 받았습니다.')
  assert.equal(approvedNotice('앤', 'comment'), '앤 님에게 댓글 권한을 줬습니다.')
  assert.match(OUTSIDER_NO_ACCESS_HINT, /게스트로/)
  assert.notEqual(OUTSIDER_REQUEST_SENT, REQUEST_SENT, '밖의 사람에게는 아직 이 워크스페이스의 인박스가 없다')
  assert.doesNotMatch(OUTSIDER_REQUEST_SENT, /인박스/)
})

test('★ (RQ-4) 게스트 추가 요청 — 종류 이름 · 인박스 줄은 누가 · 누구를 · 어떤 레벨로 · 지금 상태 · 허락 뒤의 말 · 인박스에서 공유 패널로', () => {
  assert.equal(requestKindLabel('add_guest'), '게스트 초대 요청')
  const access = { requesterName: '동료', status: 'pending', kind: 'add_guest', inviteeEmail: 'g@x.io', level: 'comment' }
  assert.equal(accessInboxLine('guest_requested', access), '동료 님이 g@x.io 을(를) 게스트(댓글)로 초대해 달라고 요청했습니다 — 공유에서 처리하세요')
  assert.match(accessInboxLine('guest_requested', { ...access, status: 'approved' }) ?? '', /허락됨$/)
  assert.match(accessInboxLine('guest_requested', { ...access, status: 'ignored' }) ?? '', /무시함$/)
  assert.equal(accessInboxLine('guest_requested', { ...access, requesterName: null, inviteeEmail: null }), '게스트 초대 요청이 왔습니다 — 공유에서 처리하세요')
  assert.equal(accessInboxLine('guest_requested', null), '게스트 초대 요청이 왔습니다 — 공유에서 처리하세요')
  assert.equal(inboxHref('w1', 'p1', 'guest_requested'), '/w/w1/p1?share=1')
  assert.match(guestRequestApprovedNotice('g@x.io', 'edit', 'pending'), /초대 메일/)
  assert.match(guestRequestApprovedNotice('g@x.io', 'edit', 'guest'), /게스트로 초대/)
  assert.match(guestRequestApprovedNotice('g@x.io', 'edit', 'member'), /이미 .* 멤버/)
  assert.match(guestRequestIgnoredNotice('g@x.io'), /알리지 않/)
  for (const code of ['already_in_workspace', 'already_requested', 'not_needed', 'unavailable', 'invalid_email']) {
    assert.notEqual(accessRequestFailureMessage(code), '처리하지 못했습니다.', code)
  }
  // 허락할 레벨은 게스트 레벨만(전체 권한 · 내용 편집 없음)
  assert.deepEqual(approveLevelOptions(true, false).map((o) => o.value), ['view', 'comment', 'edit'])
})
