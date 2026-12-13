-- 게스트 추가 요청 — 정책이 멤버의 게스트 초대를 막았을 때 공유 패널에서 관리자에게 요청 (RQ-4 · F-06-15 · F-06-11)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 [보강 RQ-4] · §3.2 `security_policy.allow_member_request_add_guests`(0036 · 이 조각이 처음 읽는다) ·
--       §3.8 `notification` · `activity_event` · 끝 [보강] 감사 로그 ①
--       06-permissions-sharing.md F-06-15 *"게스트 초대 요청 | 멤버 | workspace owner | Allow members to request adding guests"*
--
-- 멤버의 게스트 초대가 정책(`allow_member_invite_guests`)으로 막혔을 때, 그 페이지를 공유할 수 있는 멤버가 "이 사람을 게스트로 들여 주세요" 한다.
-- 요청은 `access_request.kind = 'add_guest'`(0033 이 미리 둔 값) — 페이지(`node_id`) · 요청한 사람 · 레벨(`requested_level`: view · comment · edit) ·
-- 들일 이메일(`invitee_email` — 0201)을 갖는다. 페이지가 있으므로 인박스 알림이 된다(`notification.page_id` = 그 페이지).
--
--   · ux_access_request_pending 을 좁힌다 — (node_id, requester_id, kind) 대기 하나는 접근 · 편집 요청의 규칙이다. 게스트 요청은 한 사람이
--     같은 페이지에 이메일마다 여러 개를 낼 수 있으므로 `kind <> 'add_guest'` 로 비킨다(요청 쓰기의 ON CONFLICT 도 같은 술어를 쓴다)
--   · ux_access_request_add_guest_pending — 한 페이지 · 한 이메일에 대기 요청은 하나다(요청한 사람이 달라도)
--   · ck_access_request_add_guest_target  — 게스트 추가 요청은 페이지 · 요청한 사람 · 레벨이 있다
--   · 알림 종류 `guest_requested` · 활동 종류 `access.guest_requested` · 감사 종류 `workspace.guest_add_requested`
--
-- CHECK 목록은 가장 최근 정의(알림 · 활동 0200 · 감사 0201)를 그대로 다시 쓰고 더한다. 기존 행은 모두 그대로 지난다.

DROP INDEX ux_access_request_pending;
CREATE UNIQUE INDEX ux_access_request_pending
  ON access_request (node_id, requester_id, kind) WHERE status = 'pending' AND kind <> 'add_guest';

CREATE UNIQUE INDEX ux_access_request_add_guest_pending
  ON access_request (node_id, invitee_email) WHERE kind = 'add_guest' AND status = 'pending';

ALTER TABLE access_request ADD CONSTRAINT ck_access_request_add_guest_target
  CHECK (kind <> 'add_guest' OR (node_id IS NOT NULL AND requester_id IS NOT NULL AND requested_level IS NOT NULL));

ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check CHECK (kind IN (
  'mention', 'comment', 'comment_reply', 'page_update',
  'invite', 'reminder', 'person_property_assigned', 'suggestion',
  'access_requested', 'access_granted',
  'automation',
  'verification_expired',
  'template_repeat_paused',
  'page_taken_down', 'page_reinstated',
  'guest_requested'));

ALTER TABLE activity_event DROP CONSTRAINT activity_event_type_check;
ALTER TABLE activity_event ADD CONSTRAINT activity_event_type_check CHECK (type IN (
  'block.updated', 'property.updated', 'comment.created', 'user.mentioned',
  'page.created', 'page.moved', 'page.trashed',
  'suggestion.created', 'suggestion.accepted',
  'access.requested', 'access.granted',
  'reminder.fired',
  'person.assigned',
  'automation.notified',
  'verification.expired',
  'template_repeat.paused',
  'page.skill_changed',
  'moderation.taken_down', 'moderation.reinstated',
  'access.guest_requested'));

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
  'workspace.guest_add_requested'));
