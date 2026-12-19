-- 행의 속성 값 색인 — 전역 검색이 DB 행을 속성 값으로도 찾는다 · PS-1 (F-07-01)
--
-- 정본: docs/research/00-canonical-data-model.md §3.9 [보강] 데이터베이스 행의 제목 색인 ⑤ → [보강 PS-1 · 마이그레이션 0207] 행의 속성 값 색인
--       07-search-navigation.md F-07-01 *"검색 대상 — 페이지 제목 · 본문 · 데이터베이스 엔트리 이름과 property 값"*
--
-- 10p-1(0107) 부터 행은 이름으로 찾았다. 이 마이그레이션은 **속성 값**(예: 텍스트 속성 "메모" 에 적은 말)으로도 찾게 한다:
--
--   ① `search_document.prop_text` — 그 행의 "사람이 읽는 글을 담는 속성 값" 을 ' · ' 로 이은 한 줄(스니펫에 쓰인다 — 읽을 만하게).
--      종류는 `rich_text` · `url` · `email` · `phone_number` · `place`(이름) 다. 그 밖은 `page_property_value.text_value` 가 **사람의 글이 아니다**:
--      select · status · multi_select · people · files 는 옵션 · 사람 · 파일 **id** 를 담고(`property-types.ts` `deriveSidecars` — 옵션 이름을
--      바꿔도 셀이 안 낡게 하려고), number · date · checkbox 는 `text_value` 가 없다. relation 은 `relation_edge`, 수식 · 롤업은 `derived_value`
--      (파생)라 이 표에 없다. 제목 속성은 이미 `title_text` 다. 상한 5만 자 — 합쳐 `tsv` 를 넘지 않게(0012 머리말의 1MB 실측)
--   ② 유지는 **트리거**다. 0012 머리말은 "텍스트는 앱 · 트리거는 권한 축" 으로 갈랐다(앱이 권한 축을 복사하면 누락이 누출이 되므로). 이 칸은 권한이
--      아니라 **텍스트**인데도 트리거인 까닭: 셀을 쓰는 길이 많다(셀 쓰기 · 행 만들기 · 복제 · 템플릿 적용 · 가져오기 · 되돌리기 · 자동화 · 폼 응답 ·
--      공개 API · AI 채우기 …) — 앱이 자리마다 쓰게 하면 하나는 빠진다. 낡아도 새지 않는다(권한 축은 같은 행이 갖는다) — 다만 검색이 낡는다.
--      빠짐을 막는 쪽을 골랐다. 앱의 `search:reindex` 도 같은 집계(`search_prop_text_of`)를 쓴다
--   ③ 트리거 모양 — **문장 단위 + 전이 테이블**. PostgreSQL 16 은 한 트리거에 전이 테이블과 여러 이벤트를 함께 못 둔다 → INSERT · UPDATE · DELETE
--      셋. CSV 가져오기 수천 행이 한 문장이면 UPDATE 도 한 문장이다(행마다 수만 번이 아니다). 바뀐 행만 다시 모은다(셀 하나를 고치면 그 행만)
--      ⚠ 셀을 쓸 때마다 도는 길이다 — 집계가 **인덱스(`ix_ppv_by_page`)로만** 읽어야 한다. 처음에는 "NULL 이면 전부" 를 한 함수에 담았더니(`page_ids IS
--      NULL OR page_id = ANY (page_ids)`) 일반 계획이 인덱스를 못 써서 셀 하나에 표 전체를 훑었다(실측 55ms — 표가 클수록 는다). 그래서 전부를 모을 때도
--      id 를 넘긴다(⑥). 바뀐 글이 없으면 집계를 부르지 않는다
--   ④ 속성이 지워지거나(soft delete — 값은 남는다) 종류가 바뀌면 그 속성의 값을 가진 행을 다시 모은다(`property` 트리거). 지운 속성의 값으로는
--      찾지 않는다(`property.deleted_at IS NULL` 만 모은다)
--   ⑤ `tsv`(GENERATED) 식에 `prop_text` 를 weight C 로 더한다 — 식은 못 바꾸므로 컬럼을 지우고 다시 만든다(+ `ix_search_tsv`). 0012 의 길이 상한과
--      같은 까닭으로 `left()` 로 자른다. CJK 축은 `ix_search_prop_bigm`(gin_bigm_ops)
--   ⑥ 이미 있는 행을 채운다(백필) — 한 문장 UPDATE … FROM 집계
--
-- 템플릿 행(`page.is_template`)의 `prop_text` 도 채워진다 — 템플릿이 검색에서 빠지는 까닭은 색인 텍스트가 비어서가 아니라 **읽는 질의의 술어**
-- (`notTemplateRow` · 10p-1 ②)이기 때문이다. 그 술어는 어느 축이든 걸리므로 새 칸이 구멍을 열지 않는다.

