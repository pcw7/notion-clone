-- AI 채팅 — 출처 여러 개 고르기: 범위에 페이지 · 팀스페이스를 함께 여럿 (63번 트랙 QA-4 · F-10-06 · F-10-17)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [QA-4] · [보강 QA-0] ⑤(0167 의 범위 모양)
--
-- ai_chat_session.scope 에 `{kind:'sources', pageIds:[uuid…], teamspaceIds:[uuid…]}` 를 더한다 — 고른 것이 **둘 이상**일 때만이다(하나면
-- 0167 의 `page` · `teamspace` · 없으면 `workspace` — 한 뜻에 한 꼴 · 앱의 `chatScopeOf`). 기존 행은 그대로 지난다(백필 없음).
--
--   · 두 열쇠 모두 배열이다(빈 배열은 된다 — 한쪽만 고를 수 있다) · 원소는 소문자 uuid 글 · 한 배열 안에서 겹치지 않는다 · 합 2 ~ 10.
--   · 꼴마다 열쇠 집합이 정해져 있다 — `sources` 는 kind · pageIds · teamspaceIds 만, 옛 꼴은 새 열쇠를 갖지 못한다(섞이지 않는다).
--   · 배열의 원소를 CHECK 안에서 보려면 함수가 필요하다(부분 질의를 못 쓴다) — 0149 의 `ai_model_ids_valid` 와 같은 IMMUTABLE plpgsql.
--     jsonb 를 배열이라 믿고 길이를 재면 배열이 아닐 때 던지므로(결정 281 ① — AND 의 평가 순서는 보장되지 않는다) 함수 안에서 모양을 먼저
--     차례로 본다. 객체가 아닌 범위에서 `-` 가 던지지 않게 바깥도 CASE 로 먼저 모양을 본다(0167 의 식은 글 · 숫자 범위에서 던졌다).
--   · NULL 이 통과하는 구멍(`->>` 가 NULL 이면 CHECK 이 통과한다)은 0148 · 0167 처럼 통째로 COALESCE(…, false).
--   · FK 는 걸지 않는다 — 배열이고, 페이지가 영구 삭제되거나 팀스페이스를 떠나도 대화의 범위는 남는다(다시 열 때 "볼 수 없음" — 제목 없이 ·
--     0167 의 mentions 와 같다).

CREATE FUNCTION ai_chat_scope_ids_valid(ids jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  e jsonb;
  seen text[] := ARRAY[]::text[];
BEGIN
  IF ids IS NULL OR jsonb_typeof(ids) <> 'array' THEN RETURN false; END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(ids) LOOP
    IF jsonb_typeof(e) <> 'string' THEN RETURN false; END IF;
    IF NOT ((e #>> '{}') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN RETURN false; END IF;
    IF (e #>> '{}') = ANY (seen) THEN RETURN false; END IF;
    seen := seen || (e #>> '{}');
  END LOOP;
  RETURN true;
END $$;

CREATE FUNCTION ai_chat_scope_sources_valid(scope jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF scope IS NULL OR jsonb_typeof(scope) <> 'object' THEN RETURN false; END IF;
  IF scope ->> 'kind' IS DISTINCT FROM 'sources' THEN RETURN false; END IF;
  IF scope - 'kind' - 'pageIds' - 'teamspaceIds' <> '{}'::jsonb THEN RETURN false; END IF;
  IF NOT ai_chat_scope_ids_valid(scope -> 'pageIds') THEN RETURN false; END IF;
  IF NOT ai_chat_scope_ids_valid(scope -> 'teamspaceIds') THEN RETURN false; END IF;
  RETURN jsonb_array_length(scope -> 'pageIds') + jsonb_array_length(scope -> 'teamspaceIds') BETWEEN 2 AND 10;
END $$;

COMMENT ON FUNCTION ai_chat_scope_sources_valid(jsonb) IS
  'QA-4: AI 채팅 범위의 출처 여러 개 — {kind:sources, pageIds, teamspaceIds} · 소문자 uuid · 배열마다 겹침 없음 · 합 2~10 (ck_ai_chat_session_scope).';

ALTER TABLE ai_chat_session DROP CONSTRAINT ck_ai_chat_session_scope;
ALTER TABLE ai_chat_session ADD CONSTRAINT ck_ai_chat_session_scope CHECK (COALESCE(
  CASE WHEN jsonb_typeof(scope) = 'object' THEN
    (scope ->> 'kind' = 'workspace' AND scope - 'kind' = '{}'::jsonb)
    OR (scope ->> 'kind' = 'page' AND scope - 'kind' - 'pageId' = '{}'::jsonb AND jsonb_typeof(scope -> 'pageId') = 'string'
        AND scope ->> 'pageId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    OR (scope ->> 'kind' = 'teamspace' AND scope - 'kind' - 'teamspaceId' = '{}'::jsonb AND jsonb_typeof(scope -> 'teamspaceId') = 'string'
        AND scope ->> 'teamspaceId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    OR (scope ->> 'kind' = 'sources' AND ai_chat_scope_sources_valid(scope))
  ELSE false END,
  false
));
