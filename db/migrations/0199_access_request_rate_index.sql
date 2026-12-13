-- 접근 요청 — 요청한 사람 단위의 수 제한이 쓰는 색인 (RQ-1 · F-06-15)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 [보강 RQ-1] ③ — 요청한 사람 하나가 한 워크스페이스에서
--       지난 1시간에 새로 만든 요청 10개 · 열린(pending) 요청 30개를 넘으면 새 요청을 받지 않는다(rate_limited).
--       06-permissions-sharing.md F-06-15 엣지 *"요청 폭주(스팸) — 요청자 · 페이지별 rate limit"*
--
-- 세는 질의는 (workspace_id, requester_id) 로 좁힌 뒤 created_at / status 를 본다. 0033 의 색인 둘은 모두 node_id 가 앞이라
-- 이 질의를 받지 못한다(요청마다 표 전체를 훑는다). 둘을 더한다.
--
--   · ix_access_request_rate — 지난 1시간 새 요청 수. (workspace_id, requester_id, created_at DESC)
--   · ix_access_request_open_by_requester — 열린 요청 수. pending 만 담는 부분 색인이라 결정된 옛 행이 쌓여도 작다.

CREATE INDEX ix_access_request_rate ON access_request (workspace_id, requester_id, created_at DESC);

CREATE INDEX ix_access_request_open_by_requester ON access_request (workspace_id, requester_id) WHERE status = 'pending';
