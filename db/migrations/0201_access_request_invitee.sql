-- 멤버 추가 요청 — 들일 사람의 이메일 칸 · 대기 요청의 유일성 · 감사 종류 하나 (RQ-3 · F-06-15 · F-14-10)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 [보강 RQ-3] — `access_request.kind` 의 `add_member`(0033 이 미리 둔 값) ·
--       §3.2 `security_policy.allow_member_request_add_members`(0036 · 이 조각이 처음 읽는다) · §3.8 끝 [보강] 감사 로그 ①
--       06-permissions-sharing.md F-06-15 *"멤버 추가 요청 | 멤버 | workspace owner / membership admin"*
--
-- 초대할 수 없는 멤버가 관리자에게 "이 사람을 들여 주세요" 한다. 들일 사람의 이메일은 새 칸 `invitee_email` 에 둔다 —
-- `requester_email` 은 요청한 사람의 칸이라 뜻이 어긋난다(아직 쓰는 곳이 없어 그대로 둔다).
--
--   · invitee_email         — 들일 사람의 이메일. `add_member` · `add_guest` 일 때만 있다(`ck_access_request_invitee`)
--   · ck_access_request_add_member_requester — 멤버 추가 요청은 요청한 사람이 있다(`requester_id` NOT NULL)
--   · ux_access_request_add_member_pending   — 한 이메일에 대기 중인 멤버 추가 요청은 워크스페이스에 하나다(요청한 사람이 달라도)
--   · 감사 종류 `workspace.member_add_requested` — 요청이 만들어진 때(메시지 글은 싣지 않는다). 기존 CHECK 를 같은 목록 + 하나로 바꾼다.

ALTER TABLE access_request ADD COLUMN invitee_email citext NULL;

ALTER TABLE access_request ADD CONSTRAINT ck_access_request_invitee
  CHECK ((kind IN ('add_member', 'add_guest')) = (invitee_email IS NOT NULL));

ALTER TABLE access_request ADD CONSTRAINT ck_access_request_add_member_requester
  CHECK (kind <> 'add_member' OR requester_id IS NOT NULL);

CREATE UNIQUE INDEX ux_access_request_add_member_pending
  ON access_request (workspace_id, invitee_email) WHERE kind = 'add_member' AND status = 'pending';

COMMENT ON COLUMN access_request.invitee_email IS
  'RQ-3 — 들일 사람의 이메일(add_member · add_guest 에만). requester_email 은 요청한 사람의 칸이다.';

ALTER TABLE audit_event DROP CONSTRAINT ck_audit_event_type;
ALTER TABLE audit_event ADD CONSTRAINT ck_audit_event_type CHECK (event_type IN (
  'account.login', 'account.security_changed',
  'workspace.member_invited', 'workspace.member_joined', 'workspace.member_removed', 'workspace.member_role_changed',
  'workspace.setting_changed', 'workspace.exported', 'workspace.deleted', 'workspace.restored',
  'page.permission_changed', 'page.publish_changed', 'page.permanently_deleted', 'page.restored_version',
  'admin.content_searched', 'admin.content_exported',
  'admin_role.created', 'admin_role.updated', 'admin_role.deleted', 'admin_role.assigned', 'admin_role.revoked',
  'moderation.page_taken_down', 'moderation.page_reinstated', 'moderation.publishing_blocked', 'moderation.publishing_unblocked',
  'workspace.member_add_requested'));
