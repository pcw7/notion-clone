-- 조회 분석의 원본 · 페이지마다 나만 끄기 · 수집 스위치는 사람 전용 (조회 분석 VA-1 · F-17-02 · F-17-03)
--
-- 정본: docs/research/00-canonical-data-model.md §3.8 [보강 VA-0] ② ~ ⑨ · §2 엔티티 목록의 page_view · page_view_opt_out
--       · §3.1 의 workspace.analytics_enabled(0001) · §3.2 [AC-5] 의 "user".analytics_opt_out(0002)
--
-- ① page_view — 화면을 새로 연 한 번(②). 사람(user_id) 또는 공개 화면의 익명 방문자(visitor_hash — 쿠키의 워크스페이스별 sha256 hex ·
--    쿠키 값 · IP 는 저장하지 않는다 ⑧) 중 **꼭 하나**(CHECK). 게이트 셋(워크스페이스 · 계정 · 페이지)을 지난 것만 들어온다 — 꺼졌으면 행이
--    없다(④ · 쓰는 문장이 판정한다). 페이지를 물리 삭제하면 함께 사라진다(CASCADE). 계정은 묘비라 지워지지 않는다(R-3).
--    색인 둘: 한 페이지의 범위(날마다 · 조회자 · 60초 겹침 ③) · 워크스페이스의 범위(VA-3 · VA-4 의 보존 잡). 파티션 · 롤업은 두지 않는다(⑨).
-- ② page_view_opt_out — 페이지마다 나만 끄기(희소 — 끈 쌍만 ⑤). 페이지를 물리 삭제하면 함께 사라진다.
-- ③ 사람 전용(AC-4 의 `human_only_guard`) —
--      · page_view 의 INSERT — 토큰 행위자는 조회를 남기지 않는다(앱은 `isLoginSession` 으로 이미 거른다 — 그 검사를 잊은 코드의 안전망).
--        지우기는 막지 않는다(보존 잡 · 페이지 물리 삭제의 연쇄).
--      · page_view_opt_out 의 **직접 쓴 문장** — `pg_trigger_depth() = 0`. 페이지를 지울 때의 연쇄 삭제(외래 키 트리거 안 — 깊이 1)는 누가
--        지우든 지난다.
--      · workspace.analytics_enabled 의 UPDATE — 0159 의 workspace 트리거를 칸 하나 더해 다시 만든다(같은 함수).

-- ── ① 조회 ─────────────────────────────────────────────────────────────

CREATE TABLE page_view (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  -- type='page' 인 블록(쓰는 문장이 block 에서 고른다 — 다른 표를 보는 술어라 CHECK 으로 쓸 수 없다)
  page_id      uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
  user_id      uuid NULL REFERENCES "user"(id),
  visitor_hash text NULL,
  viewed_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT ck_page_view_viewer CHECK (num_nonnulls(user_id, visitor_hash) = 1),
  CONSTRAINT ck_page_view_visitor_hash CHECK (visitor_hash IS NULL OR visitor_hash ~ '^[0-9a-f]{64}$')
);

CREATE INDEX ix_page_view_page ON page_view (page_id, viewed_at);
CREATE INDEX ix_page_view_workspace ON page_view (workspace_id, viewed_at);

COMMENT ON TABLE page_view IS
  '조회 분석의 원본(VA-0) — 화면을 새로 연 한 번 · 사람 또는 익명 방문자 해시 중 하나 · 게이트 셋을 지난 것만(꺼졌으면 행이 없다) · 보존 365일(VA-4).';
COMMENT ON COLUMN page_view.visitor_hash IS
  '공개 화면의 익명 방문자 — sha256(''page_view:'' || workspace_id || '':'' || 쿠키 nc_visitor) hex. 쿠키 값 · IP 는 저장하지 않는다.';

-- ── ② 페이지마다 나만 끄기 ──────────────────────────────────────────────

CREATE TABLE page_view_opt_out (
  user_id      uuid NOT NULL REFERENCES "user"(id),
  page_id      uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, page_id)
);

COMMENT ON TABLE page_view_opt_out IS
  '페이지마다 내 조회 기록 끄기(VA-0 ⑤ · 노션의 Analytics → Settings → My view history) — 끈 쌍만. 사람 전용(직접 쓴 문장).';

-- ── ③ 사람 전용 ─────────────────────────────────────────────────────────

CREATE TRIGGER tg_human_only_actor BEFORE INSERT ON page_view
  FOR EACH ROW EXECUTE FUNCTION human_only_guard('person');

CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON page_view_opt_out
  FOR EACH ROW WHEN (pg_trigger_depth() = 0) EXECUTE FUNCTION human_only_guard('person');

DROP TRIGGER tg_human_only_actor ON workspace;
CREATE TRIGGER tg_human_only_actor BEFORE UPDATE OF plan_code, deleted_at, deleted_by, analytics_enabled ON workspace
  FOR EACH ROW EXECUTE FUNCTION human_only_guard();
