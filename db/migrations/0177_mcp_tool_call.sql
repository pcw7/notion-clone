-- MCP 서버의 도구 호출 기록 — MC-1 (67번 트랙 · F-09-19)
--
-- 정본: docs/research/00-canonical-data-model.md §3.1 [보강 MCP-1] ⑥ · §3.10 `mcp_tool_call`(`api_webhook_*` 옆)
--       09-api-integrations.md F-09-19 *"`mcp_tool_call_log` 는 선택이 아니라 필수다 — 에이전트가 한 일을 사후에 설명할 수 없으면 조직이 도입하지 못한다"*
--
-- ① 한 줄 = `tools/call` 하나. `tools/list` · `ping` · `server/discover` 는 남기지 않는다(도구를 부른 것이 아니다).
-- ② **인자 원문 · 검색어 · 결과를 남기지 않는다** — `args_digest` 는 (워크스페이스 · 도구 · 인자)의 HMAC-SHA256 hex 뿐이다
--    (키는 `AUTH_SECRET` 에서 유도 — 짧은 검색어를 sha256 사전 대입으로 되돌릴 수 없다 · 같은 인자의 되풀이를 알아볼 수만 있다).
--    무엇을 건드렸는지는 `target_id`(fetch 가 연 페이지 · 데이터베이스 id — 없으면 NULL)와 도구 이름이 말한다.
-- ③ 주인 = 토큰의 사람 · 그 워크스페이스 — `api_token` 의 `(id, workspace_id, user_id)` 를 복합 FK 로 가리킨다(`api_webhook_subscription` 과 같다).
--    토큰 행은 지우지 않는다(폐기만) — 그래서 CASCADE 가 없다. 기록은 토큰이 폐기된 뒤에도 남는다.
-- ④ status — `ok` · `error`(도구 안의 오류 `isError`) · `denied`(볼 수 없다 · 내보내기 정책이 막았다) · `rate_limited`(검색의 분당 상한).
-- ⑤ 보존 90일 — 공용 스케줄러 `data_retention` 이 지운다(`notification/retention.ts` ⑮). 인덱스는 지우는 질의 · 감사 화면의 두 질의의 모양.

CREATE TABLE mcp_tool_call (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspace(id),
  user_id      uuid NOT NULL REFERENCES "user"(id),
  api_token_id uuid NOT NULL,
  tool         text NOT NULL
               CONSTRAINT ck_mcp_tool_call_tool CHECK (tool ~ '^[A-Za-z0-9_.-]{1,64}$'),
  target_id    uuid NULL,
  status       text NOT NULL
               CONSTRAINT ck_mcp_tool_call_status CHECK (status IN ('ok', 'error', 'denied', 'rate_limited')),
  args_digest  text NOT NULL
               CONSTRAINT ck_mcp_tool_call_digest CHECK (args_digest ~ '^[0-9a-f]{64}$'),
  duration_ms  int NOT NULL
               CONSTRAINT ck_mcp_tool_call_duration CHECK (duration_ms >= 0),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fk_mcp_tool_call_token FOREIGN KEY (api_token_id, workspace_id, user_id) REFERENCES api_token (id, workspace_id, user_id)
);

CREATE INDEX ix_mcp_tool_call_workspace ON mcp_tool_call (workspace_id, created_at DESC);
CREATE INDEX ix_mcp_tool_call_token ON mcp_tool_call (api_token_id, created_at DESC);
