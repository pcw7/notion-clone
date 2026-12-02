-- AI 채팅 — 대화 검색 · 고정 (63번 트랙 QA-3 · F-10-17)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 QA-0] [QA-3] · [보강 AI-1] ⑪(0148 의 대화 · 메시지)
--
-- ① ai_chat_session.pinned_at — 고정한 시각(NULL = 고정하지 않았다). 대화가 그 사람만의 것(⑪)이라 칸 하나가 곧 "그 사람의 고정"이다(표를
--    따로 두지 않는다 — 피드백(0167)과 같은 까닭). 고정 칸의 차례는 이 시각이다(나중에 고정한 것이 위).
--    ck_ai_chat_session_pinned — 고정한 시각은 만든 시각 뒤(`ck_ai_chat_session_updated` 와 같은 규칙).
-- ② 한 사람 · 한 워크스페이스에 고정 10개까지(tg_ai_chat_session_pin_limit) — 개수는 CHECK 로 쓸 수 없어 제약 트리거다(0064 의 고정 속성
--    15개와 같은 꼴 · 문장 끝에 센다 — 한 문장에 여럿을 고정해도 걸린다). 명령(`setChatPinned`)이 그 사람의 잠금을 잡고 먼저 세므로 트리거는
--    마지막 그물이다.
-- ③ ix_ai_chat_session_pinned — 고정 칸을 읽는 부분 인덱스(고정한 것만).
-- ④ 검색 — pg_bigm GIN 둘: lower(title) · lower(content). 질의는 `lower(…) LIKE likequery(lower($q))` 다(식이 같아야 쓰인다 — 0056 과 같다).
--    pg_trgm 이 아니라 pg_bigm 인 까닭은 0012 그대로 — 한국어 두 글자 낱말("결재")은 3-gram 으로 걸리지 않는다. 질의는 늘 그 사람의 대화로
--    거른다(같은 WHERE · 남의 대화는 후보에도 들지 않는다). 메시지 갈래는 UNION 의 한쪽이라 플래너가 고른다 — 드문 낱말은 이 인덱스로 후보를
--    찾아 주인을 거르고, 흔한 낱말은 그 사람의 대화 목록(0148 `ix_ai_chat_session_list`)에서 메시지를 훑는다. 인덱스 없이 늘 훑으면 답이
--    20,000자까지 · 대화 수의 상한이 없어 쓸수록 느려진다(글자 하나 칠 때마다 그 사람의 글 전체).
--
-- 기존 행: 고정한 대화가 없다(NULL — 새 CHECK · 트리거를 지난다).

ALTER TABLE ai_chat_session ADD COLUMN pinned_at timestamptz NULL;

ALTER TABLE ai_chat_session ADD CONSTRAINT ck_ai_chat_session_pinned CHECK (pinned_at IS NULL OR pinned_at >= created_at);

-- ②
CREATE FUNCTION ai_chat_session_pin_limit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM ai_chat_session
       WHERE workspace_id = NEW.workspace_id AND user_id = NEW.user_id AND pinned_at IS NOT NULL) > 10 THEN
    RAISE EXCEPTION 'ai_chat_session: 고정한 대화는 한 사람에 10개까지다 (%)', NEW.user_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'tg_ai_chat_session_pin_limit';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER tg_ai_chat_session_pin_limit
  AFTER INSERT OR UPDATE OF pinned_at ON ai_chat_session
  FOR EACH ROW WHEN (NEW.pinned_at IS NOT NULL)
  EXECUTE FUNCTION ai_chat_session_pin_limit();

-- ③
CREATE INDEX ix_ai_chat_session_pinned ON ai_chat_session (workspace_id, user_id, pinned_at DESC) WHERE pinned_at IS NOT NULL;

-- ④
CREATE INDEX ix_ai_chat_session_title_bigm ON ai_chat_session USING gin (lower(title) gin_bigm_ops);
CREATE INDEX ix_ai_chat_message_content_bigm ON ai_chat_message USING gin (lower(content) gin_bigm_ops);

COMMENT ON COLUMN ai_chat_session.pinned_at IS
  '고정한 시각(QA-3) — NULL 은 고정하지 않았다. 고정 칸은 이 시각의 내림차순 · 한 사람 · 한 워크스페이스에 10개까지(tg_ai_chat_session_pin_limit).';
