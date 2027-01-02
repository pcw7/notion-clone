/**
 * 감사 로그를 읽는 말 — 종류 이름 · 세부 한 줄 · CSV (게시 · 공유 6d-2 · F-11-12 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 끝 [보강] 감사 로그 ③⑥
 *
 * 화면(`audit-panel.tsx`)과 CSV(`audit-csv.ts`)가 같은 말을 쓴다 — 둘이 다른 문구를 쓰면 내려받은 파일과 화면이 어긋난다. 감사 행에는
 * 내용이 없다(id · 키 · 값 · 받는 주소) — 여기도 그것만 읽는다. 브라우저가 부르므로 DB 를 부르는 것을 가져오지 않는다.
 */

import { withViaApi } from '../api/via-api.ts'
import { takedownReasonText } from '../moderation/takedown-reasons.ts'
import type { AuditEventType, AuditRow } from './audit-types.ts'

export const AUDIT_TYPE_LABEL: Readonly<Record<AuditEventType, string>> = {
  'account.login': '로그인',
  'account.security_changed': '계정 보안 변경',
  'workspace.member_invited': '초대',
  'workspace.member_joined': '합류',
  'workspace.member_removed': '구성원 빼기',
  'workspace.member_role_changed': '역할 변경',
  'workspace.setting_changed': '설정 변경',
  'workspace.exported': '내보내기',
  'workspace.deleted': '워크스페이스 삭제',
  'workspace.restored': '워크스페이스 복구',
  'page.permission_changed': '페이지 권한 변경',
  'page.publish_changed': '웹 게시 변경',
  'page.permanently_deleted': '영구 삭제',
  'page.restored_version': '버전 되돌리기',
  'admin.content_searched': '관리자 콘텐츠 검색',
  'admin.content_exported': '관리자 콘텐츠 검색 내려받기',
  'admin_role.created': '관리 역할 만듦',
  'admin_role.updated': '관리 역할 변경',
  'admin_role.deleted': '관리 역할 삭제',
  'admin_role.assigned': '관리 역할 줌',
  'admin_role.revoked': '관리 역할 거둠',
  'moderation.page_taken_down': '운영 조치 — 페이지 웹 공개 내림',
  'moderation.page_reinstated': '운영 조치 — 페이지 웹 공개 되살림',
  'moderation.publishing_blocked': '운영 조치 — 웹 게시 막음',
  'moderation.publishing_unblocked': '운영 조치 — 웹 게시 막음 풂',
  'workspace.member_add_requested': '멤버 추가 요청',
  'workspace.guest_add_requested': '게스트 추가 요청',
  'workspace.membership_requested': '멤버 요청',
  'workspace.invite_link_created': '초대 링크 만듦',
  'workspace.invite_link_revoked': '초대 링크 끔',
}

const SECURITY_CHANGE: Readonly<Record<string, string>> = {
  password_set: '비밀번호를 정했다',
  password_changed: '비밀번호를 바꿨다',
  password_removed: '비밀번호를 지웠다',
  // 패스키(PK-1 · 정본 [보강 PK-1]) — 이름은 싣지 않는다
  passkey_added: '패스키를 더했다',
  passkey_renamed: '패스키 이름을 바꿨다',
  passkey_removed: '패스키를 지웠다',
  passkey_clone_suspected: '패스키의 카운터가 뒤로 갔다(복제 의심)',
  mfa_enabled: '2단계 인증을 켰다',
  mfa_method_added: '2단계 인증 수단을 더했다',
  mfa_disabled: '2단계 인증을 껐다',
  mfa_method_removed: '2단계 인증 수단을 뺐다',
  mfa_backup_codes_regenerated: '백업 코드를 새로 만들었다',
  // 계정의 이메일(AC-1 · 정본 §3.2 [보강 AC-0] ⑩) — 주소는 싣지 않는다
  email_added: '이메일 주소를 더했다',
  email_removed: '이메일 주소를 뺐다',
  email_primary_changed: '대표 이메일 주소를 바꿨다',
  // 로그인한 기기(AC-3 · 정본 §3.2 [보강 AC-0] ⑭ [AC-3]) — 끊은 세션의 수만 싣는다
  device_signed_out: '기기 하나를 로그아웃시켰다',
  other_devices_signed_out: '다른 모든 기기를 로그아웃시켰다',
  new_device_reported: '새 기기 로그인을 "내가 아니에요"로 알렸다',
  // 공개 API 의 개인 토큰(API-1) — 이 워크스페이스의 범위로 쌓는다 · 이름을 함께 보인다
  api_token_created: 'API 토큰을 만들었다',
  api_token_revoked: 'API 토큰을 폐기했다',
  // 공개 API 웹훅(API-8) — 이름 자리에 받는 주소의 힌트(확인 토큰은 싣지 않는다)
  api_webhook_created: 'API 웹훅을 만들었다',
  api_webhook_verified: 'API 웹훅을 확인했다',
  api_webhook_deleted: 'API 웹훅을 지웠다',
  // 페이지 웹훅 · 자동화 웹훅의 서명 키(WH-1) — 이름 자리에 받는 주소의 힌트(키 값은 싣지 않는다)
  webhook_signing_key_created: '웹훅 서명 키를 만들었다',
  webhook_signing_key_rotated: '웹훅 서명 키를 다시 만들었다',
}

