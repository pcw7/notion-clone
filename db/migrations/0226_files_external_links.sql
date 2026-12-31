-- 파일과 미디어 속성(files)에 바깥 링크 — 칸의 모양 가드 · 참조 장부 — EF-1조각 (F-03-04 · F-09-08)
--
-- 정본: docs/research/00-canonical-data-model.md §3.5 [보강 PT-1] ⑨ [EF-1]
--       0139 의 두 함수를 바꾼다(트리거는 그대로다 — 이름과 서는 때가 같다).
--
-- ① 원소가 둘 중 하나다 — 올린 파일 `{id, name}` 또는 바깥 링크 `{name, url}`. 섞여도 되고 차례를 지킨다. 합쳐 20개 이하.
--    url 은 http · https · 2048자 이하이고 같은 주소는 한 칸에 한 번. 한 원소가 id 와 url 을 함께 가지면 받지 않는다.
-- ② 참조 장부는 **id 가 있는 원소만** 센다. 링크의 `->> 'id'` 는 NULL 이라, 거르지 않으면 `NOT (id = ANY(배열))` 이 NULL 이 되어 함께 든 올린
--    파일의 참조 수가 조용히 움직이지 않는다(덜 줄면 저장소에 남고, 덜 늘면 쓰는 파일이 지워진다).
--
-- 기존 행: 모두 `{id, name}` 이라 그대로 맞는다.

CREATE OR REPLACE FUNCTION page_property_value_files_shape() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  owner_type text;
  v jsonb := NEW.value;
  list jsonb;
  n int;
  uploaded int;
  ws uuid;
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  SELECT type::text INTO owner_type FROM property WHERE id = NEW.property_id;
  IF owner_type IS DISTINCT FROM 'files' THEN
    IF jsonb_typeof(v) = 'object' AND v ->> 'type' = 'files' THEN
      RAISE EXCEPTION '파일 값은 파일과 미디어 속성의 칸에만 선다 (property %)', NEW.property_id
        USING ERRCODE = '23514', CONSTRAINT = 'tg_ppv_files_shape';
    END IF;
    RETURN NEW;
  END IF;

  IF jsonb_typeof(v) <> 'object'
     OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v) k) IS DISTINCT FROM ARRAY['files', 'type']
     OR v ->> 'type' IS DISTINCT FROM 'files'
     OR jsonb_typeof(v -> 'files') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION '파일 칸의 모양이 아니다 (property %)', NEW.property_id
      USING ERRCODE = '23514', CONSTRAINT = 'tg_ppv_files_shape';
  END IF;

  list := v -> 'files';
  n := jsonb_array_length(list);
  IF n > 20 THEN
    RAISE EXCEPTION '파일 칸은 파일 20개까지다 (property %)', NEW.property_id
      USING ERRCODE = '23514', CONSTRAINT = 'tg_ppv_files_shape';
  END IF;

  -- 원소는 올린 파일 {id, name} 이거나 바깥 링크 {name, url} — 이름은 둘 다 1~255자
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(list) e(x)
     WHERE CASE
       WHEN jsonb_typeof(e.x) <> 'object' THEN true
       WHEN e.x ? 'url' THEN
         (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(e.x) k) IS DISTINCT FROM ARRAY['name', 'url']
         OR jsonb_typeof(e.x -> 'url') IS DISTINCT FROM 'string'
         OR e.x ->> 'url' !~* '^https?://.'
         OR length(e.x ->> 'url') > 2048
       ELSE
         (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(e.x) k) IS DISTINCT FROM ARRAY['id', 'name']
         OR jsonb_typeof(e.x -> 'id') IS DISTINCT FROM 'string'
         OR e.x ->> 'id' !~* uuid_re
     END
        OR jsonb_typeof(e.x -> 'name') IS DISTINCT FROM 'string'
        OR length(e.x ->> 'name') NOT BETWEEN 1 AND 255
  ) THEN
    RAISE EXCEPTION '파일 칸의 원소가 {id, name} 도 {name, url} 도 아니다 (property %)', NEW.property_id
      USING ERRCODE = '23514', CONSTRAINT = 'tg_ppv_files_shape';
  END IF;

  IF (SELECT count(DISTINCT CASE WHEN e.x ? 'id' THEN 'id:' || lower(e.x ->> 'id') ELSE 'url:' || (e.x ->> 'url') END)
        FROM jsonb_array_elements(list) e(x)) <> n THEN
    RAISE EXCEPTION '파일 칸에 같은 파일이나 같은 링크가 두 번 있다 (property %)', NEW.property_id
      USING ERRCODE = '23514', CONSTRAINT = 'tg_ppv_files_shape';
  END IF;

  -- 올린 파일은 그 행과 같은 워크스페이스의 것만 — 다른 워크스페이스의 id 를 적어 넣어도 받지 않는다
  SELECT count(*) INTO uploaded FROM jsonb_array_elements(list) e(x) WHERE e.x ? 'id';
  IF uploaded > 0 THEN
    SELECT workspace_id INTO ws FROM block WHERE id = NEW.page_id;
    IF (SELECT count(*) FROM file f
         WHERE f.workspace_id = ws
           AND f.id::text IN (SELECT lower(e.x ->> 'id') FROM jsonb_array_elements(list) e(x) WHERE e.x ? 'id')) <> uploaded THEN
      RAISE EXCEPTION '파일 칸에 이 워크스페이스의 파일이 아닌 id 가 있다 (property %)', NEW.property_id
        USING ERRCODE = '23514', CONSTRAINT = 'tg_ppv_files_shape';
    END IF;
  END IF;
  RETURN NEW;
