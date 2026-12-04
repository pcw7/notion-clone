-- AI 대화에서 쓴 스킬의 기록 — 68번 트랙 SK-3 (F-10-19)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 SK-3] ⑦ · 0167(`mentions` — 같은 관례)
--
-- ① ai_chat_message.skill_id uuid NULL — 그 턴에 사용자가 고른 스킬 페이지. **FK 는 걸지 않는다** — `mentions` 와 같은 이유다: 페이지가 영구
--    삭제돼도 질문의 기록은 남아야 하고(다시 열 때 "볼 수 없는 스킬") 단일 칸이라 `ON DELETE SET NULL` 은 "스킬을 썼다" 는 사실 자체를 지운다.
-- ② CHECK ck_ai_chat_message_skill — 사용자 메시지에만(role = 'user'). 답에 붙으면 거부.
--
-- 이 칸이 곧 F-10-19 가 권고한 `skill_invocation_log` 다(누가 = 메시지의 주인 · 언제 = 시각 · 무엇을 = skill_id) — 새 표를 만들지 않는다.
-- 기존 행은 NULL(스킬 없이 간 턴)로 시작한다.

ALTER TABLE ai_chat_message
  ADD COLUMN skill_id uuid NULL
    CONSTRAINT ck_ai_chat_message_skill CHECK (skill_id IS NULL OR role = 'user');

COMMENT ON COLUMN ai_chat_message.skill_id IS
  'SK-3: 그 턴에 사용자가 고른 스킬 페이지(질문에만) — FK 없음(영구 삭제돼도 기록은 남는다) · 다시 열 때 지금 볼 수 있을 때만 제목. 곧 skill_invocation_log.';
