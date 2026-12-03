-- 반복 템플릿 — 규칙 · 다음 회차 · 위임의 닻 (65번 트랙 RP-1 · F-08-04)
--
-- 정본: docs/research/00-canonical-data-model.md §3.5 [보강 RP-0] ① ~ ⑩ · §3.10 [보강] DB automation ①(위임) · [보강] 공용 스케줄러
--
-- ① automation.kind 에 'template_repeat' — 반복을 정한 템플릿마다 하나. 위임(`resolveDelegatedContext`)의 닻이다: created_by = 정한 사람.
--    주인은 그 템플릿 행(host_page_id — 버튼 블록과 같은 칸 · ck_automation_host 를 같은 이름으로 넓힌다) · 템플릿마다 하나
--    (ux_automation_template_repeat). 닻은 "누구로" 만 든다 — 늘 켜져 있고 꺼진 까닭이 없다(ck_automation_template_repeat_anchor). 멈춤은
--    template_repeat.paused_reason 한 곳에 있다(두 곳이면 어긋난다). 워크스페이스의 상한(200)을 세는 인덱스 하나.
-- ② template_repeat — 규칙(빈도 · 간격 · 시작일 · 시각(분) · 시간대) · 다음 회차(next_run_at) · 마지막 회차(last_run_at · last_page_id) ·
--    멈춘 까닭. id = 닻의 id — 복합 FK (id, anchor_kind) → automation (id, kind) 가 "닻이 반복의 닻이다" 를 지킨다(다른 automation 의 만든
--    사람으로 돌 수 없다 · 닻이 지워지면 함께). 템플릿이 영구히 지워지면 block → automation → template_repeat 로 함께 지워진다(CASCADE).
--    휴지통은 지우지 않는다 — 되살리면 이어진다(워커가 휴지통의 회차를 건너뛴다).
-- ③ 불변식 — 빈도마다 간격 상한(365일 · 52주 · 12달 · 10년) · 시각 0 ~ 1439분 · 시작일 2000 ~ 2999 · 시간대의 모양(0118 과 같다 — 진짜 이름인지는
--    앱이 Intl 로 본다) · **마지막 회차 < 다음 회차**(워커는 한 트랜잭션에서 페이지를 만들고 다음 회차를 지금 뒤로 민다 — 같은 회차가 두 번 서지
--    않는 바닥) · 멈춘 까닭과 시각은 함께.
-- ④ 워커가 고르는 인덱스 — 멈추지 않은 것의 다음 회차.
-- ⑤ scheduled_job.kind 에 'template_repeat_dispatch'(공용 워커의 열네 번째 소비자).
--
-- 기존 행: 새 표 · CHECK 은 넓히기만 한다 · 닻 CHECK 은 새 종류에만 걸린다 · (id, kind) 는 id 가 이미 유일하므로 늘 유일하다.

-- ① automation 의 종류 · 주인 · 닻
ALTER TABLE automation DROP CONSTRAINT ck_automation_kind;
ALTER TABLE automation ADD CONSTRAINT ck_automation_kind
  CHECK (kind IN ('button_block', 'button_property', 'db_automation', 'ai_autofill', 'template_repeat'));

ALTER TABLE automation DROP CONSTRAINT ck_automation_host;
ALTER TABLE automation ADD CONSTRAINT ck_automation_host CHECK (
  (kind IN ('button_property', 'ai_autofill') AND host_property_id IS NOT NULL AND host_data_source_id IS NULL AND host_page_id IS NULL)
  OR (kind = 'db_automation' AND host_data_source_id IS NOT NULL AND host_property_id IS NULL AND host_page_id IS NULL)
  OR (kind IN ('button_block', 'template_repeat') AND host_page_id IS NOT NULL AND host_property_id IS NULL AND host_data_source_id IS NULL)
);

ALTER TABLE automation ADD CONSTRAINT ck_automation_template_repeat_anchor
  CHECK (kind <> 'template_repeat' OR (enabled AND disabled_reason IS NULL));

-- 템플릿마다 하나 · 워크스페이스의 상한을 센다
CREATE UNIQUE INDEX ux_automation_template_repeat ON automation (host_page_id) WHERE kind = 'template_repeat';
CREATE INDEX ix_automation_template_repeat_workspace ON automation (workspace_id) WHERE kind = 'template_repeat';

-- 복합 FK 의 과녁(② — 반복의 줄은 반복의 닻만 가리킨다)
ALTER TABLE automation ADD CONSTRAINT ux_automation_id_kind UNIQUE (id, kind);

