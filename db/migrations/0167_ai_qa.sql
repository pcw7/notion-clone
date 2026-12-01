-- AI Q&A — 검색에서 묻기 · 범위(팀스페이스 · 페이지 + 하위 · @) · 피드백 (63번 트랙 QA-1 · F-10-06)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 QA-0] ⑤ ⑥ · [보강 AI-1] ⑪(0148 의 대화 · 메시지)
--
-- Q&A 는 새 표가 아니다 — AI 채팅(0148)의 대화 · 메시지를 그대로 쓴다(QA-0 ①). 이 마이그레이션은 셋만 넓힌다:
--
-- ① ai_chat_session.scope 에 `{kind:'teamspace', teamspaceId}` — 워크스페이스 · 페이지와 같은 모양 규칙(다른 열쇠 없음 · id 는 소문자 uuid
--    글). 칸이 없으면 `->>` 가 NULL 이라 CHECK 이 통과하는 구멍은 0148 처럼 통째로 COALESCE(…, false).
-- ② ai_chat_message.mentions uuid[] — 그 턴에 `@` 로 더한 페이지(≤ 3 · NULL 원소 없음 · **질문에만**). FK 는 걸지 않는다 — 배열이고, 페이지가
--    영구 삭제돼도 질문의 기록은 남는다(다시 열 때 "볼 수 없는 페이지" · 출처 `sources` 의 pageId 와 같다).
-- ③ ai_chat_message.feedback(up | down | NULL) · feedback_at — **답에만** · 둘이 함께 있거나 함께 없다. 대화가 그 사람만의 것이라 칸 하나가 곧
--    "한 사람에 하나" 다(QA-0 ⑥).
--
-- 기존 행: 범위는 workspace · page 뿐(새 CHECK 을 지난다) · mentions 는 빈 배열 · feedback 은 NULL 로 시작한다.

-- ① 범위
ALTER TABLE ai_chat_session DROP CONSTRAINT ck_ai_chat_session_scope;
ALTER TABLE ai_chat_session ADD CONSTRAINT ck_ai_chat_session_scope CHECK (COALESCE(
  jsonb_typeof(scope) = 'object' AND scope - 'kind' - 'pageId' - 'teamspaceId' = '{}'::jsonb AND (
    (scope ->> 'kind' = 'workspace' AND NOT scope ? 'pageId' AND NOT scope ? 'teamspaceId')
    OR (scope ->> 'kind' = 'page' AND NOT scope ? 'teamspaceId' AND jsonb_typeof(scope -> 'pageId') = 'string'
        AND scope ->> 'pageId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    OR (scope ->> 'kind' = 'teamspace' AND NOT scope ? 'pageId' AND jsonb_typeof(scope -> 'teamspaceId') = 'string'
        AND scope ->> 'teamspaceId' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  ),
  false
));

-- ② @ 페이지
ALTER TABLE ai_chat_message
  ADD COLUMN mentions uuid[] NOT NULL DEFAULT '{}'::uuid[]
    CONSTRAINT ck_ai_chat_message_mentions CHECK (
      cardinality(mentions) <= 3 AND array_position(mentions, NULL) IS NULL AND (role = 'user' OR cardinality(mentions) = 0)
    );

-- ③ 피드백
ALTER TABLE ai_chat_message
  ADD COLUMN feedback text NULL
    CONSTRAINT ck_ai_chat_message_feedback CHECK (feedback IS NULL OR feedback IN ('up', 'down')),
  ADD COLUMN feedback_at timestamptz NULL,
  ADD CONSTRAINT ck_ai_chat_message_feedback_shape CHECK ((feedback IS NULL) = (feedback_at IS NULL) AND (feedback IS NULL OR role = 'assistant'));

COMMENT ON COLUMN ai_chat_message.mentions IS
  'QA-1: 그 턴에 @ 로 더한 페이지(≤ 3 · 질문에만) — 실을 때마다 지금 볼 수 있는지 다시 본다(못 보면 말없이 빠진다).';
COMMENT ON COLUMN ai_chat_message.feedback IS
  'QA-1: 답의 👍(up) · 👎(down) — 대화의 주인 한 사람의 것 · 바꾸고 지울 수 있다 · 어디에도 보내지 않는다.';
