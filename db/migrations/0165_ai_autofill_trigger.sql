-- AI 자동 채우기 — 자동 트리거(페이지를 만들 때 · 고칠 때)의 위임 · 큐 · 멈춤 (62번 트랙 AF-2 · F-10-05 · F-10-12)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 AF-0] ③ ⑦ · [AF-2] · [보강] DB automation ①(위임) ⓑ(묶음) ·
--       [보강] 공용 스케줄러 · [보강 AI-1] ④(한도)
--
-- ① automation.kind 에 'ai_autofill' — 자동 트리거를 켠 속성마다 하나. 위임(`resolveDelegatedContext`)의 닻이다: created_by = 켠 사람.
--    주인은 그 속성(ck_automation_host 를 같은 이름으로 넓힌다) · 속성마다 하나(ux_automation_ai_autofill). 설정의 정본은 여전히
--    property.config.ai_autofill(언제 — trigger)이고 이 행은 "누구로 · 켜져 있나 · 왜 꺼졌나" 만 든다.
-- ② automation.disabled_reason 에 'no_access' — 켠 사람이 그 표를 더는 고칠 수 없다(떠났으면 기존 'creator_left').
-- ③ automation_event.attempts — 공급자가 바빠 다시 미룬 횟수(자동 채우기만 올린다 · DB automation 은 늘 0). 0 이상.
--    묶음은 DB automation 과 같은 표 · 같은 "모으는 것은 하나"(ux_automation_event_collecting)다 — (속성의 automation, 행)마다 하나.
-- ④ workspace_ai_setting.autofill_hold_until · autofill_hold_limit — 한도(ai_limit_reached)에 닿은 워크스페이스의 자동 채우기 큐를 그때까지
--    멈춘다(예약을 다시 묻지 않는다). 둘 다 있거나 둘 다 없다 · 한도는 넷(quota.ts 의 AiLimitKind).
-- ⑤ scheduled_job.kind 에 'ai_autofill_dispatch'(공용 워커의 열한 번째 소비자).
--
-- AF-2 는 ck_automation_run_autofill 을 넓히지 않는다 — 자동 실행의 기록도 automation_id 가 NULL 이다(속성에 매단다). 트리거를 수동으로
-- 돌리면 ① 의 행을 지우는데, 기록이 그 행을 가리키면 CASCADE 로 함께 사라지기 때문이다. 자동 실행은 origin 'automation' · actor = 켠 사람.
--
-- 기존 행: 'ai_autofill' automation · 멈춤이 없다 — CHECK 은 넓히기만 한다. attempts 는 0 으로 채운다.

-- ① automation 의 종류 · 주인
ALTER TABLE automation DROP CONSTRAINT ck_automation_kind;
ALTER TABLE automation ADD CONSTRAINT ck_automation_kind CHECK (kind IN ('button_block', 'button_property', 'db_automation', 'ai_autofill'));

ALTER TABLE automation DROP CONSTRAINT ck_automation_host;
ALTER TABLE automation ADD CONSTRAINT ck_automation_host CHECK (
  (kind IN ('button_property', 'ai_autofill') AND host_property_id IS NOT NULL AND host_data_source_id IS NULL AND host_page_id IS NULL)
  OR (kind = 'db_automation' AND host_data_source_id IS NOT NULL AND host_property_id IS NULL AND host_page_id IS NULL)
  OR (kind = 'button_block' AND host_page_id IS NOT NULL AND host_property_id IS NULL AND host_data_source_id IS NULL)
);

-- 자동 채우기를 켠 속성마다 하나(②의 버튼 속성과 같은 모양)
CREATE UNIQUE INDEX ux_automation_ai_autofill ON automation (host_property_id) WHERE kind = 'ai_autofill';

-- ② 꺼진 까닭
ALTER TABLE automation DROP CONSTRAINT ck_automation_disabled_reason_value;
ALTER TABLE automation ADD CONSTRAINT ck_automation_disabled_reason_value
  CHECK (disabled_reason IN ('creator_left', 'trigger_broken', 'failures', 'webhook_failed', 'no_access'));

-- ③ 다시 미룬 횟수
ALTER TABLE automation_event
  ADD COLUMN attempts int NOT NULL DEFAULT 0 CONSTRAINT ck_automation_event_attempts CHECK (attempts >= 0);

-- ④ 한도의 멈춤
ALTER TABLE workspace_ai_setting
  ADD COLUMN autofill_hold_until timestamptz NULL,
  ADD COLUMN autofill_hold_limit text NULL,
  ADD CONSTRAINT ck_workspace_ai_setting_autofill_hold CHECK (
    (autofill_hold_until IS NULL AND autofill_hold_limit IS NULL)
    -- 한도 칸이 NULL 이면 IN 이 NULL 이 되어 CHECK 을 통과한다 — IS NOT NULL 을 따로 건다(프로브가 잡은 구멍)
    OR (autofill_hold_until IS NOT NULL AND autofill_hold_limit IS NOT NULL AND autofill_hold_limit IN ('daily', 'window', 'month', 'trial'))
  );

-- ⑤ 일의 종류
ALTER TABLE scheduled_job DROP CONSTRAINT ck_scheduled_job_kind;
ALTER TABLE scheduled_job ADD CONSTRAINT ck_scheduled_job_kind
  CHECK (kind IN ('version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch',
                  'automation_webhook', 'verification_expire', 'api_webhook_deliver', 'ai_autofill_dispatch'));

COMMENT ON COLUMN automation_event.attempts IS
  'AI 자동 채우기(automation.kind = ai_autofill)의 묶음을 공급자가 바빠 다시 미룬 횟수(AF-2). 상한에서 버린다. DB automation 은 0.';
COMMENT ON COLUMN workspace_ai_setting.autofill_hold_until IS
  'AI 자동 채우기의 큐가 이때까지 멈춘다 — 예약이 한도(autofill_hold_limit)에 닿았다(AF-2). 지나면 무시한다(지우지 않는다).';
