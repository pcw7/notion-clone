/**
 * 인박스의 리마인더 · 담당 줄 — 히스토리 · 활동 4c-3 (F-11-10) · 게시 · 공유 6h (F-11-08) · DOM · DB 없음
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강] 리마인더 ⑨ ⓓ — 울린 날짜 속성의 **지금** 이름을 말한다(서버가 속성에서 읽어 준다 —
 * 복제하지 않는다). 속성이 없어졌으면 "리마인더"만. [보강] 담당 알림 ⑤ — 같은 태도로 회원님을 넣은 사람 속성의 지금 이름.
 */

import { takedownReasonText } from '../../../../lib/moderation/takedown-reasons.ts'
import { REPEAT_PAUSE_TEXT, REPEAT_RESUME_HINT } from '../../../../lib/database/repeat-summary.ts'

/** 리마인더 알림의 한 줄. 리마인더가 아니면(서버가 null 을 준다) null. */
export function reminderInboxLine(reminder: { readonly propertyName: string | null } | null): string | null {
  if (reminder === null) return null
  return reminder.propertyName === null ? '리마인더가 울렸습니다.' : `"${reminder.propertyName}" 날짜의 리마인더가 울렸습니다.`
}

/** 담당 알림의 한 줄(6h). 담당이 아니면(서버가 null 을 준다) null. 속성이 없어졌으면 "사람 속성". */
export function assignmentInboxLine(assignment: { readonly propertyName: string | null } | null): string | null {
  if (assignment === null) return null
  return assignment.propertyName === null
    ? '사람 속성에 회원님을 추가했습니다.'
    : `"${assignment.propertyName}"에 회원님을 추가했습니다.`
}

/** 알림 보내기 알림의 머리(AN-2 · 정본 [보강 AN-2] ②) — DB 자동화면 "자동화", 버튼이면 "버튼". */
export function automationInboxLabel(automation: { readonly via: 'automation' | 'button' }): string {
  return automation.via === 'button' ? '버튼' : '자동화'
}

/**
 * 알림 보내기 알림의 한 줄(AN-1 · AN-2) — "보낸 이: 메시지". 메시지는 값 슬롯이 이미 채워진 글이다. 보낸 이를 모르면(게스트가 본다 · 떠났다)
 * 메시지만, 메시지가 비면 "알림" 만.
 */
export function automationInboxLine(automation: { readonly message: string; readonly senderName?: string | null }): string {
  const text = automation.message === '' ? '알림' : automation.message
  return automation.senderName ? `${automation.senderName}: ${text}` : text
}

/** 초대한 레벨의 말(SN-1) — 표시만 한다(판정이 아니다). 모르는 코드면 레벨 말 없이. */
const INVITE_LEVEL_TEXT: Readonly<Record<string, string>> = {
  view: '읽기 허용',
  comment: '댓글 허용',
  edit_content: '내용 편집 허용',
  create: '만들기 허용',
  edit: '편집 허용',
  full_access: '전체 권한',
}

/**
 * 공유 초대 알림의 한 줄(SN-1) — "OOO 님이 「제목」에 초대했습니다 · 편집 허용". 준 사람을 모르면(게스트가 본다 · 떠났다) "「제목」에 초대받았습니다".
 * 초대 알림이 아니면(서버가 null 을 준다) null.
 */
export function inviteInboxLine(invite: { readonly level: string; readonly actorName: string | null } | null, pageTitle: string): string | null {
  if (invite === null) return null
  const title = `「${pageTitle === '' ? '제목 없음' : pageTitle}」`
  const level = Object.hasOwn(INVITE_LEVEL_TEXT, invite.level) ? ` · ${INVITE_LEVEL_TEXT[invite.level]}` : ''
  const named = invite.actorName !== null && invite.actorName !== ''
  return `${named ? `${invite.actorName} 님이 ` : ''}${title}에 ${named ? '초대했습니다' : '초대받았습니다'}${level}`
}

/** 제안 알림의 한 줄(SG-4) — 새 제안이면 "제안했습니다: 미리보기", 수락이면 "제안을 수락했습니다". 제안 알림이 아니면 null. */
export function suggestionInboxLine(suggestion: { readonly accepted: boolean } | null, preview: string | null): string | null {
  if (suggestion === null) return null
  if (suggestion.accepted) return '제안을 수락했습니다.'
  return preview === null || preview === '' ? '제안했습니다.' : `제안했습니다: ${preview}`
}

/**
 * 반복 템플릿 멈춤 알림의 글(RP-3) — "'주간 회의' 템플릿의 반복이 멈췄습니다 — 정한 사람이 워크스페이스를 떠났습니다. 다시 정하면 이어집니다."
 * 템플릿 이름이 비었으면(지워졌다) "템플릿". 표의 이름은 줄 머리의 링크가 보인다. 알림이 아니면 null.
 */
export function repeatPauseInboxLine(pause: { readonly templateTitle: string; readonly reason: string } | null, databaseTitle: string): string | null {
  if (pause === null) return null
  const name = pause.templateTitle === '' ? '템플릿' : `"${pause.templateTitle}" 템플릿`
  const why = (REPEAT_PAUSE_TEXT as Readonly<Record<string, string>>)[pause.reason]
  const where = databaseTitle === '' ? '' : `${databaseTitle} · `
  return `${where}${name}의 반복이 멈췄습니다${why === undefined ? '' : ` — ${why}`}. ${REPEAT_RESUME_HINT}.`
}

/**
 * 운영 조치 알림의 글(MN-1) — 내렸다: "운영 정책에 따라 이 페이지의 웹 공개가 내려졌습니다 — 까닭: 스팸." · 되살렸다: "이 페이지를 다시 웹에 공개할 수
 * 있습니다." 까닭은 코드의 고정 문구다(운영자의 메모가 아니다 — 어디에도 담기지 않는다). 운영 조치 알림이 아니면 null.
 */
export function moderationInboxLine(kind: string, moderation: { readonly reason: string | null } | null): string | null {
  if (moderation === null) return null
  if (kind === 'page_reinstated') return '이 페이지를 다시 웹에 공개할 수 있습니다.'
  if (kind !== 'page_taken_down') return null
  const why = takedownReasonText(moderation.reason)
  return `운영 정책에 따라 이 페이지의 웹 공개가 내려졌습니다${why === null ? '' : ` — 까닭: ${why}`}. 이의가 있으면 운영자에게 문의하세요.`
}

/** 검증 만료 알림의 글(VF-3) — 행 제목은 줄 머리의 링크가 보인다. */
export function verificationInboxLine(kind: string): string | null {
  return kind === 'verification_expired' ? '검증이 만료되었습니다.' : null
}