const PRINCIPAL: Readonly<Record<string, string>> = {
  user: '사람',
  group: '그룹',
  teamspace: '팀스페이스',
  workspace_everyone: '모든 멤버',
}

const LEVEL: Readonly<Record<string, string>> = { view: '읽기', comment: '댓글', edit: '편집', full_access: '전체 권한' }
/** 폼의 공유 사건(7a-1 · 7b-1 · 7b-4) — `page.publish_changed` 의 `change`. */
const FORM_CHANGE: Readonly<Record<string, string>> = {
  form_open: '폼 웹 공개',
  form_open_workspace: '폼 워크스페이스 멤버만',
  form_close: '폼 닫기',
}

const ROLE: Readonly<Record<string, string>> = { owner: '소유자', membership_admin: '멤버 관리자', member: '멤버', guest: '게스트' }

/** 자기 칸만 읽는다 — `'constructor'` 같은 값이 원형의 것을 꺼내지 않게. */
const pick = (map: Readonly<Record<string, string>>, key: unknown): string | null =>
  typeof key === 'string' && Object.hasOwn(map, key) ? map[key]! : null

const str = (value: unknown): string => (typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value))

function principalText(raw: unknown): string {
  const p = (raw ?? {}) as { type?: unknown; id?: unknown }
  const kind = pick(PRINCIPAL, p.type) ?? str(p.type)
  return typeof p.id === 'string' ? `${kind} ${p.id.slice(0, 8)}` : kind
}

/**
 * 세부 한 줄 — 무엇이 어떻게. 관리자 콘텐츠 검색에서 한 동작(CS-3 — 같은 이벤트에 `admin: true` · `via: 'content_search'`)은 그 말을 덧붙인다 —
 * 같은 "영구 삭제" 라도 사람이 휴지통에서 한 것과 소유자가 검색 화면에서 한 것이 감사에서 갈려야 한다.
 */
export function auditDetail(row: Pick<AuditRow, 'type' | 'metadata' | 'setting'>): string {
  const base = detailOf(row)
  const m = row.metadata as Record<string, unknown>
  if (m.admin !== true || m.via !== 'content_search') return base
  return base === '' ? '관리자 콘텐츠 검색에서' : `${base} · 관리자 콘텐츠 검색에서`
}

