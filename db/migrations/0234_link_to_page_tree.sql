-- LB-2 — 페이지 링크 블록이 사이드바에도 선다: 부분 색인과 트리 신호 (F-02-13 · F-07-16)
--
-- 정본: docs/research/00-canonical-data-model.md §3.4 [보강 LB-2] · [보강 LB-1] · §3.7 [보강 ST-1] · [보강 TN-1]
--       본보기 0213_page_tree_index.sql(부분 색인) · 0204 · 0209(트리 신호)
--
-- ① 색인. 사이드바의 읽기(`listPageTree` 의 `PAGE_TREE_LINKS_SQL`)는 모든 화면이 읽는데 링크 블록을 집을 색인이 없으면 워크스페이스의 본문 블록
--    전부를 훑거나 멘션까지 든 `link_edge` 를 훑는다. `live_block` 은 `lifecycle = 'live'` 하나를 건 뷰이고 본문 블록의 `lifecycle` 은 늘 'live' 다
--    (0006 `ck_lifecycle_page` — 휴지통에 든 페이지의 본문 블록도 'live' 다. 그런 링크는 든 페이지가 트리에 없어 걸러진다).
--
-- ② 신호. 링크 블록의 만들기 · 지우기 · 대상(`properties->'page_id'`) · 차례 · 부모 · 조상 경로 · 종류 · lifecycle 이 바뀌면 사이드바가 바뀐다.
--    **다른 본문 블록은 지금처럼 신호를 내지 않는다.** 함수의 가장 새 판은 insert · delete 가 0204, update 가 0209 다.
--    update 의 비교 칸은 페이지에도 같다 — 페이지 · 데이터베이스의 `properties` 에는 `page_id` 가 없어 언제 신호를 내는가는 그대로다.
--
-- 색인을 만드는 동안 블록의 쓰기가 멈춘다. `CONCURRENTLY` 로 하지 않는 까닭은 0155 와 같다.

CREATE INDEX ix_block_link_to_page ON block (workspace_id) WHERE lifecycle = 'live' AND type = 'link_to_page';

CREATE OR REPLACE FUNCTION tree_notify_block_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (SELECT DISTINCT workspace_id FROM new_rows
           WHERE (type IN ('page', 'database') AND parent_type <> 'data_source') OR type = 'link_to_page') w;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION tree_notify_block_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (SELECT DISTINCT workspace_id FROM old_rows
           WHERE (type IN ('page', 'database') AND parent_type <> 'data_source') OR type = 'link_to_page') w;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION tree_notify_block_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (
      SELECT came.workspace_id
        FROM (
          SELECT id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, owner_user_id, lifecycle,
                 trashed_at, purge_after, properties -> 'title', properties -> 'page_id', format -> 'page_icon'
            FROM new_rows
           WHERE (type IN ('page', 'database') AND parent_type <> 'data_source') OR type = 'link_to_page'
          EXCEPT
          SELECT id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, owner_user_id, lifecycle,
                 trashed_at, purge_after, properties -> 'title', properties -> 'page_id', format -> 'page_icon'
            FROM old_rows
           WHERE (type IN ('page', 'database') AND parent_type <> 'data_source') OR type = 'link_to_page'
        ) came
      UNION
      SELECT went.workspace_id
        FROM (
          SELECT id, workspace_id FROM old_rows WHERE (type IN ('page', 'database') AND parent_type <> 'data_source') OR type = 'link_to_page'
          EXCEPT
          SELECT id, workspace_id FROM new_rows WHERE (type IN ('page', 'database') AND parent_type <> 'data_source') OR type = 'link_to_page'
        ) went
    ) w;
  RETURN NULL;
END $$;
