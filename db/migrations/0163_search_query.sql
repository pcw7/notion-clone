-- 워크스페이스 검색의 기록 — 검색 하나 · 그 검색에서 결과를 열었나 · 찾은 사람은 해시로만 (조회 분석 VA-5 · F-17-02)
--
-- 정본: docs/research/00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ① ② ③ · ⑨(보존) · §2 엔티티 목록의 search_query
--       17-ops-governance.md F-17-02 · 노션 도움말 workspace-analytics(Search 탭 — queries · searches · unique searches · click-through
--       rate · *"only queries searched by more than 1 user and more than once"*)
--
-- ① search_query — 검색 하나 = 사람이 검색창(빠른 찾기)에서 **멈춘** 말 하나. 화면이 정한다(글자를 칠 때마다 가는 질의는 세지 않는다):
--    결과가 선 뒤 1.5초 그대로이거나 그 전에 결과를 열었을 때 한 번 · 한 번 연 검색창에서 같은 말은 같은 검색(화면이 붙인 id — 다시 보내도
--    한 행이다). 결과를 열면 같은 행의 `opened_at`(클릭률의 분자). 남기는 자리는 `POST …/search/log` 하나다.
--    · 말은 정규화한 것만 — 공백을 접고 · 양끝을 자르고 · NFC · 소문자(한국어는 그대로). 두 글자 미만은 남기지 않는다(CHECK).
--    · 찾은 사람은 **이름 없이** — `searcher_hash` = HMAC-SHA256(AUTH_SECRET 에서 유도한 키, 'search:' ‖ 워크스페이스 ‖ ':' ‖ 사람) hex.
--      서로 다른 사람의 수만 셀 수 있다(분석 화면은 누가 찾았는지 보이지 않는다 · 사람마다로 내려가는 읽기가 없다). 키가 없으면 DB 만으로는
--      사람에게 되돌릴 수 없다 · 워크스페이스마다 값이 달라 워크스페이스를 건너 잇지 못한다.
--    · 게이트 — 로그인 세션 · 게스트가 아닌 멤버 · `workspace.analytics_enabled`(쓰는 문장이 같은 트랜잭션에서 읽는다 — 꺼졌으면 행이
--      없다). 조회 기록의 옵트아웃(계정 · 페이지)은 검색을 막지 않는다(노션의 옵트아웃은 *조회* 기록 — 편집 수와 같다 · [VA-3] ①).
--    · 색인 하나: 워크스페이스의 범위(검색 탭의 읽기 · 보존 잡). 사람 · 결과 페이지는 남기지 않는다(클릭률에 필요 없다).
-- ② 사람 전용(AC-4 의 `human_only_guard`) — INSERT · UPDATE(열기). 토큰 행위자는 검색을 남기지 못한다(앱은 `isLoginSession` 으로 이미
--    거른다 — 그 검사를 잊은 코드의 안전망). 지우기는 막지 않는다(보존 잡 — 365일).
-- ③ 보존 — 365일이 지난 행은 공용 워커의 데이터 수명 잡이 지운다(`page_view` · `page_edit` 와 같은 기한 · 한 판 5,000행 · VA-0 ⑨).

CREATE TABLE search_query (
  -- 화면이 그 검색에 붙인 난수 — 멈춤과 열기를 같은 행으로 잇는다(다시 보내도 한 행)
  id            uuid PRIMARY KEY,
  workspace_id  uuid NOT NULL REFERENCES workspace(id),
  searcher_hash text NOT NULL,
  query         text NOT NULL,
  searched_at   timestamptz NOT NULL DEFAULT now(),
  -- 이 검색에서 결과를 열었다(클릭률) — 한 번이면 그대로
  opened_at     timestamptz NULL,

  CONSTRAINT ck_search_query_searcher_hash CHECK (searcher_hash ~ '^[0-9a-f]{64}$'),
  -- 정규화한 말만 — 두 글자 이상 · 200자까지(검색의 상한) · 양끝 공백 · 겹친 공백 · 줄바꿈 · 탭 없음 · 소문자
  CONSTRAINT ck_search_query_text CHECK (
    char_length(query) BETWEEN 2 AND 200
    AND query = btrim(query)
    AND strpos(query, '  ') = 0
    AND query !~ '[\t\n\r]'
    AND query = lower(query)
  ),
  CONSTRAINT ck_search_query_opened CHECK (opened_at IS NULL OR opened_at >= searched_at)
);

CREATE INDEX ix_search_query_workspace ON search_query (workspace_id, searched_at);

COMMENT ON TABLE search_query IS
  '워크스페이스 검색의 기록(VA-5) — 멈춘 검색 하나 · 결과를 열었나 · 찾은 사람은 워크스페이스마다의 HMAC 해시만 · 수집 스위치를 지난 것만 · 보존 365일.';
COMMENT ON COLUMN search_query.searcher_hash IS
  '찾은 사람 — HMAC-SHA256(AUTH_SECRET 에서 유도한 키, ''search:'' || workspace_id || '':'' || user_id) hex. 사람의 id 는 저장하지 않는다.';

CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE ON search_query
  FOR EACH ROW EXECUTE FUNCTION human_only_guard();
