-- SL-1 — 페이지 트리와 휴지통 목록의 부분 색인 (정본 00-canonical-data-model.md §3.4 [보강 SL-1])
--
-- 사이드바의 트리(`listPageTree`)는 모든 화면이 읽는다. 쓸 만한 색인이 `ix_block_perm_scope` (workspace_id, perm_scope_id) 뿐이라 본문 블록까지
-- 워크스페이스의 블록을 모두 훑고 버렸다 — 페이지 5,000개에 본문 20만 블록이면 5,000행을 얻으려고 205,000행을 읽는다(134ms → 1ms).
-- 표의 행(`parent_type = 'data_source'`)은 트리에 서지 않으므로 싣지 않는다.
--
-- 색인을 만드는 동안 블록의 쓰기가 멈춘다(개발 DB 255만 블록에 2초 안팎). `CONCURRENTLY` 로 하지 않는 까닭은 0155 와 같다.

CREATE INDEX ix_block_page_tree ON block (workspace_id, perm_scope_id)
  WHERE lifecycle = 'live' AND type IN ('page', 'database') AND parent_type <> 'data_source';

-- 휴지통 목록은 삭제 루트만 본다(F-11-05). 0006 의 것은 `type = 'page'` 만 담아, 데이터베이스가 휴지통에 들어가게 된 뒤(T-1)로 목록이 이 색인을
-- 쓰지 못했다. 목록의 WHERE 와 같은 모양으로 바꾼다 — 함께 들어간 하위 페이지는 싣지 않아 더 작다.
DROP INDEX ix_block_trash;
CREATE INDEX ix_block_trash ON block (workspace_id, trashed_at DESC)
  WHERE lifecycle = 'trashed' AND type IN ('page', 'database') AND trash_root_id = id;
