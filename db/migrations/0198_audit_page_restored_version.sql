-- 버전 되돌리기의 감사 이벤트 — 80번 트랙 VH-1 (F-11-02 · F-11-12)
--
-- 정본: docs/research/00-canonical-data-model.md §3.7 [보강 VH-1] · §3.8 끝 [보강] 감사 로그 ①
--
-- 감사 이벤트 종류 하나를 더한다 — `page.restored_version`(대상 = 되돌린 페이지). 버전 되돌리기가 실제로 본문을 바꿨을 때만 남는다
-- (no-op 은 남기지 않는다). 기존 CHECK 를 같은 목록 + 하나로 바꾼다.

ALTER TABLE audit_event DROP CONSTRAINT ck_audit_event_type;
ALTER TABLE audit_event ADD CONSTRAINT ck_audit_event_type CHECK (event_type IN (
  'account.login', 'account.security_changed',
  'workspace.member_invited', 'workspace.member_joined', 'workspace.member_removed', 'workspace.member_role_changed',
  'workspace.setting_changed', 'workspace.exported', 'workspace.deleted', 'workspace.restored',
  'page.permission_changed', 'page.publish_changed', 'page.permanently_deleted', 'page.restored_version',
  'admin.content_searched', 'admin.content_exported',
  'admin_role.created', 'admin_role.updated', 'admin_role.deleted', 'admin_role.assigned', 'admin_role.revoked'));
