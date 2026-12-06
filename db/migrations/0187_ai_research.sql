-- AI 조사(줄인 판) — 기능 `research` · 조사 답의 출처 16 (78번 트랙 RS-1 · F-10-10 · F-10-12)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 RS-1] · [보강 AI-1] ⑦(ai_usage 의 기능 목록) · [보강 QA-0](출처 저장)
--       10-ai-features.md F-10-10(조사 — 줄인 판: 질의 확장 → 병렬 검색 → 1회 종합 · 동기 30초)
--
-- ① ai_usage.feature 에 `research` — 조사 하나 = 응답 둘(① 질의 확장 · ③ 종합 — 근거가 없으면 하나). 단계마다 예약 → 호출 → 마감이라 원장의
--    줄도 단계마다 하나다. 목록은 닫힌 채 넓힌다(ck_ai_usage_feature 를 같은 이름으로 갈아 끼운다 — 0185 의 꼴).
-- ② ai_chat_message.sources 의 상한 8 → 16 — 조사의 답은 출처를 16까지 싣는다(보통의 채팅 · Q&A 는 코드에서 여전히 8까지). 같은 이름으로 갈아 끼운다
--    (ck_ai_chat_message_sources — 배열이고 길이 16 이하).

-- ① 기능 목록
ALTER TABLE ai_usage DROP CONSTRAINT ck_ai_usage_feature;
ALTER TABLE ai_usage ADD CONSTRAINT ck_ai_usage_feature CHECK (feature IN ('ask', 'edit', 'translate', 'block', 'chat', 'autofill', 'build', 'research'));

-- ② 조사 답의 출처
ALTER TABLE ai_chat_message DROP CONSTRAINT ck_ai_chat_message_sources;
ALTER TABLE ai_chat_message ADD CONSTRAINT ck_ai_chat_message_sources CHECK (jsonb_typeof(sources) = 'array' AND jsonb_array_length(sources) <= 16);
