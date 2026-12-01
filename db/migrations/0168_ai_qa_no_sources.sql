-- AI Q&A — 빈 결과의 답(공급자를 부르지 않았다) (63번 트랙 QA-2 · F-10-06 · F-10-12)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 QA-0] [QA-2] · [보강 AI-1] ⑪(0148 의 메시지) · ④(게이트)
--
-- 근거가 꼭 있어야 하는 턴(검색 창에서 물은 것 · 팀스페이스 · 페이지 범위 · `@`)이 찾은 것이 없으면 공급자를 부르지 않는다. 예약은 `failed` 로
-- 닫히고(셈에 들지 않는다 — 응답을 쓰지 않았다) 답 자리에는 "찾은 페이지가 없습니다 …" 가 남는다. 그 답의 상태를 따로 둔다:
--
-- ① ck_ai_chat_message_status 에 `no_sources` — `failed`(공급자가 실패했다 · 받은 데까지)와 다르다. 같은 `failed` 로 두면 화면 · 이어 묻기가
--    빈 결과와 공급자의 실패를 글의 내용으로 가려야 한다(글을 고치면 지난 줄이 실패로 보인다).
-- ② ck_ai_chat_message_no_sources — 빈 결과의 답은 출처가 없고(`sources` 빈 배열) 토큰이 없고(부르지 않았다) 글이 있다(알림). 원장의 그 응답이
--    `failed` 인 것은 표를 건너는 일이라 여기서 걸지 않는다 — db 시험이 셈을 본다(`qa-blocks.db.test.ts`).
--
-- 기존 행: 상태는 completed · stopped · failed 뿐(새 CHECK 을 지난다).

ALTER TABLE ai_chat_message DROP CONSTRAINT ck_ai_chat_message_status;
ALTER TABLE ai_chat_message ADD CONSTRAINT ck_ai_chat_message_status
  CHECK (status IS NULL OR status IN ('completed', 'stopped', 'failed', 'no_sources'));

ALTER TABLE ai_chat_message ADD CONSTRAINT ck_ai_chat_message_no_sources CHECK (
  status IS DISTINCT FROM 'no_sources'
  OR (sources = '[]'::jsonb AND input_tokens IS NULL AND output_tokens IS NULL AND btrim(content) <> '')
);
