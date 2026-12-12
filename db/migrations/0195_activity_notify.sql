-- 활동이 남으면 열린 업데이트 패널에 알린다 — UP-3 (F-11-04)
--
-- 정본: docs/research/00-canonical-data-model.md §3.7 런타임 구독 레지스트리("구독 시점 권한검사 + 권한 회수 시 서버 강제
--         unsubscribe") · §3.8 [보강] Updates 패널 [보강 UP-3]
--       본보기 0016_collab_notify.sql(NOTIFY 의 성질 — 커밋할 때만 · 같은 트랜잭션의 같은 페이로드는 한 번 · 8000 바이트 미만) ·
--       0063 db_rows(얇은 알림 — "바뀌었다"만)
--
-- 표를 만들지 않는다. 채널 `collab_activity` 에 **`워크스페이스id:페이지id`** 만 싣는다(둘 다 id — 받는 쪽이 다른 워크스페이스의 신호를 비용 없이
-- 거른다) — 무엇이 · 누가 · 어떤 종류인지는 싣지 않는다
-- (받는 쪽이 활동 읽기 길로 다시 읽고, 그 길이 권한을 본다). 새는 것은 "그 페이지에 활동이 있었다"는 사실 하나이고, 받는 쪽
-- (SSE 라우트)이 그 페이지를 볼 수 있는 사람에게만 넘긴다.
--
-- `activity_event` 는 연 단위 파티션 표(0020)다. PostgreSQL 11 부터 파티션 표의 부모에 건 행 트리거는 모든 파티션(앞으로 만들어지는
-- 것 포함 — 0074 의 보존 파티션 · DEFAULT)에 복제되어 돈다. 부모에 한 번만 건다. AFTER INSERT 이므로 활동을 남긴 트랜잭션이 커밋될
-- 때만 신호가 간다(롤백하면 안 간다).

CREATE FUNCTION collab_notify_activity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('collab_activity', NEW.workspace_id::text || ':' || NEW.page_id::text);
  RETURN NULL;
END $$;

COMMENT ON FUNCTION collab_notify_activity() IS
  'UP-3: 활동이 남으면 그 페이지의 열린 업데이트 패널(SSE)에게 "다시 읽어라"를 보낸다. 페이지 id 만 싣는다.';

CREATE TRIGGER tg_collab_activity_event
  AFTER INSERT ON activity_event
  FOR EACH ROW EXECUTE FUNCTION collab_notify_activity();
