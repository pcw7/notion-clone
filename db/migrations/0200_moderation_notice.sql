-- 운영 조치를 워크스페이스에 알린다 — 80번 트랙 MN-1 (F-17-09 · F-11-12)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 끝 [보강 MN-1] · [보강] 모더레이션 조치 ①⑤⑦ · §3.8 `notification` 표
--
-- ① activity_event.type 에 'moderation.taken_down' · 'moderation.reinstated' — 운영자가 페이지를 내렸다 · 되살렸다(payload 는 까닭 코드 하나 —
--    운영자 이름 · 메모 · 신고 내용을 싣지 않는다). 페이지 활동 목록 · 웹훅은 허용 목록(`PAGE_ACTIVITY_TYPES`)이라 이 종류는 섞이지 않는다.
-- ② notification.kind 에 'page_taken_down' · 'page_reinstated' — 그 페이지를 공유할 수 있는 사람(접근 요청의 승인자)의 인박스.
--    `notification.page_id` 는 NOT NULL 이라 워크스페이스 단위 일(게시 차단)은 알림이 아니라 감사 기록만 남는다(③).
-- ③ audit_event.event_type 에 'moderation.page_taken_down' · 'moderation.page_reinstated' · 'moderation.publishing_blocked' ·
--    'moderation.publishing_unblocked' — 운영자의 네 조치. 행위자가 없다(actor_user_id NULL — 운영자는 워크스페이스의 주체가 아니다 ·
--    이름 · 메모는 `moderation_action` 에만 있다).
--
-- 기존 목록을 그대로 다시 쓰고 더한다(0176 · 0179 · 0198 의 마지막 정의 + 새 값). 기존 행은 모두 그대로 지난다.

ALTER TABLE notification DROP CONSTRAINT notification_kind_check;
ALTER TABLE notification ADD CONSTRAINT notification_kind_check CHECK (kind IN (
  'mention', 'comment', 'comment_reply', 'page_update',
  'invite', 'reminder', 'person_property_assigned', 'suggestion',
  'access_requested', 'access_granted',
  'automation',
  'verification_expired',
  'template_repeat_paused',
  'page_taken_down', 'page_reinstated'));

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
  'moderation.taken_down', 'moderation.reinstated'));

ALTER TABLE audit_event DROP CONSTRAINT ck_audit_event_type;
ALTER TABLE audit_event ADD CONSTRAINT ck_audit_event_type CHECK (event_type IN (
  'account.login', 'account.security_changed',
  'workspace.member_invited', 'workspace.member_joined', 'workspace.member_removed', 'workspace.member_role_changed',
  'workspace.setting_changed', 'workspace.exported', 'workspace.deleted', 'workspace.restored',
  'page.permission_changed', 'page.publish_changed', 'page.permanently_deleted', 'page.restored_version',
  'admin.content_searched', 'admin.content_exported',
  'admin_role.created', 'admin_role.updated', 'admin_role.deleted', 'admin_role.assigned', 'admin_role.revoked',
  'moderation.page_taken_down', 'moderation.page_reinstated', 'moderation.publishing_blocked', 'moderation.publishing_unblocked'));
