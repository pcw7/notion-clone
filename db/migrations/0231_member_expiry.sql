-- 기한이 있는 임시 멤버 — 만료를 훑는 잡과 기한의 짝 (TM-1 · F-06-02)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 workspace_member · [보강 TM-1]
--
-- 열(`is_temporary` · `expires_at`)과 CHECK 둘(기한이 있어야 · `role='member'` 만)은 0003 부터 있다. 여기서 더하는 것은 둘이다.
--   ① scheduled_job.kind 에 'member_expiry' — 기한이 지난 임시 멤버를 내보내는 되풀이 잡
--   ② 기한은 임시 멤버에게만 — 지금까지의 CHECK 는 한쪽(임시면 기한)만 본다. 임시를 풀면서 기한을 남기면 다시 임시로 바꿀 때 옛 기한이 산다
-- CHECK 목록은 가장 최근 정의(잡 0221)를 그대로 다시 쓰고 더한다. 기존 행은 모두 그대로 지난다.

ALTER TABLE scheduled_job DROP CONSTRAINT ck_scheduled_job_kind;
ALTER TABLE scheduled_job ADD CONSTRAINT ck_scheduled_job_kind
  CHECK (kind IN ('version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch',
                  'automation_webhook', 'verification_expire', 'api_webhook_deliver', 'ai_autofill_dispatch', 'ai_autofill_schedule',
                  'ai_chat_file_gc', 'template_repeat_dispatch', 'notification_email_send', 'file_gc', 'automation_schedule_dispatch',
                  'member_expiry'));

ALTER TABLE workspace_member ADD CONSTRAINT ck_workspace_member_expiry_is_temporary CHECK (is_temporary OR expires_at IS NULL);