function detailOf(row: Pick<AuditRow, 'type' | 'metadata' | 'setting'>): string {
  const m = row.metadata as Record<string, unknown>
  switch (row.type) {
    case 'account.login':
      return `${str(m.authMethod)}${m.newAccount === true ? ' · 새 계정' : ''}`
    case 'account.security_changed': {
      const label = pick(SECURITY_CHANGE, m.change) ?? str(m.change)
      return typeof m.name === 'string' && m.name !== '' ? `${label} · ${m.name}` : label
    }
    case 'workspace.member_invited':
      return `${str(m.email)} · ${pick(ROLE, m.role) ?? str(m.role)}${m.renewed === true ? ' · 다시 보냄' : ''}`
    case 'workspace.member_joined':
      return `${pick(ROLE, m.role) ?? str(m.role)} · ${m.via === 'access_request' ? '접근 요청 허락' : m.via === 'invite_link' ? '초대 링크' : m.via === 'allowed_domain' ? '허용 이메일 도메인' : '초대'}`
    case 'workspace.member_removed':
      // 스스로 나간 것은 같은 종류에 `left` 를 싣는다(10o-3 · 정본 [보강] 멤버 내보내기 ⑨ — 종류를 늘리지 않는다). 기한 만료(TM-1)는 `expired`
      return `${pick(ROLE, m.role) ?? str(m.role)}${m.left === true ? ' · 스스로 나감' : ''}${m.expired === true ? ' · 기한 만료' : ''}${m.reason === 'no_access' ? ' · 접근하는 페이지 없음' : ''}`
    case 'workspace.member_role_changed':
      // 임시 멤버의 기한(TM-1) — 같은 종류에 기한의 앞뒤를 싣는다. 날짜는 UTC 다(이 모듈은 보는 사람의 시간대를 모른다)
      if ('expiresTo' in m) {
        const day = (value: unknown) => (typeof value === 'string' ? `${value.slice(0, 10)}(UTC)` : '없음')
        return `${pick(ROLE, m.to) ?? str(m.to)} · 기한: ${day(m.expiresFrom)} → ${day(m.expiresTo)}`
      }
      return `${pick(ROLE, m.from) ?? str(m.from)} → ${pick(ROLE, m.to) ?? str(m.to)}${m.via === 'invite_link' ? ' · 초대 링크' : m.via === 'allowed_domain' ? ' · 허용 이메일 도메인' : ''}`
    case 'workspace.setting_changed':
      if (row.setting === null) return ''
      // 목록 설정은 비면 값이 없다 — 키와 빈 칸 대신 말로 적는다(DJ-1)
      if (row.setting.key === 'members.allowed_email_domains') {
        return `허용 이메일 도메인: ${str(row.setting.before) || '없음'} → ${str(row.setting.after) || '없음'}`
      }
      // 아이콘(WI-1) — 올린 그림의 값은 파일 id 라 사람이 읽을 말로 바꾼다
      if (row.setting.key === 'workspace.icon') {
        const icon = (value: unknown) => (str(value) === '' ? '없음' : str(value).startsWith('file:') ? '올린 그림' : str(value))
        return `워크스페이스 아이콘: ${icon(row.setting.before)} → ${icon(row.setting.after)}`
      }
      return `${row.setting.key}: ${str(row.setting.before)} → ${str(row.setting.after)}`
    case 'workspace.exported':
      return `${m.scope === 'workspace' ? '워크스페이스 전체' : m.scope === 'view' ? '뷰(CSV)' : typeof m.viewId === 'string' ? '데이터베이스(뷰 지정 ZIP)' : '페이지'}${m.comments === true ? ' · 댓글 포함' : ''}`
    case 'workspace.deleted':
    case 'workspace.restored':
      return ''
    case 'page.permission_changed':
      switch (m.change) {
        case 'grant':
          return `주기 — ${principalText(m.principal)} · ${pick(LEVEL, m.level) ?? str(m.level)}`
        case 'revoke':
          return `거두기 — ${principalText(m.principal)}`
        case 'stop_inheriting':
          return '상속 끊기'
        case 'resume_inheriting':
          return '상속 잇기'
        default:
          return str(m.change)
      }
    case 'page.publish_changed':
      if (m.change === 'publish') return '게시'
      if (m.change === 'unpublish') return '게시 취소'
      if (m.change === 'password') return m.set === true ? '암호 걸기' : '암호 지우기'
      if (m.change === 'form_respondent_access') return `폼 응답자 권한 — ${m.level === null ? '없음' : (pick(LEVEL, m.level) ?? str(m.level))}`
      if (pick(FORM_CHANGE, m.change) !== null) return pick(FORM_CHANGE, m.change)!
      return [
        m.robots === 'index' ? '검색 엔진 노출 켬' : m.robots === 'noindex' ? '검색 엔진 노출 끔' : null,
        m.rotated === true ? '주소 바꿈' : null,
      ]
        .filter((x) => x !== null)
        .join(' · ')
    case 'page.permanently_deleted':
      return typeof m.descendants === 'number' && m.descendants > 0 ? `하위 페이지 ${m.descendants}개와 함께` : ''
    case 'page.restored_version':
      // 바뀐 블록 수는 셀 수 있을 때만(상한을 넘으면 `many`) — 내용은 싣지 않는다
      return m.many === true
        ? '바뀐 블록 많음'
        : typeof m.added === 'number' && typeof m.removed === 'number' && typeof m.changed === 'number'
          ? `바뀐 블록 ${m.added + m.removed + m.changed}개(더해짐 ${m.added} · 지워짐 ${m.removed} · 고쳐짐 ${m.changed})`
          : ''
    case 'admin.content_searched':
      // 질의 글은 사용자가 쓴 것이라 그대로 보인다(제목 · 본문 글은 싣지 않았다) — 빈 질의는 필터만으로 본 것
      return `${typeof m.query === 'string' && m.query !== '' ? `"${m.query}"` : '필터만'} · 결과 ${typeof m.resultCount === 'number' ? m.resultCount : 0}건`
    case 'admin.content_exported':
      return `${typeof m.query === 'string' && m.query !== '' ? `"${m.query}"` : '필터만'} · ${typeof m.rowCount === 'number' ? m.rowCount : 0}줄`
    case 'admin_role.created':
    case 'admin_role.updated':
    case 'admin_role.deleted':
    case 'admin_role.assigned':
    case 'admin_role.revoked': {
      // 역할 이름(사용자가 쓴 짧은 글 · 100자까지) · 권한 목록 — 본문은 싣지 않는다
      const caps = Array.isArray(m.caps) ? m.caps.filter((c): c is string => typeof c === 'string').join(', ') : ''
      return [typeof m.name === 'string' ? `"${m.name}"` : '', caps].filter((x) => x !== '').join(' · ')
    }
    case 'moderation.page_taken_down':
      return takedownReasonText(m.reason) ?? ''
    case 'moderation.page_reinstated':
    case 'moderation.publishing_unblocked':
      return ''
    case 'workspace.member_add_requested':
      return str(m.email)
    case 'workspace.guest_add_requested':
      return str(m.email)
    case 'workspace.invite_link_created':
      return `${typeof m.days === 'number' ? `${m.days}일` : ''}${m.renewed === true ? ' · 다시 만듦' : ''}`
    case 'workspace.invite_link_revoked':
      return ''
    case 'workspace.membership_requested':
      return ''
    case 'moderation.publishing_blocked': {
      // 까닭(고정 문구) · 내린 공개 링크와 닫은 폼의 수 — 함수가 아는 것만
      const counts = [
        typeof m.unpublishedPages === 'number' ? `게시 ${m.unpublishedPages}개 내림` : '',
        typeof m.closedForms === 'number' ? `폼 ${m.closedForms}개 닫음` : '',
      ]
      return [takedownReasonText(m.reason) ?? '', ...counts].filter((x) => x !== '').join(' · ')
    }
  }
}

/** 누가 — 이름(메일). 행위자가 없으면(시스템) "시스템". 개인 토큰으로 한 일이면 뒤에 "(API 로)"(AC-4 — 화면 · CSV 가 같다). */
export function auditActor(row: Pick<AuditRow, 'actor' | 'type'>): string {
  // 운영자의 조치는 행위자가 없다 — 워크스페이스의 사람이 아니라 "운영팀"(MN-1)
  if (row.type.startsWith('moderation.')) return '운영팀'
  const { name, email, viaApi } = row.actor
  if (name === null && email === null) return '시스템'
  return withViaApi(email === null ? (name ?? '') : `${name ?? ''} (${email})`, viaApi)
}
