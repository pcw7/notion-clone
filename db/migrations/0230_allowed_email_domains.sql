-- 허용 이메일 도메인의 모양과 찾기 색인 (DJ-1 · F-14-10 ③)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 [보강 DJ-1]
--
-- 열(`workspace.allowed_email_domains`)은 0001 부터 있고 지금까지 아무도 쓰지 않아 모든 행이 빈 배열이다. 여기서 더하는 것은 둘이다.
--   ① 모양 — 소문자 ASCII 도메인(국제화 도메인은 퓨니코드)만 · 점이 하나 이상 · NULL 원소 없음 · 열 개까지
--   ② 색인 — 로그인한 사람의 이메일 도메인으로 참여할 수 있는 워크스페이스를 찾는다(첫 화면마다 묻는다)
-- 공용 메일 도메인(gmail.com …)을 막는 것은 앱이 한다 — 목록이 바뀌는 것이라 제약에 넣지 않는다.

-- 배열의 원소를 하나씩 보려면 하위 질의가 필요한데 CHECK 에는 못 쓴다 — 함수로 싼다
CREATE FUNCTION email_domains_well_formed(domains text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE
SET search_path = pg_catalog, public
AS $$
  SELECT cardinality(domains) <= 10
     AND coalesce(bool_and(
           d IS NOT NULL
       AND length(d) <= 253
       AND d COLLATE "C" ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'), true)
    FROM unnest(domains) AS d
$$;

ALTER TABLE workspace ADD CONSTRAINT ck_workspace_allowed_email_domains
  CHECK (email_domains_well_formed(allowed_email_domains));

CREATE INDEX ix_workspace_allowed_email_domains ON workspace USING gin (allowed_email_domains)
  WHERE deleted_at IS NULL AND allowed_email_domains <> '{}';