ALTER TABLE search_document ADD COLUMN prop_text text NULL;

-- ── 집계 ─────────────────────────────────────────────────────────────
-- 페이지 id 들의 prop_text. 트리거 · 백필 · 앱의 재색인이 이 한 곳을 읽는다 — 규칙이 두 벌이 되지 않게. `page_id = ANY` 하나로 거른다(머리말 ③ ⚠).
CREATE FUNCTION search_prop_text_of(page_ids uuid[]) RETURNS TABLE (page_id uuid, prop_text text)
LANGUAGE sql STABLE AS $$
  SELECT v.page_id,
         left(string_agg(v.text_value, ' · ' ORDER BY pr.order_idx, pr.id), 50000)
    FROM page_property_value v
    JOIN property pr ON pr.id = v.property_id
   WHERE v.page_id = ANY (page_ids)
     AND v.text_value IS NOT NULL
     AND v.text_value <> ''
     AND pr.deleted_at IS NULL
     AND pr.type IN ('rich_text', 'url', 'email', 'phone_number', 'place')
   GROUP BY v.page_id
$$;

COMMENT ON FUNCTION search_prop_text_of(uuid[]) IS
  'PS-1. 행의 속성 값 색인(search_document.prop_text)의 유일한 집계 규칙. 사람이 읽는 글을 담는 종류만 — 옵션 · 사람 · 파일 id 는 넣지 않는다.';

-- 이 페이지들의 prop_text 를 다시 모아 쓴다. 값이 같으면 쓰지 않는다(tsv 재계산 · 행 판 올림을 아낀다).
CREATE FUNCTION search_prop_text_refresh(page_ids uuid[]) RETURNS void
LANGUAGE sql AS $$
  WITH t AS (
    SELECT u.id AS page_id, a.prop_text
      FROM unnest(page_ids) AS u(id)
      LEFT JOIN search_prop_text_of(page_ids) a ON a.page_id = u.id
  )
  UPDATE search_document s SET prop_text = t.prop_text
    FROM t
   WHERE s.doc_id = t.page_id AND s.prop_text IS DISTINCT FROM t.prop_text
$$;

-- ── 트리거: 셀(page_property_value) ───────────────────────────────────
CREATE FUNCTION tg_search_prop_text_ins() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[] := ARRAY(SELECT DISTINCT page_id FROM new_rows WHERE text_value IS NOT NULL);
BEGIN
  IF cardinality(ids) > 0 THEN PERFORM search_prop_text_refresh(ids); END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION tg_search_prop_text_del() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ids uuid[] := ARRAY(SELECT DISTINCT page_id FROM old_rows WHERE text_value IS NOT NULL);
BEGIN
  IF cardinality(ids) > 0 THEN PERFORM search_prop_text_refresh(ids); END IF;
  RETURN NULL;
END $$;

CREATE FUNCTION tg_search_prop_text_upd() RETURNS trigger LANGUAGE plpgsql AS $$
-- 글(text_value)이 바뀐 셀의 행만. 셀 키가 바뀐 경우도 양쪽 행이 걸린다.
DECLARE ids uuid[] := ARRAY(
  SELECT page_id FROM (
    (SELECT page_id, property_id, text_value FROM new_rows EXCEPT SELECT page_id, property_id, text_value FROM old_rows)
    UNION ALL
    (SELECT page_id, property_id, text_value FROM old_rows EXCEPT SELECT page_id, property_id, text_value FROM new_rows)
  ) changed WHERE text_value IS NOT NULL GROUP BY page_id);
