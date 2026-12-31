-- 초대 링크의 감사 종류 둘 — 만들기(다시 만들기) · 끄기 (IL-1 · F-14-10)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 [보강 IL-1] · 끝 [보강] 감사 로그 ①
--
-- 링크로 들어온 사람은 지금의 `workspace.member_joined`(`via: 'invite_link'`)로 남는다 — 더하는 것은 링크를 만들고 끄는 일 둘뿐이다.
-- CHECK 목록은 가장 최근 정의(감사 0203)를 그대로 다시 쓰고 더한다. 기존 행은 모두 그대로 지난다.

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
  'workspace.membership_requested',
  'workspace.invite_link_created', 'workspace.invite_link_revoked'));
