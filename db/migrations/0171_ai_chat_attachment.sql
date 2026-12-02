-- AI 채팅에 파일 넣기 — 붙인 파일의 읽은 글 (64번 트랙 FI-1 · F-10-16 범위 A · F-10-17)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 FI-0] ① ② ③ ⑧ · [FI-1] · [보강 AI-1] ⑪(0148 의 대화 · 메시지)
--
-- ai_chat_attachment — 채팅에 붙인 파일 하나 = 한 줄. **원본 바이트는 두지 않는다**(FI-0 ①) — 올릴 때 한 번 읽은 글(≤ 204,800자 · 넘으면 앞만 +
-- 잘림 표지)과 이름 · 형식 · 올린 바이트 수만 둔다. 다시 읽으려면 다시 올린다. 읽지 못한 파일(암호 · 손상 · 빈 글 · 형식)은 줄이 아니다 — 올리기의
-- 거부(까닭과 함께)다.
--
--   · 주인 = (workspace_id, user_id) — 멤버십 FK(0148 과 같다). 대화에 묶이면 그 대화도 **같은 주인**이어야 한다 — 복합 FK
--     (session_id, workspace_id, user_id) → ai_chat_session(id, workspace_id, user_id) · 그 셋의 UNIQUE 를 더한다. 대화를 지우면 함께(CASCADE —
--     ⑪ "지우면 없어진다").
--   · 초안 = 아직 보내지 않은 것(session_id · message_id 둘 다 NULL) · 보내면 그 턴의 질문(사람의 메시지)에 묶인다(둘 다 NOT NULL) — 둘은 함께 있거나
--     없다(ck_ai_chat_attachment_bound). message_id 는 같은 대화의 메시지여야 한다 — 복합 FK (message_id, session_id) → ai_chat_message(id,
--     session_id) · 그 둘의 UNIQUE 를 더한다. 복합 FK 는 MATCH SIMPLE 이라 초안(NULL)은 보지 않는다.
--   · CHECK — 형식 여덟 · 바이트 1 ~ 20 MiB · 이름 1 ~ 255자(앞뒤 공백 · 제어 문자 없음) · 글 1 ~ 204,800자이고 공백만은 아니다. 글자 수는 생성 열
--     (목록이 글을 읽지 않고 보인다 · 어긋날 수 없다).
--   · 개수 — 메시지 넷 · 대화 스물 · 초안 스물(한 사람 · 한 워크스페이스): CHECK 로 쓸 수 없어 제약 트리거(0169 의 고정 10개와 같은 꼴 — 문장
--     끝에 센다 · 한 문장에 여럿을 넣거나 묶어도 걸린다). 명령이 그 사람의 잠금을 잡고 먼저 세므로 트리거는 마지막 그물이다.
--   · 인덱스 — 대화의 파일 · 그 사람의 초안(부분) · 메시지의 파일(메시지를 지울 때의 CASCADE 도 이것을 쓴다).
--
-- 기존 행: 없다(새 표). 더한 두 UNIQUE 는 PK 를 품으므로 기존 행이 늘 지난다.

ALTER TABLE ai_chat_session ADD CONSTRAINT uq_ai_chat_session_owner UNIQUE (id, workspace_id, user_id);
ALTER TABLE ai_chat_message ADD CONSTRAINT uq_ai_chat_message_session UNIQUE (id, session_id);

CREATE TABLE ai_chat_attachment (
  id           uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  user_id      uuid NOT NULL,
  session_id   uuid NULL,
  message_id   uuid NULL,
  name         text NOT NULL
               CONSTRAINT ck_ai_chat_attachment_name CHECK (char_length(name) BETWEEN 1 AND 255 AND name = btrim(name) AND name !~ '[[:cntrl:]]'),
  format       text NOT NULL
               CONSTRAINT ck_ai_chat_attachment_format CHECK (format IN ('text', 'markdown', 'csv', 'tsv', 'json', 'docx', 'pptx', 'xlsx')),
  bytes        integer NOT NULL
               CONSTRAINT ck_ai_chat_attachment_bytes CHECK (bytes BETWEEN 1 AND 20971520),
  content      text NOT NULL
               CONSTRAINT ck_ai_chat_attachment_content CHECK (char_length(content) BETWEEN 1 AND 204800 AND content ~ '[^[:space:]]'),
  chars        integer GENERATED ALWAYS AS (char_length(content)) STORED,
  truncated    boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_ai_chat_attachment_bound CHECK ((session_id IS NULL) = (message_id IS NULL)),
  CONSTRAINT fk_ai_chat_attachment_member FOREIGN KEY (workspace_id, user_id) REFERENCES workspace_member (workspace_id, user_id),
  CONSTRAINT fk_ai_chat_attachment_session FOREIGN KEY (session_id, workspace_id, user_id)
    REFERENCES ai_chat_session (id, workspace_id, user_id) ON DELETE CASCADE,
  CONSTRAINT fk_ai_chat_attachment_message FOREIGN KEY (message_id, session_id)
    REFERENCES ai_chat_message (id, session_id) ON DELETE CASCADE
);

CREATE INDEX ix_ai_chat_attachment_session ON ai_chat_attachment (session_id, created_at) WHERE session_id IS NOT NULL;
CREATE INDEX ix_ai_chat_attachment_drafts ON ai_chat_attachment (workspace_id, user_id, created_at) WHERE session_id IS NULL;
CREATE INDEX ix_ai_chat_attachment_message ON ai_chat_attachment (message_id) WHERE message_id IS NOT NULL;

CREATE FUNCTION ai_chat_attachment_limits() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.session_id IS NULL THEN
    IF (SELECT count(*) FROM ai_chat_attachment
         WHERE workspace_id = NEW.workspace_id AND user_id = NEW.user_id AND session_id IS NULL) > 20 THEN
      RAISE EXCEPTION 'ai_chat_attachment: 보내지 않은 파일은 한 사람에 20개까지다 (%)', NEW.user_id
        USING ERRCODE = 'check_violation', CONSTRAINT = 'tg_ai_chat_attachment_limits';
    END IF;
  ELSE
    IF (SELECT count(*) FROM ai_chat_attachment WHERE message_id = NEW.message_id) > 4 THEN
      RAISE EXCEPTION 'ai_chat_attachment: 한 메시지에 파일은 4개까지다 (%)', NEW.message_id
        USING ERRCODE = 'check_violation', CONSTRAINT = 'tg_ai_chat_attachment_limits';
    END IF;
    IF (SELECT count(*) FROM ai_chat_attachment WHERE session_id = NEW.session_id) > 20 THEN
      RAISE EXCEPTION 'ai_chat_attachment: 한 대화에 파일은 20개까지다 (%)', NEW.session_id
        USING ERRCODE = 'check_violation', CONSTRAINT = 'tg_ai_chat_attachment_limits';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER tg_ai_chat_attachment_limits
  AFTER INSERT OR UPDATE OF session_id, message_id ON ai_chat_attachment
  FOR EACH ROW EXECUTE FUNCTION ai_chat_attachment_limits();

COMMENT ON TABLE ai_chat_attachment IS
  'FI-1: AI 채팅에 붙인 파일 — 읽은 글만(원본 바이트 없음 · ≤ 204,800자). 초안(대화 · 메시지 NULL) → 보낸 질문에 묶인다. 주인만 읽는다 · 대화를 지우면 함께.';