-- ② 규칙 · 회차 · 멈춤
CREATE TABLE template_repeat (
  id            uuid PRIMARY KEY,
  anchor_kind   text NOT NULL DEFAULT 'template_repeat'
                CONSTRAINT ck_template_repeat_anchor_kind CHECK (anchor_kind = 'template_repeat'),
  frequency     text NOT NULL
                CONSTRAINT ck_template_repeat_frequency CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
  every_n       int NOT NULL,
  start_date    date NOT NULL
                CONSTRAINT ck_template_repeat_start CHECK (start_date BETWEEN DATE '2000-01-01' AND DATE '2999-12-31'),
  time_of_day   smallint NOT NULL
                CONSTRAINT ck_template_repeat_time CHECK (time_of_day BETWEEN 0 AND 1439),
  time_zone     text NOT NULL
                CONSTRAINT ck_template_repeat_time_zone CHECK (length(time_zone) BETWEEN 1 AND 64 AND time_zone ~ '^[A-Za-z0-9_+/-]+$'),
  next_run_at   timestamptz NOT NULL,
  last_run_at   timestamptz NULL,
  last_page_id  uuid NULL REFERENCES block(id) ON DELETE SET NULL,
  paused_reason text NULL
                CONSTRAINT ck_template_repeat_paused_reason CHECK (paused_reason IN ('creator_left', 'no_permission', 'template_broken')),
  paused_at     timestamptz NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_template_repeat_anchor FOREIGN KEY (id, anchor_kind) REFERENCES automation (id, kind) ON DELETE CASCADE,
  CONSTRAINT ck_template_repeat_every CHECK (
    (frequency = 'daily' AND every_n BETWEEN 1 AND 365)
    OR (frequency = 'weekly' AND every_n BETWEEN 1 AND 52)
    OR (frequency = 'monthly' AND every_n BETWEEN 1 AND 12)
    OR (frequency = 'yearly' AND every_n BETWEEN 1 AND 10)
  ),
  CONSTRAINT ck_template_repeat_last CHECK (last_run_at IS NULL OR last_run_at < next_run_at),
  CONSTRAINT ck_template_repeat_paused CHECK ((paused_reason IS NULL) = (paused_at IS NULL))
);

-- ④ 워커가 고른다 — 멈추지 않은 것의 다음 회차
CREATE INDEX ix_template_repeat_due ON template_repeat (next_run_at) WHERE paused_reason IS NULL;

-- ⑤ 일의 종류
ALTER TABLE scheduled_job DROP CONSTRAINT ck_scheduled_job_kind;
ALTER TABLE scheduled_job ADD CONSTRAINT ck_scheduled_job_kind
  CHECK (kind IN ('version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch',
                  'automation_webhook', 'verification_expire', 'api_webhook_deliver', 'ai_autofill_dispatch', 'ai_autofill_schedule',
                  'ai_chat_file_gc', 'template_repeat_dispatch'));

COMMENT ON TABLE template_repeat IS
  'RP-1: 반복 템플릿 — 템플릿(automation kind template_repeat 의 host_page_id)마다 하나. 정한 사람(닻의 created_by)으로 회차마다 행 하나를 만든다.
   놓친 회차는 하나로 접힌다(가장 늦은 회차 하나 · 다음 회차는 지금 뒤). 만든 페이지는 DB automation 을 깨우지 않는다(origin repeat).';
COMMENT ON COLUMN template_repeat.time_of_day IS 'RP-1: 그 시간대의 벽시계 시각(분 · 0 ~ 1439). 서머타임의 없는 시각은 틈 길이만큼 뒤 · 두 번 있는 시각은 앞의 것.';
COMMENT ON COLUMN template_repeat.next_run_at IS 'RP-1: 다음 회차(UTC). 멈춘 동안은 낡을 수 있다 — 다시 정하면(PUT) 지금 뒤로 다시 센다.';
COMMENT ON COLUMN template_repeat.last_run_at IS 'RP-1: 마지막으로 페이지를 만든 회차(만든 시각이 아니다). 늘 next_run_at 보다 앞이다.';
COMMENT ON COLUMN template_repeat.paused_reason IS
  'RP-1: 멈춘 까닭 — creator_left(정한 사람이 떠났다) · no_permission(그 표에 행을 만들 수 없다) · template_broken(템플릿을 복제할 수 없다). 다시 정하면 풀린다.';