BEGIN
  IF cardinality(ids) > 0 THEN PERFORM search_prop_text_refresh(ids); END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER tg_search_prop_text_ins AFTER INSERT ON page_property_value
  REFERENCING NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION tg_search_prop_text_ins();
CREATE TRIGGER tg_search_prop_text_upd AFTER UPDATE ON page_property_value
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION tg_search_prop_text_upd();
CREATE TRIGGER tg_search_prop_text_del AFTER DELETE ON page_property_value
  REFERENCING OLD TABLE AS old_rows FOR EACH STATEMENT EXECUTE FUNCTION tg_search_prop_text_del();

-- ── 트리거: 속성(property) — 지움(soft) · 되살림 · 종류 바꿈 ────────────
-- soft delete 는 값을 지우지 않으므로 셀 트리거가 못 본다. 지운 속성의 값으로는 찾지 않고, 되살리면 다시 찾는다.
CREATE FUNCTION tg_search_prop_text_prop() RETURNS trigger LANGUAGE plpgsql AS $$
-- 이름 · 순서만 바꾼 속성은 여기서 끝난다(셀 표를 읽지 않는다).
DECLARE props text[] := ARRAY(
  SELECT n.id FROM new_props n JOIN old_props o ON o.id = n.id
   WHERE (o.deleted_at IS NULL) <> (n.deleted_at IS NULL) OR o.type <> n.type);
BEGIN
  IF cardinality(props) > 0 THEN
    PERFORM search_prop_text_refresh(ARRAY(
      SELECT DISTINCT v.page_id FROM page_property_value v WHERE v.property_id = ANY (props) AND v.text_value IS NOT NULL));
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER tg_search_prop_text_prop AFTER UPDATE ON property
  REFERENCING OLD TABLE AS old_props NEW TABLE AS new_props FOR EACH STATEMENT EXECUTE FUNCTION tg_search_prop_text_prop();

-- ── 백필 · tsv · 인덱스 ───────────────────────────────────────────────
-- tsv 는 GENERATED 라 prop_text 를 채우면 행마다 재계산된다 — 먼저 지우고 채운 뒤 한 번에 다시 만든다.
DROP INDEX ix_search_tsv;
ALTER TABLE search_document DROP COLUMN tsv;

UPDATE search_document s SET prop_text = a.prop_text
  FROM search_prop_text_of(ARRAY(SELECT DISTINCT page_id FROM page_property_value WHERE text_value IS NOT NULL)) a
 WHERE s.doc_id = a.page_id;

-- 식은 0012 와 같고 속성 값(weight C)만 더한다. 길이 상한: 제목 1만 + 본문 10만 + 속성 5만 자 — 0012 머리말의 실측(고유 한글 토큰 20만 자 85.8%)
-- 안이다(16만 자 ≈ 69%).
ALTER TABLE search_document ADD COLUMN tsv tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('simple', coalesce(left(title_text, 10000), '')), 'A') ||
  setweight(to_tsvector('simple', coalesce(left(body_text, 100000), '')), 'B') ||
  setweight(to_tsvector('simple', coalesce(left(prop_text, 50000), '')), 'C')
) STORED;

CREATE INDEX ix_search_tsv ON search_document USING gin (tsv);
CREATE INDEX ix_search_prop_bigm ON search_document USING gin (prop_text gin_bigm_ops);

COMMENT ON COLUMN search_document.prop_text IS
  'PS-1(0207). 행의 속성 값 중 사람이 읽는 글(rich_text · url · email · phone_number · place 이름)을 '' · '' 로 이은 것. 쓰기자는 page_property_value /
   property 의 트리거(search_prop_text_of 의 집계) — 앱은 쓰지 않는다. 템플릿 행의 값도 담는다(빼는 것은 읽는 질의의 notTemplateRow).';
COMMENT ON COLUMN search_document.tsv IS
  '정본 §3.9 의 to_tsvector(lang, ...) GIN 인덱스 식의 대체물. 제목 A · 본문 B · 속성 값 C(0207). 한국어는 이 축으로 검색되지 않는다 — gin_bigm_ops
   (title_text · body_text · prop_text)가 그 축이다.';
