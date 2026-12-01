-- AI 자동 채우기 — Custom Agent(지시 · 여러 속성 · 예약 · 활동 · 일시정지) (62번 트랙 AF-4 · F-10-05 · F-10-12)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [AF-4] · [AF-2] ① ③ · [보강 AF-0] ⑥ · [보강] 공용 스케줄러 ① ~ ⑤
--
-- 에이전트의 설정은 여전히 property.config.ai_autofill(kind 'agent' · targets · trigger 'schedule' · schedule · daily_cap)이다 — JSON 이라
-- CHECK 이 없다(받기 · 읽기가 `autofill-config.ts` 에서 본다). 이 마이그레이션은 상태 둘만 넓힌다:
--
-- ① automation.disabled_reason 에 'paused' — 사람이 자동 실행을 멈췄다(일시정지). 자동 채우기의 닻(kind 'ai_autofill')만 쓴다
--    (ck_automation_paused_kind — DB automation 의 끄기는 enabled 하나이고 까닭이 없다). 다시 저장해도 멈춘 채다(다시 시작만 푼다).
-- ② scheduled_job.kind 에 'ai_autofill_schedule' — 예약 트리거의 에이전트마다 한 줄(run_at = 다음 실행). 끝나면 다음 실행을 같은 키로
--    다시 넣는다(공용 스케줄러 ② — "살아 있는 것은 하나" 는 dedupe_key 의 부분 UNIQUE 가 지킨다). 그래서 이 종류는 **키가 꼭 있고**
--    payload 에 속성 id 가 있어야 한다(ck_scheduled_job_autofill_schedule) — 키 없는 줄은 같은 에이전트를 두 번 돌릴 수 있다.
--
-- 예약 실행의 묶음은 AF-2 의 표 automation_event 를 그대로 쓴다 — 예약을 기다리는 묶음은 window_end = 'infinity'(창이 끝나지 않는다 ·
-- 자동 실행의 디스패처가 잡지 않는다)이고, 예약 시각에 차례(created_at)로 N 개만 window_end 를 그 시각으로 당긴다. 칸 · CHECK 은 바꾸지
-- 않는다.
--
-- 기존 행: 'paused' 인 닻 · 'ai_autofill_schedule' 일은 없다 — CHECK 은 넓히기만 한다(새 CHECK 둘은 지금 행이 모두 지난다).

-- ① 멈춘 까닭
ALTER TABLE automation DROP CONSTRAINT ck_automation_disabled_reason_value;
ALTER TABLE automation ADD CONSTRAINT ck_automation_disabled_reason_value
  CHECK (disabled_reason IN ('creator_left', 'trigger_broken', 'failures', 'webhook_failed', 'no_access', 'paused'));
ALTER TABLE automation ADD CONSTRAINT ck_automation_paused_kind CHECK (disabled_reason IS DISTINCT FROM 'paused' OR kind = 'ai_autofill');

-- ② 예약의 일
ALTER TABLE scheduled_job DROP CONSTRAINT ck_scheduled_job_kind;
ALTER TABLE scheduled_job ADD CONSTRAINT ck_scheduled_job_kind
  CHECK (kind IN ('version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch',
                  'automation_webhook', 'verification_expire', 'api_webhook_deliver', 'ai_autofill_dispatch', 'ai_autofill_schedule'));
-- 속성 id 가 없으면 jsonb_typeof 가 NULL 이 되어 CHECK 을 통과한다 — IS NOT DISTINCT FROM 으로 거짓을 만든다(프로브가 잡은 구멍)
ALTER TABLE scheduled_job ADD CONSTRAINT ck_scheduled_job_autofill_schedule CHECK (
  kind <> 'ai_autofill_schedule' OR (dedupe_key IS NOT NULL AND jsonb_typeof(payload -> 'propertyId') IS NOT DISTINCT FROM 'string')
);

COMMENT ON CONSTRAINT ck_automation_paused_kind ON automation IS
  '일시정지(paused)는 AI 자동 채우기의 닻만 — 자동 실행(만들 때 · 고칠 때 · 예약)을 사람이 멈췄다. 수동은 그대로 된다(AF-4).';
COMMENT ON CONSTRAINT ck_scheduled_job_autofill_schedule ON scheduled_job IS
  '예약된 AI 자동 채우기 에이전트의 일 — 에이전트마다 하나(dedupe_key ai_autofill_schedule:<속성 id>) · payload.propertyId(AF-4).';
