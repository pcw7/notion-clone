-- 자동화의 시각 트리거 "정한 시각마다" (AE-1 · F-08-09)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 AE-1] · [보강] 공용 스케줄러 · §3.5 [보강 RP-0] ① ② ⑤(규칙 · 시간대 · 놓친 회차)
--
-- ① `automation_trigger` 의 `type = 'schedule'` 은 0079 부터 있었다 — 규칙(`schedule` jsonb — 반복 템플릿과 같은 다섯 칸)에 더해 워커가 고를
--    **다음 회차**(`next_run_at`)와 마지막으로 실행한 회차(`last_run_at`)를 둔다. 시각 트리거에만 다음 회차가 있고(짝 CHECK), 마지막 회차는 늘
--    다음 회차보다 앞이다(같은 회차가 두 번 돌지 않는 바닥 — 0175 `ck_template_repeat_last` 와 같다).
-- ② 시각 트리거는 자동화마다 하나(부분 UNIQUE).
-- ③ 워커가 고르는 인덱스 — 다음 회차(시각 트리거만). 켜짐은 다른 표(`automation`)라 인덱스에 담지 못한다 — 꺼진 것은 워커가 다음 회차를
--    뒤로 밀어 앞에 쌓이지 않게 한다.
-- ④ scheduled_job.kind 에 'automation_schedule_dispatch'.
--
-- 기존 행: 새 칸은 NULL · `schedule` 트리거 행은 아직 없다(명령이 거절해 왔다) · kind 의 CHECK 은 넓히기만 한다.

ALTER TABLE automation_trigger
  ADD COLUMN next_run_at timestamptz NULL,
  ADD COLUMN last_run_at timestamptz NULL;

ALTER TABLE automation_trigger
  ADD CONSTRAINT ck_automation_trigger_next_run CHECK ((type = 'schedule') = (next_run_at IS NOT NULL)),
  ADD CONSTRAINT ck_automation_trigger_last_run CHECK (last_run_at IS NULL OR (next_run_at IS NOT NULL AND last_run_at < next_run_at));

CREATE UNIQUE INDEX ux_automation_trigger_schedule ON automation_trigger (automation_id) WHERE type = 'schedule';
CREATE INDEX ix_automation_trigger_due ON automation_trigger (next_run_at, id) WHERE type = 'schedule';

ALTER TABLE scheduled_job DROP CONSTRAINT ck_scheduled_job_kind;
ALTER TABLE scheduled_job ADD CONSTRAINT ck_scheduled_job_kind
  CHECK (kind IN ('version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch',
                  'automation_webhook', 'verification_expire', 'api_webhook_deliver', 'ai_autofill_dispatch', 'ai_autofill_schedule',
                  'ai_chat_file_gc', 'template_repeat_dispatch', 'notification_email_send', 'file_gc', 'automation_schedule_dispatch'));
