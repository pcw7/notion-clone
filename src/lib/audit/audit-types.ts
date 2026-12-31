/**
 * 감사 로그의 종류 · 행 모양 (게시 · 공유 6d-1 · 6d-2 · F-11-12 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 끝 [보강] 감사 로그 ① · 마이그레이션 0087 의 CHECK
 *
 * 쌓고 읽는 쪽(`audit.ts` — DB)과 화면(`audit-panel.tsx` — 브라우저)이 함께 쓴다. 여기에 DB 를 부르는 것을 두지 않는다 — 브라우저 묶음에
 * 서버 코드가 끌려 들어간다.
 */

export const AUDIT_EVENT_TYPES = [
  'account.login',
  'account.security_changed',
  'workspace.member_invited',
  'workspace.member_joined',
  'workspace.member_removed',
  'workspace.member_role_changed',
  'workspace.setting_changed',
  'workspace.exported',
  'workspace.deleted',
  'workspace.restored',
  'page.permission_changed',
  'page.publish_changed',
  'page.permanently_deleted',
  // 버전 되돌리기(VH-1 · F-11-02) — 본문이 실제로 바뀐 되돌리기만(no-op 은 남기지 않는다)
  'page.restored_version',
  // 관리자 콘텐츠 검색(CS-1 · F-07-15) — 검색 한 번 · CSV 한 번마다 한 줄(내용은 싣지 않는다)
  'admin.content_searched',
  'admin.content_exported',
  // 관리 역할(AR-1 · F-17-13) — 역할 정의 셋 · 멤버에게 주고 거두기 둘
  'admin_role.created',
  'admin_role.updated',
  'admin_role.deleted',
  'admin_role.assigned',
  'admin_role.revoked',
  // 운영자의 조치(MN-1 · F-17-09) — 행위자가 없다(운영팀) · 운영자 이름 · 메모는 싣지 않는다
  'moderation.page_taken_down',
  'moderation.page_reinstated',
  'moderation.publishing_blocked',
  'moderation.publishing_unblocked',
  // 멤버 추가 요청(RQ-3 · F-06-15) — 요청이 만들어진 때 한 줄. 메시지 글은 싣지 않는다(들일 이메일은 초대 이벤트가 싣는 만큼만)
  'workspace.member_add_requested',
  // 게스트 추가 요청(RQ-4 · F-06-15) — 요청이 만들어진 때 한 줄(메시지 글은 싣지 않는다 · 들일 이메일 · 레벨 · 페이지만)
  'workspace.guest_add_requested',
  // 게스트의 멤버 요청(RQ-5 · F-06-15) — 요청이 만들어진 때 한 줄(메시지 글은 싣지 않는다)
  'workspace.membership_requested',
  // 비밀 초대 링크(IL-1 · F-14-10) — 만들기(다시 만들기) · 끄기. 토큰은 싣지 않는다
  'workspace.invite_link_created',
  'workspace.invite_link_revoked',
] as const
export type AuditEventType = (typeof AUDIT_EVENT_TYPES)[number]

export type AuditRow = {
  readonly id: string
  readonly type: AuditEventType
  readonly occurredAt: string
  /** `viaApi` — 공개 API 의 개인 토큰으로 한 일(AC-4 · `audit_event.actor_token_id` — DB 가 채운다). 행위자는 그 사람 그대로다. */
  readonly actor: { readonly userId: string | null; readonly name: string | null; readonly email: string | null; readonly viaApi?: boolean }
  readonly target: { readonly type: string; readonly id: string } | null
  readonly ip: string | null
  readonly metadata: Readonly<Record<string, unknown>>
  readonly setting: { readonly key: string; readonly before: unknown; readonly after: unknown } | null
}