END $$;

COMMENT ON FUNCTION page_property_value_files_shape() IS
  'PT-4 ① · EF-1 ①. 파일 칸은 {type, files:[…]} — 원소는 올린 파일 {id, name}(그 행과 같은 워크스페이스) 또는 바깥 링크 {name, url}(http · https · 2048자) · 중복 없음 · 합쳐 20개 이하 · 이름 1~255자.';

CREATE OR REPLACE FUNCTION page_property_value_files_refs() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  old_ids uuid[] := ARRAY[]::uuid[];
  new_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  -- 값의 타입 표지로 가른다 — 가드(위)가 파일 값은 파일 속성에만 서게 했다. 속성 행이 먼저 지워지는 CASCADE 에서도 읽을 수 있다.
  -- 바깥 링크는 셀 파일이 없다 — id 가 있는 원소만(NULL 이 섞이면 아래 두 UPDATE 의 NOT 이 NULL 이 된다)
  IF TG_OP IN ('UPDATE', 'DELETE') AND jsonb_typeof(OLD.value) = 'object' AND OLD.value ->> 'type' = 'files' THEN
    old_ids := ARRAY(SELECT (e.x ->> 'id')::uuid FROM jsonb_array_elements(OLD.value -> 'files') e(x) WHERE e.x ? 'id');
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND jsonb_typeof(NEW.value) = 'object' AND NEW.value ->> 'type' = 'files' THEN
    new_ids := ARRAY(SELECT (e.x ->> 'id')::uuid FROM jsonb_array_elements(NEW.value -> 'files') e(x) WHERE e.x ? 'id');
  END IF;
  IF old_ids = ARRAY[]::uuid[] AND new_ids = ARRAY[]::uuid[] THEN
    RETURN NULL;
  END IF;

  -- 두 칸이 같은 파일을 서로 반대 순서로 잡아 교착하지 않게 id 순으로 잠근다
  PERFORM 1 FROM file WHERE id = ANY(old_ids || new_ids) ORDER BY id FOR NO KEY UPDATE;
  UPDATE file SET ref_count = ref_count + 1
   WHERE id = ANY(new_ids) AND NOT (id = ANY(old_ids));
  UPDATE file SET ref_count = GREATEST(ref_count - 1, 0)
   WHERE id = ANY(old_ids) AND NOT (id = ANY(new_ids));
  RETURN NULL;
END $$;

COMMENT ON FUNCTION page_property_value_files_refs() IS
  'PT-4 ② · EF-1 ②. 파일 칸이 가리키는 올린 파일의 참조 수(file.ref_count) — 넣으면 +1 · 빼면 −1 · 칸이 사라지면 −1. 바깥 링크는 세지 않는다. 파일 블록 · 아이콘 · 커버와 같은 장부.';
