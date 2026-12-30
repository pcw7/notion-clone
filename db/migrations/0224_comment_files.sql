-- 댓글에 파일을 붙인다(최대 셋) — CA-1조각 (F-05-08)
--
-- 정본: docs/research/00-canonical-data-model.md §3.9 [보강 CA-1] · §3.10 `file`(불변식 FS1)
--       0018 `comment`(불변식 D2 · D3) · 0139 ② 참조 장부(칸의 트리거가 센다)
--
-- ① `comment.file_ids` — 붙은 파일의 id. 차례가 곧 보이는 차례다. 셋까지 · 같은 파일은 한 번 · NULL 없음 · 한 줄 배열.
--    배열이라 외래 키가 없다 — ③ 의 트리거가 "이 워크스페이스의 있는 파일인가"를 본다.
-- ② 불변식 D2 를 넓힌다 — 살아 있는 댓글은 글이 있거나 파일이 있다. D3 도 — 지운 댓글은 글도 파일도 남기지 않는다.
-- ③ 참조 장부 — 0139 와 같은 까닭으로 표의 트리거가 센다(답글 · 고치기 · 지우기 · 스레드 삭제와 페이지 영구 삭제의 CASCADE 가 모두 같은
--    문을 지난다). 붙이면 +1 · 빼면 −1. 바닥은 0. 파일이 없는 댓글에서는 WHEN 이 걸러 트리거가 아예 돌지 않는다.
--
-- 기존 행: `file_ids` 는 빈 배열이고 넓힌 CHECK 은 옛 행을 모두 받는다.

ALTER TABLE comment
  ADD COLUMN file_ids uuid[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT ck_comment_file_ids CHECK (
    file_ids = '{}'
    OR (
      array_ndims(file_ids) = 1 AND array_lower(file_ids, 1) = 1 AND cardinality(file_ids) <= 3
      AND array_position(file_ids, NULL) IS NULL
      AND (cardinality(file_ids) < 2 OR file_ids[1] <> file_ids[2])
      AND (cardinality(file_ids) < 3 OR (file_ids[1] <> file_ids[3] AND file_ids[2] <> file_ids[3]))
    )
  ),
  DROP CONSTRAINT ck_comment_shape,
  ADD CONSTRAINT ck_comment_shape CHECK (
    jsonb_typeof(rich_text) = 'array'
    AND (deleted_at IS NOT NULL OR jsonb_array_length(rich_text) > 0 OR cardinality(file_ids) > 0)
  ),
  DROP CONSTRAINT ck_comment_deleted_empty,
  ADD CONSTRAINT ck_comment_deleted_empty CHECK (deleted_at IS NULL OR (rich_text = '[]'::jsonb AND file_ids = '{}'));

COMMENT ON COLUMN comment.file_ids IS
  'CA-1 ①. 붙은 파일(file.id) — 차례대로, 셋까지. 참조 수는 트리거 comment_file_refs 가 센다.';

CREATE FUNCTION comment_file_refs() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  old_ids uuid[] := ARRAY[]::uuid[];
  new_ids uuid[] := ARRAY[]::uuid[];
  added uuid[];
  known int;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN old_ids := OLD.file_ids; END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN new_ids := NEW.file_ids; END IF;

  -- 두 댓글이 같은 파일들을 서로 반대 차례로 잡아 교착하지 않게 id 순으로 잠근다(0139 와 같다)
  PERFORM 1 FROM file WHERE id = ANY(old_ids || new_ids) ORDER BY id FOR NO KEY UPDATE;

  added := ARRAY(SELECT x FROM unnest(new_ids) x WHERE NOT (x = ANY(old_ids)));
  IF cardinality(added) > 0 THEN
    SELECT count(*) INTO known
      FROM file f JOIN discussion d ON d.id = NEW.discussion_id AND d.workspace_id = f.workspace_id
     WHERE f.id = ANY(added);
    IF known <> cardinality(added) THEN
      RAISE EXCEPTION '댓글에는 같은 워크스페이스의 있는 파일만 붙는다 (CA-1 ①)'
        USING ERRCODE = '23514', CONSTRAINT = 'ck_comment_file_known';
    END IF;
    UPDATE file SET ref_count = ref_count + 1 WHERE id = ANY(added);
  END IF;
  UPDATE file SET ref_count = GREATEST(ref_count - 1, 0)
   WHERE id = ANY(old_ids) AND NOT (id = ANY(new_ids));
  RETURN NULL;
END $$;

COMMENT ON FUNCTION comment_file_refs() IS
  'CA-1 ③. 댓글에 붙은 파일의 참조 수(file.ref_count) — 붙이면 +1 · 빼면 −1 · 댓글이 사라지면 −1. 파일 블록 · 아이콘 · 커버 · 파일 칸과 같은 장부.';

CREATE TRIGGER tg_comment_files_insert AFTER INSERT ON comment
  FOR EACH ROW WHEN (NEW.file_ids <> '{}') EXECUTE FUNCTION comment_file_refs();
CREATE TRIGGER tg_comment_files_update AFTER UPDATE OF file_ids ON comment
  FOR EACH ROW WHEN (OLD.file_ids IS DISTINCT FROM NEW.file_ids) EXECUTE FUNCTION comment_file_refs();
CREATE TRIGGER tg_comment_files_delete AFTER DELETE ON comment
  FOR EACH ROW WHEN (OLD.file_ids <> '{}') EXECUTE FUNCTION comment_file_refs();
