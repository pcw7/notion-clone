-- 사이드바 트리가 바뀌면 열린 사이드바에 알린다 — ST-1 (F-07-16 · F-05-01)
--
-- 정본: docs/research/00-canonical-data-model.md §3.7 런타임 구독 레지스트리("구독 시점 권한검사 + 권한 회수 시 서버 강제 unsubscribe") ·
--         [보강 ST-1] 사이드바 트리의 실시간 갱신
--       본보기 0195_activity_notify.sql(NOTIFY 의 성질 — 커밋할 때만 · 같은 트랜잭션의 같은 페이로드는 한 번 · 8000 바이트 미만) ·
--       0063 db_rows(얇은 알림 — "바뀌었다"만)
--
-- 표를 만들지 않는다. 채널 `workspace_tree` 에 **워크스페이스 id 하나**만 싣는다 — 무엇이 · 누가 바꿨는지는 싣지 않는다
-- (받는 쪽이 자기 권한으로 트리를 다시 읽는다). 새는 것은 "그 워크스페이스의 트리가 바뀌었다"는 사실 하나이고, 받는 쪽(SSE 라우트)이
-- 그 워크스페이스에 들어올 수 있는 사람에게만 넘긴다.
--
-- 사이드바에 보이는 것만 신호를 낸다 — 페이지 · 데이터베이스 블록(`type IN ('page','database')`)이고 **표의 행이 아닌 것**
-- (`parent_type <> 'data_source'` — 행은 사이드바에 없다 · `listPageTree` 와 같은 조건). 그 블록에서
--   만들기 · 지우기(INSERT · DELETE) · 종류 · 부모 · 순서 · 조상 경로 · 권한 범위 · 개인 루트의 주인 · lifecycle · 휴지통 시각 · 제목(`properties->'title'`) ·
--   아이콘(`format->'page_icon'`)
-- 이 바뀔 때다. **본문 글자 · 셀 값 · 그 밖의 칸(version · last_edited_at 등)** 은 신호를 내지 않는다 — 본문 편집이 페이지 행의 version 을
-- 올려도 신호는 가지 않는다. 데이터베이스의 아이콘은 `block` 이 아니라 `database.icon` 이라 그 표에도 건다.
--
-- 문장 수준 트리거(전이 표)다 — 한 문장이 여러 행을 바꿔도(하위 트리를 옮기면 조상 경로가 줄줄이 바뀐다) 신호 계산은 문장당 한 번이고,
-- 한 트랜잭션의 같은 워크스페이스 신호는 Postgres 가 커밋 때 하나로 합친다. 롤백하면 신호도 가지 않는다.
-- 전이 표는 열 목록과 같이 못 쓴다 — 그래서 UPDATE 는 함수 안에서 바뀐 칸을 직접 비교한다.

CREATE FUNCTION tree_notify_block_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (SELECT DISTINCT workspace_id FROM new_rows
           WHERE type IN ('page', 'database') AND parent_type <> 'data_source') w;
  RETURN NULL;
END $$;

CREATE FUNCTION tree_notify_block_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (SELECT DISTINCT workspace_id FROM old_rows
           WHERE type IN ('page', 'database') AND parent_type <> 'data_source') w;
  RETURN NULL;
END $$;

CREATE FUNCTION tree_notify_block_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (
      SELECT DISTINCT n.workspace_id
        FROM new_rows n
        JOIN old_rows o ON o.id = n.id
       WHERE (n.type IN ('page', 'database') OR o.type IN ('page', 'database'))
         AND (n.parent_type <> 'data_source' OR o.parent_type <> 'data_source')
         AND (   n.type          IS DISTINCT FROM o.type
              OR n.parent_type   IS DISTINCT FROM o.parent_type
              OR n.parent_id     IS DISTINCT FROM o.parent_id
              OR n.order_key     IS DISTINCT FROM o.order_key
              OR n.ancestor_path IS DISTINCT FROM o.ancestor_path
              OR n.perm_scope_id IS DISTINCT FROM o.perm_scope_id
              OR n.owner_user_id IS DISTINCT FROM o.owner_user_id
              OR n.lifecycle     IS DISTINCT FROM o.lifecycle
              OR n.trashed_at    IS DISTINCT FROM o.trashed_at
              OR n.purge_after   IS DISTINCT FROM o.purge_after
              OR (n.properties -> 'title')    IS DISTINCT FROM (o.properties -> 'title')
              OR (n.format     -> 'page_icon') IS DISTINCT FROM (o.format     -> 'page_icon'))
    ) w;
  RETURN NULL;
END $$;

CREATE FUNCTION tree_notify_database_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (
      SELECT DISTINCT b.workspace_id
        FROM new_rows n
        JOIN old_rows o ON o.id = n.id
        JOIN block b ON b.id = n.id
       WHERE n.icon IS DISTINCT FROM o.icon
         AND b.parent_type <> 'data_source'
    ) w;
  RETURN NULL;
END $$;

COMMENT ON FUNCTION tree_notify_block_update() IS
  'ST-1: 사이드바에 보이는 칸(제목 · 아이콘 · 부모 · 순서 · lifecycle …)이 바뀌면 그 워크스페이스의 열린 사이드바에 "다시 읽어라"를 보낸다. 워크스페이스 id 만 싣는다.';

CREATE TRIGGER tg_block_tree_notify_insert
  AFTER INSERT ON block
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION tree_notify_block_insert();

CREATE TRIGGER tg_block_tree_notify_update
  AFTER UPDATE ON block
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION tree_notify_block_update();

CREATE TRIGGER tg_block_tree_notify_delete
  AFTER DELETE ON block
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION tree_notify_block_delete();

CREATE TRIGGER tg_database_tree_notify_update
  AFTER UPDATE ON database
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION tree_notify_database_update();
