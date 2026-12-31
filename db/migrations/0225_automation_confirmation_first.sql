-- 버튼의 "실행 전에 묻기" 는 맨 앞에 하나만 (CQ-1 · F-08-07)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 CQ-1]
--
-- 액션 종류 `show_confirmation` 은 0078 부터 CHECK 에 있고 쓰는 코드가 없었다. 묻는 것은 다른 액션보다 **앞**이어야 한다 — 중간에서 물으면
-- 취소해도 앞의 일은 이미 나간 뒤다. 자리(`order_idx`)는 저장할 때마다 0000 부터 다시 매기는 네 자리 숫자이고 자동화마다 하나뿐이라
-- (`ux_automation_action_order`), 맨 앞 자리만 허락하면 "하나" 도 함께 지켜진다.
--
-- 기존 행: 이 종류의 행은 없다(쓰는 코드가 없었다) — 있으면 이 마이그레이션이 멈춘다.

ALTER TABLE automation_action ADD CONSTRAINT ck_automation_action_confirm_first
  CHECK (type <> 'show_confirmation' OR order_idx = '0000');
