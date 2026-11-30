-- 편집 수의 원본 — 한 사람 · 한 페이지 · 1분 창 · 워크스페이스 분석의 요금제 (조회 분석 VA-3 · F-17-02)
--
-- 정본: docs/research/00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3] ① ② ③ · §2 엔티티 목록의 page_edit · §3.10 plan_entitlement
--       17-ops-governance.md F-17-02 · 노션 도움말 workspace-analytics *"A page edit is all of a user's changes to a page within a
--       1-minute window"*
--
-- ① page_edit — 편집 하나 = 한 사람이 한 페이지에 한 바꿈들의 **60초 창**(노션의 1분 창 · 조회의 겹침 ③ 과 같은 단위). 창은 남은 행에서
--    시작한다 — 같은 사람 · 같은 페이지의 60초 안에 행이 있으면 새로 남기지 않는다(쓰는 문장 안의 `NOT EXISTS` · 조회와 같다). 남기는
--    자리는 활동 기록이 "편집"(`block.updated` · `property.updated`)을 남기는 네 명령이다 — 본문(협업 서버 · 공개 API 의 블록) · 제목 ·
--    셀. 그 쓰기의 트랜잭션 안에서 함께 남는다(편집이 롤백되면 편집 수도 없다).
--    · 개인 토큰(API)으로 한 편집도 그 사람의 편집이다 — `via_api` 는 칸의 기본값이 행위자 설정을 읽는다(AC-4 · 0159 · 잊을 수 없다).
--      60초 창의 첫 바꿈이 정한다(창 안에서 길이 섞이면 첫 것).
--    · 위임(자동화)은 남기지 않는다(앱 — 사람이 한 일이 아니다 · 조회와 같다).
--    · 조회 기록의 옵트아웃(계정 · 페이지)과 워크스페이스의 수집 스위치는 편집 수를 막지 않는다 — 노션의 옵트아웃은 *조회* 기록이고, 편집은
--      이미 버전 기록 · 마지막 편집 · 활동에 이름으로 남는다(새로 드러나는 것이 없다). 스위치가 꺼졌으면 **읽기**가 비운다(VA-0 ④ 의 "Save
--      and display" — 워크스페이스 분석 화면 전체).
--    색인 둘: 한 페이지 · 한 사람의 60초 창(쓰는 문장)과 페이지의 범위(VA-4 의 콘텐츠 탭) · 워크스페이스의 범위(멤버 탭 · VA-5 의 보존 잡).
--    페이지를 물리 삭제하면 함께 사라진다(CASCADE). 계정은 묘비라 지워지지 않는다(R-3).
-- ② 편집한 사람은 사람(`type='person'`)만 — 봇 · 에이전트의 행이 들어오지 못한다(다른 표를 보는 술어라 CHECK 으로 쓸 수 없다 — 트리거).
--    토큰 행위자는 막지 않는다(①). 23514 · `CONSTRAINT = 'tg_page_edit_person'`.
-- ③ 요금제 키 `analytics.workspace`(boolean · Enterprise 만) — 설정 → 분석(워크스페이스 분석)을 **읽는다**. 정본 §3.10 의 필수 키 목록의
--    `workspace_analytics` 를 코드의 점 표기로(`audit_log` → `audit.log` 와 같다). 쌓는 것(조회 · 편집)은 요금제와 무관하다 — 올린 뒤 지난
--    기록을 본다. 모든 요금제가 키를 같은 종류로 갖는다(`billing.db.test.ts` ①).

CREATE TABLE page_edit (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  -- type='page' 인 블록(쓰는 문장이 block 에서 고른다 — DB 행 페이지도 자기 편집이다)
  page_id      uuid NOT NULL REFERENCES block(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES "user"(id),
  edited_at    timestamptz NOT NULL DEFAULT now(),
  via_api      boolean NOT NULL DEFAULT actor_via_api()
);

CREATE INDEX ix_page_edit_page ON page_edit (page_id, user_id, edited_at);
CREATE INDEX ix_page_edit_workspace ON page_edit (workspace_id, edited_at);

COMMENT ON TABLE page_edit IS
  '편집 수의 원본(VA-3) — 한 사람 · 한 페이지의 60초 창 하나가 한 행(노션의 1분 창) · 활동 기록의 편집과 같은 자리에서 · 보존 365일(VA-5).';
COMMENT ON COLUMN page_edit.via_api IS
  '개인 토큰(공개 API)으로 한 편집인가(AC-4) — 기본값이 행위자 설정을 읽는다. 60초 창의 첫 바꿈이 정한다.';

-- ── ② 편집한 사람은 사람만 ──────────────────────────────────────────────

CREATE FUNCTION page_edit_person_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "user" WHERE id = NEW.user_id AND type <> 'person') THEN
    RAISE EXCEPTION '편집 수(page_edit)에 사람이 아닌 사용자(%)의 행', NEW.user_id
      USING ERRCODE = '23514', CONSTRAINT = 'tg_page_edit_person';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER tg_page_edit_person BEFORE INSERT OR UPDATE OF user_id ON page_edit
  FOR EACH ROW EXECUTE FUNCTION page_edit_person_guard();

-- ── ③ 요금제 ─────────────────────────────────────────────────────────────

INSERT INTO plan_entitlement (plan_id, key, kind, value)
SELECT p.id, 'analytics.workspace', 'boolean', v.value
  FROM plan p
  JOIN (VALUES ('free', 'false'::jsonb), ('plus', 'false'::jsonb), ('business', 'false'::jsonb), ('enterprise', 'true'::jsonb)) AS v(code, value)
    ON v.code = p.code;
