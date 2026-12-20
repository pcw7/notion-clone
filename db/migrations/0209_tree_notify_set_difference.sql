-- 사이드바 트리 신호의 비교를 조인에서 차집합으로 — TN-1 (F-07-16 · F-02-08)
--
-- 정본: docs/research/00-canonical-data-model.md §3.7 [보강 TN-1] · [보강 ST-1]
--       본보기 0207_search_property_text.sql(전이 표끼리 EXCEPT)
--
-- 0204 의 `tree_notify_block_update` 는 새 행과 옛 행을 `JOIN … ON o.id = n.id` 로 견주었다. plpgsql 은 문장의 실행 계획을 **그 연결에서 처음 부를 때**
-- 세워 계속 쓴다. 전이 표가 한 행일 때(페이지 하나를 고친 문장) 세운 계획은 중첩 루프이고, 뒤이어 같은 연결이 서브트리를 한 문장으로 고치면 그 계획으로
-- N × N 번을 견준다 — 페이지 · 데이터베이스 옮기기가 꼭 그 차례다(옮긴 것 한 행 → 그 아래 전부). 10,000행에서 이 함수만 12.6초였다.
--
-- 차집합(EXCEPT)에는 중첩 루프 계획이 없다. 각 전이 표를 먼저 거른 뒤(사이드바에 없는 것 — 본문 블록 · 표의 행 — 은 여기서 빠진다) 남은 것만 견준다.
-- 같은 자리에서 5밀리초다. **언제 신호를 내는가는 바뀌지 않는다** — 보는 칸 · 종류 · 페이로드가 0204 와 같다.
--
--   came  사이드바에 보이는 행 가운데 새 모습이 옛 모습에 없는 것 — 칸이 바뀌었거나 새로 보이게 된 것(표의 행 → 페이지)
--   went  보이던 행이 안 보이게 된 것(페이지 → 표의 행 · 사이드바에 없는 종류)

CREATE OR REPLACE FUNCTION tree_notify_block_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (
      SELECT came.workspace_id
        FROM (
          SELECT id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, owner_user_id, lifecycle,
                 trashed_at, purge_after, properties -> 'title', format -> 'page_icon'
            FROM new_rows
           WHERE type IN ('page', 'database') AND parent_type <> 'data_source'
          EXCEPT
          SELECT id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, owner_user_id, lifecycle,
                 trashed_at, purge_after, properties -> 'title', format -> 'page_icon'
            FROM old_rows
           WHERE type IN ('page', 'database') AND parent_type <> 'data_source'
        ) came
      UNION
      SELECT went.workspace_id
        FROM (
          SELECT id, workspace_id FROM old_rows WHERE type IN ('page', 'database') AND parent_type <> 'data_source'
          EXCEPT
          SELECT id, workspace_id FROM new_rows WHERE type IN ('page', 'database') AND parent_type <> 'data_source'
        ) went
    ) w;
  RETURN NULL;
END $$;
