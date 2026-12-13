-- 게스트의 멤버 요청 — 게스트가 "이 워크스페이스의 멤버가 되고 싶습니다" (RQ-5 · F-06-15 · F-14-10)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 [보강 RQ-5] · §3.2 `security_policy.allow_guest_request_membership`(0036 · 이 조각이 처음 읽는다) ·
--       끝 [보강] 감사 로그 ①
--       06-permissions-sharing.md F-06-15 *"게스트의 멤버 승격 요청 | 게스트 | workspace owner | Allow page guests to request to be added as members"*
--
-- 게스트(`workspace_member.role = 'guest'`)가 관리자에게 "멤버로 올려 주세요" 한다. 요청은 `access_request.kind = 'join_workspace'`(0033 이 미리 둔 값) —
-- 워크스페이스 단위라 페이지가 없고(`node_id` NULL) 요청한 사람(`requester_id`)이 곧 올라갈 사람이다. 들일 이메일(`invitee_email`)은 없다(이미 이 사람이다).
-- 임의 사용자의 가입 요청(F-06-15 의 "워크스페이스 가입 요청")은 이 조각이 아니다 — 들어올 입구(도메인 가입 등)가 먼저 있어야 한다.
--
--   · ux_access_request_join_pending — 한 사람이 한 워크스페이스에 대기 요청을 하나만 둔다
--   · ck_access_request_join_target  — `join_workspace` 는 요청한 사람이 있고 페이지가 없다(이메일이 없는 것은 0201 의 ck_access_request_invitee 가 이미 막는다)
--   · 감사 종류 `workspace.membership_requested`
--
-- 알림은 만들지 않는다 — `notification.page_id` 가 NOT NULL 이라 페이지 없는 요청은 인박스에 설 수 없다. 처리하는 사람은 설정의 "멤버 초대" 절에서 본다(RQ-3 과 같다).
-- CHECK 목록은 가장 최근 정의(감사 0202)를 그대로 다시 쓰고 더한다. 기존 행은 모두 그대로 지난다(`join_workspace` 행을 만드는 코드는 없었다).

CREATE UNIQUE INDEX ux_access_request_join_pending
  ON access_request (workspace_id, requester_id) WHERE kind = 'join_workspace' AND status = 'pending';

ALTER TABLE access_request ADD CONSTRAINT ck_access_request_join_target
  CHECK (kind <> 'join_workspace' OR (requester_id IS NOT NULL AND node_id IS NULL));

ALTER TABLE audit_event DROP CONSTRAINT ck_audit_event_type;
ALTER TABLE audit_event ADD CONSTRAINT ck_audit_event_type CHECK (event_type IN (
  'account.login', 'account.security_changed',
  'workspace.member_invited', 'workspace.member_joined', 'workspace.member_removed', 'workspace.member_role_changed',
  'workspace.setting_changed', 'workspace.exported', 'workspace.deleted', 'workspace.restored',
  'page.permission_changed', 'page.publish_changed', 'page.permanently_deleted', 'page.restored_version',
  'admin.content_searched', 'admin.content_exported',
  'admin_role.created', 'admin_role.updated', 'admin_role.deleted', 'admin_role.assigned', 'admin_role.revoked',
  'moderation.page_taken_down', 'moderation.page_reinstated', 'moderation.publishing_blocked', 'moderation.publishing_unblocked',
  'workspace.member_add_requested',
  'workspace.guest_add_requested',
  'workspace.membership_requested'));
