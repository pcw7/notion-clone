-- 토큰마다 능력 고르기(읽기 전용 토큰) — MC-4 (67번 트랙 · F-09-02 · F-09-19 "프롬프트 인젝션")
--
-- 정본: docs/research/00-canonical-data-model.md §3.1 [보강 API-1] ⑮
--       09-api-integrations.md F-09-02 *"토큰 × capability × 페이지 공유"*
--
-- ① `api_token.capabilities` — 노션 통합의 능력과 같은 이름 · 뜻 일곱: read_content · update_content · insert_content · read_comments ·
--    insert_comments · read_users · read_user_emails. 토큰의 능력은 사람의 권한과 **곱**이다(둘 다 있어야 된다). 판정은 문에서 한다 —
--    `/v1` 은 `v1Route` · MCP 는 `server.ts`(코드가 정한다 · DB 는 값이 말이 되는지만 지킨다).
-- ② **기존 토큰은 전부**(지금과 같은 동작) — DEFAULT 가 일곱 모두다. 새 토큰도 고르지 않으면 전부.
-- ③ CHECK — 알려진 값만(`<@`) · 비지 않음 · 이메일은 `read_users` 를 전제(우리 `/v1/users` 가 이메일을 내준다 — 이메일 단계가 있는 까닭).
--    NULL 원소는 `<@` 가 거부한다(검증 프로브가 확인한다).
-- ④ 웹훅 배달이 능력이 모자란 이벤트를 건너뛰는 까닭 `capability_missing` 을 건너뜀의 까닭에 더한다(내용 이벤트는 `read_content` ·
--    코멘트 이벤트는 `read_comments` 가 없으면 보내지 않는다). 구독을 만들 때는 모자란 이벤트를 거부한다(앱 코드).

ALTER TABLE api_token
  ADD COLUMN capabilities text[] NOT NULL DEFAULT ARRAY[
    'read_content', 'update_content', 'insert_content', 'read_comments', 'insert_comments', 'read_users', 'read_user_emails'
  ]::text[];

ALTER TABLE api_token
  ADD CONSTRAINT ck_api_token_capabilities_known CHECK (
    capabilities <@ ARRAY[
      'read_content', 'update_content', 'insert_content', 'read_comments', 'insert_comments', 'read_users', 'read_user_emails'
    ]::text[]
  ),
  ADD CONSTRAINT ck_api_token_capabilities_nonempty CHECK (cardinality(capabilities) > 0),
  ADD CONSTRAINT ck_api_token_capabilities_emails CHECK (NOT ('read_user_emails' = ANY (capabilities)) OR 'read_users' = ANY (capabilities));

ALTER TABLE api_webhook_event DROP CONSTRAINT ck_api_webhook_event_skip_reason;
ALTER TABLE api_webhook_event
  ADD CONSTRAINT ck_api_webhook_event_skip_reason CHECK (skip_reason IN (
    'paused', 'disabled', 'not_verified', 'token_revoked', 'token_expired', 'access_lost', 'entity_not_visible',
    'webhooks_disabled', 'unseal_failed', 'capability_missing'
  ));
