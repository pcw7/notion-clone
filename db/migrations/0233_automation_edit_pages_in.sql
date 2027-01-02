-- 자동화 액션 `edit_pages_in` — 조건에 맞는 행들 고치기 (EP-1 · F-08-07)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 EP-1]
--
-- 08 의 `Edit pages in` — *"지정 DB의 필터 일치 페이지들 property 수정"*. `config` 는 `{ v: 1, dataSourceId, filter, cells }` 이고 모양은 앱이 검사한다
-- (다른 액션과 같다 — 등록부는 종류만 지킨다).
--
-- 기존 행: 바뀌는 것이 없다 — CHECK 은 넓히기만 하고, 새 종류의 행은 아직 없다.

ALTER TABLE automation_action DROP CONSTRAINT ck_automation_action_type;
ALTER TABLE automation_action ADD CONSTRAINT ck_automation_action_type
  CHECK (type IN ('edit_property', 'add_page_to', 'insert_blocks', 'send_webhook', 'define_variables', 'show_confirmation', 'send_notification',
                  'open_page_or_url', 'edit_pages_in'));
