-- 데이터베이스 설명 (DD-1 · F-03-01 · F-04-01)
--
-- 정본: docs/research/00-canonical-data-model.md §3.5 `database` · [보강 DD-1]
--
-- ① `database.description` — 제목 아래의 평문(줄바꿈은 된다 · 서식은 없다 — 이름이 평문인 것과 같다). 없으면 SQL NULL 하나이고 빈 글은 없다.
--    앞뒤 공백 없는 1~2,000자. 공백은 `[[:space:]]`(앱의 다듬기가 같은 글자를 더 떼어 낸다 — `description.ts`).
ALTER TABLE database ADD COLUMN description text;

ALTER TABLE database
  ADD CONSTRAINT ck_database_description CHECK (
    description IS NULL
    OR (char_length(description) BETWEEN 1 AND 2000
        AND description !~ '^[[:space:]]'
        AND description !~ '[[:space:]]$')
  );

COMMENT ON COLUMN database.description IS
  '데이터베이스 설명(DD-1) — 제목 아래의 평문. 없으면 NULL. 복제는 함께 가고 템플릿 · 내보내기 · 검색 색인에는 싣지 않는다.';

-- ② 이름처럼 열린 다른 화면에 닿는다 — 0204 의 데이터베이스 신호(아이콘)에 설명을 더한다. 트리거는 그대로이고 함수만 갈아 끼운다(문장 수준이라
--    문장당 비교 한 번이 는다). 채널에는 워크스페이스 id 만 실린다(설명의 글은 싣지 않는다 — 받는 쪽이 자기 권한으로 다시 읽는다).
CREATE OR REPLACE FUNCTION tree_notify_database_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (
      SELECT DISTINCT b.workspace_id
        FROM new_rows n
        JOIN old_rows o ON o.id = n.id
        JOIN block b ON b.id = n.id
       WHERE (n.icon IS DISTINCT FROM o.icon OR n.description IS DISTINCT FROM o.description)
         AND b.parent_type <> 'data_source'
    ) w;
  RETURN NULL;
END $$;
