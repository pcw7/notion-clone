-- 칸 쓰기의 비용 · 긴 글 칸 — CE-1 (F-03-17 · F-03-05)
--
-- 정본: docs/research/00-canonical-data-model.md §3.5 [보강 CE-1] · 불변식 R2
--
-- ① 관계의 **나가는 쪽**으로 찾는 인덱스. `page_cache_refresh`(0024)는 칸이 바뀔 때마다 `relation_edge` 를 `from_page_id` 로 읽는데, 앞머리가
--    `from_page_id` 인 인덱스가 없어 표 전체를 훑었다(기본 키는 `property_id` 가 앞이다). 엣지 10만 개에서 칸 하나에 약 3.5ms 였다.
--
-- ② 캐시 다시 만들기를 칸마다가 아니라 **문장마다 행 하나에 한 번**으로. 재생성은 그 행의 칸을 모두 읽어 새로 만드는 일이라, 20칸을 한 문장으로
--    넣으면 스무 번 가운데 마지막 것만 뜻이 있었다. 0014 머리말은 "셀 쓰기는 보통 한 번에 몇 개" 라 행 단위를 골랐다 — 데이터베이스 복제 ·
--    가져오기 · 타입 바꾸기가 한 문장에 수천 칸을 쓰면서 그 전제가 바뀌었다. 결과(캐시 · 검색 벡터)는 같고 `cache_version` 이 덜 오른다 — 그 값은
--    단조성만 뜻이 있다(0014). 유일한 쓰기자는 여전히 `page_cache_refresh` 하나다(R2).
--
--    개발 DB 실측(2026-12-23 · 엣지 10.4만): 칸당 3.72ms → ① 0.26ms → ①② 0.07ms.
--
-- ③ 글 칸의 b-tree 는 **앞 400글자**만 담는다. 0013 의 `ix_ppv_text` 는 글 전체를 담아, 눌리지 않는 긴 글(한글 약 900자부터)이 b-tree 한 항목의 상한
--    (2,704바이트)을 넘으면 칸 쓰기 자체가 거부됐다(54000). 400글자는 4바이트 글자로 채워도 1,600바이트다. "같다" 필터는 앞 400글자로 좁힌 뒤 전체를
--    견준다(`filter.ts`).

-- ── ① ────────────────────────────────────────────────────────────────

CREATE INDEX ix_relation_edge_from ON relation_edge (from_page_id);

-- ── ② ────────────────────────────────────────────────────────────────
--
-- 전이 표는 사건마다 이름이 다르다(INSERT 는 새 것 · DELETE 는 옛 것 · UPDATE 는 둘 다) — 트리거를 셋으로 나누고 함수 하나가 `TG_OP` 로 고른다.
-- UPDATE 가 칸을 다른 행으로 옮기면 두 행을 모두 다시 만든다. id 순으로 부르는 것은 겹치는 행을 쓰는 두 문장이 `page` 를 같은 차례로 잠그게
-- 하려는 것이다.

CREATE OR REPLACE FUNCTION page_cache_rebuild() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM page_cache_refresh(d.id) FROM (SELECT DISTINCT page_id AS id FROM new_rows ORDER BY 1) d;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM page_cache_refresh(d.id) FROM (SELECT DISTINCT page_id AS id FROM old_rows ORDER BY 1) d;
  ELSE
    PERFORM page_cache_refresh(d.id)
       FROM (SELECT page_id AS id FROM new_rows UNION SELECT page_id FROM old_rows ORDER BY 1) d;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION relation_cache_rebuild() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- 엣지는 **나가는 쪽** 행의 칸이다. 들어오는 쪽(to)의 칸은 거울상 엣지가 따로 바꾼다(E1).
  IF TG_OP = 'INSERT' THEN
    PERFORM page_cache_refresh(d.id) FROM (SELECT DISTINCT from_page_id AS id FROM new_rows ORDER BY 1) d;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM page_cache_refresh(d.id) FROM (SELECT DISTINCT from_page_id AS id FROM old_rows ORDER BY 1) d;
  ELSE
    PERFORM page_cache_refresh(d.id)
       FROM (SELECT from_page_id AS id FROM new_rows UNION SELECT from_page_id FROM old_rows ORDER BY 1) d;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER tg_page_cache_rebuild ON page_property_value;
CREATE TRIGGER tg_page_cache_rebuild_ins AFTER INSERT ON page_property_value
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION page_cache_rebuild();
CREATE TRIGGER tg_page_cache_rebuild_upd AFTER UPDATE ON page_property_value
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION page_cache_rebuild();
CREATE TRIGGER tg_page_cache_rebuild_del AFTER DELETE ON page_property_value
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION page_cache_rebuild();

DROP TRIGGER tg_relation_cache_rebuild ON relation_edge;
CREATE TRIGGER tg_relation_cache_rebuild_ins AFTER INSERT ON relation_edge
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION relation_cache_rebuild();
CREATE TRIGGER tg_relation_cache_rebuild_upd AFTER UPDATE ON relation_edge
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION relation_cache_rebuild();
CREATE TRIGGER tg_relation_cache_rebuild_del AFTER DELETE ON relation_edge
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION relation_cache_rebuild();

-- ── ③ ────────────────────────────────────────────────────────────────

DROP INDEX ix_ppv_text;
CREATE INDEX ix_ppv_text ON page_property_value (property_id, left(lower(text_value), 400) text_pattern_ops)
  WHERE text_value IS NOT NULL;
