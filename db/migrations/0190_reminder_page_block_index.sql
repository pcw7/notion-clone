-- 리마인더의 page_id · block_id 색인 — 본문 칩의 리마인더(80번 트랙 RM-2 · F-11-10)
--
-- 정본: docs/research/00-canonical-data-model.md §3.8 `reminder` · [보강 RM-2]
--       0072 `reminder`(색인은 `ux_reminder_property`(property_id IS NOT NULL 부분) · `ix_reminder_due` 둘뿐이었다)
--
-- ① `ix_reminder_page (page_id)` — 본문 투영이 매번 그 페이지의 칩 리마인더(`property_id IS NULL`)를 읽어 문서에 맞춘다
--    (`src/lib/block/chip-reminders.ts`). 0072 의 부분 UNIQUE 는 `property_id IS NOT NULL` 이라 이 조회에 쓰이지 않아, 색인이 없으면
--    **투영마다 표 전체를 훑는다**. 부분 색인(`WHERE property_id IS NULL`)이 아니라 전체로 둔다 — `page_id` FK(ON DELETE CASCADE)가
--    페이지를 물리 삭제할 때 찾는 길도 같은 색인이다(속성 리마인더도 포함).
-- ② `ix_reminder_block (block_id)` — `block_id` FK(ON DELETE CASCADE)는 투영이 본문 블록 행을 지울 때마다 리마인더를 찾는다. 색인이
--    없으면 블록 하나를 지울 때마다 표 전체를 훑는다(0072 부터 있던 것 — 칩이 생기면 표가 커진다).
--
-- 기존 행: 그대로(색인만).

CREATE INDEX ix_reminder_page ON reminder (page_id);
CREATE INDEX ix_reminder_block ON reminder (block_id);
