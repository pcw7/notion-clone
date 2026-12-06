-- 파일 GC — 아무도 가리키지 않는 파일을 지우는 잡 (80번 트랙 GC-1 · F-09-08 · 불변식 FS1)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 `file` · [보강 GC-1]
--       0009 `file`(FS1 — `ref_count > 0` 은 지우지 않는다) · 0182 ④ 일의 종류 목록
--
-- ① 시계 — `file.unreferenced_at`: 참조가 0 이 된 때. **`created_at` 이 시계가 아니다** — 오래된 파일의 마지막 블록을 방금 지웠으면
--    (실행 취소할 수 있다) 바로 지우면 안 된다. 트리거(BEFORE INSERT OR UPDATE OF ref_count)가 쓴다:
--      · ref_count > 0 → NULL
--      · 0 이 아니었다가 0 이 된 때 · 0 으로 넣을 때 → now()  (넣을 때 값을 주면 그것 — 가져오기 · 시험)
--      · 이미 0 인 채 0 이면 그대로(0 → 0 UPDATE 가 시계를 밀지 않는다)
--    CHECK `ck_file_unreferenced_at` — `(ref_count = 0) = (unreferenced_at IS NOT NULL)`.
-- ② 있는 행의 백필 — ref_count = 0 이면 **이 마이그레이션의 시각**(시계는 지금부터 — 보수적).
-- ③ 색인 — 옛 `ix_file_unreferenced (workspace_id) WHERE ref_count = 0` 은 GC 가 쓰지 않는 모양이라 새 `ix_file_unreferenced_at`
--    (unreferenced_at, id) WHERE ref_count = 0 으로 **대신한다**(같은 부분 조건 · 고르는 순서가 시계다).
-- ④ 일의 종류 `file_gc` — 목록은 0182 ④ 를 그대로 옮기고 하나를 더한다.

ALTER TABLE file ADD COLUMN unreferenced_at timestamptz NULL;

UPDATE file SET unreferenced_at = now() WHERE ref_count = 0;

ALTER TABLE file ADD CONSTRAINT ck_file_unreferenced_at CHECK ((ref_count = 0) = (unreferenced_at IS NOT NULL));

CREATE FUNCTION tg_file_unreferenced_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.ref_count > 0 THEN
    NEW.unreferenced_at := NULL;
  ELSIF TG_OP = 'INSERT' THEN
    NEW.unreferenced_at := COALESCE(NEW.unreferenced_at, now());
  ELSIF OLD.ref_count > 0 THEN
    NEW.unreferenced_at := now();
  END IF;
  -- 이미 0 인 채 0 이면 NEW 가 OLD 값을 그대로 갖고 있다
  RETURN NEW;
END
$$;

CREATE TRIGGER tg_file_unreferenced_at
  BEFORE INSERT OR UPDATE OF ref_count ON file
  FOR EACH ROW EXECUTE FUNCTION tg_file_unreferenced_at();

DROP INDEX ix_file_unreferenced;
CREATE INDEX ix_file_unreferenced_at ON file (unreferenced_at, id) WHERE ref_count = 0;

COMMENT ON COLUMN file.unreferenced_at IS
  'GC-1: 참조가 0 이 된 때(트리거 tg_file_unreferenced_at) — GC 의 시계. ref_count > 0 이면 NULL(CHECK ck_file_unreferenced_at). created_at 이 아니다.';

ALTER TABLE scheduled_job DROP CONSTRAINT ck_scheduled_job_kind;
ALTER TABLE scheduled_job ADD CONSTRAINT ck_scheduled_job_kind
  CHECK (kind IN ('version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch',
                  'automation_webhook', 'verification_expire', 'api_webhook_deliver', 'ai_autofill_dispatch', 'ai_autofill_schedule',
                  'ai_chat_file_gc', 'template_repeat_dispatch', 'notification_email_send', 'file_gc'));
