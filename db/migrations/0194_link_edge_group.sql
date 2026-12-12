-- link_edge 의 대상에 그룹을 더한다 (GM-1 · F-05-09)
--
-- 정본: docs/research/00-canonical-data-model.md §3.9 `[추가] link_edge`(불변식 L1~L3) · §3.8 [보강 GM-1] · 마이그레이션 0021
--
-- 그룹 멘션(`{ type:'mention', mention:{ type:'group', group:{ id } } }`)도 사람 멘션처럼 `link_edge` 로 투영된다 — 그 그룹의 살아 있는
-- 멤버에게 멘션 알림을 보내려면 "이 투영에서 처음 생긴 그룹 멘션" 을 차분으로 가려내야 하기 때문이다(L3). 그래서 `target_kind` 가 받는 값에
-- `'group'` 을 더한다. 모르는 값은 계속 거부한다.
--
-- 제약 이름은 0021 의 칼럼 CHECK 가 Postgres 규칙대로 붙인 `link_edge_target_kind_check` 다. 기존 행은 모두 'page' · 'user' 라 새 CHECK 를 통과한다.

ALTER TABLE link_edge DROP CONSTRAINT link_edge_target_kind_check;
ALTER TABLE link_edge ADD CONSTRAINT link_edge_target_kind_check CHECK (target_kind IN ('page', 'user', 'group'));
