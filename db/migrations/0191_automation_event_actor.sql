-- 값 슬롯 "현재 사용자" — DB 자동화가 트리거한 사람을 이벤트에 싣는다 (VS-1 · F-08-11)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강] 값 슬롯 ⑯ `from: { kind: 'actor' }` · 마이그레이션 0080(automation_event)
--
-- `automation_event.actor_user_id` — 그 창에서 **마지막으로 바꾼 사람**(창이 겹치면 덮는다). 사람이 없는 쓰기(시스템 · 폼 익명)는 NULL.
-- 사용자를 지우면 NULL 로 둔다(이벤트는 곧 지워지는 임시 묶음이다). 부모 행을 지울 때 훑지 않게 FK 칼럼에 부분 색인.
--
-- 기존 행: 칼럼을 NULL 로 더하기만 한다.

ALTER TABLE automation_event ADD COLUMN actor_user_id uuid NULL REFERENCES "user"(id) ON DELETE SET NULL;

CREATE INDEX ix_automation_event_actor ON automation_event (actor_user_id) WHERE actor_user_id IS NOT NULL;
