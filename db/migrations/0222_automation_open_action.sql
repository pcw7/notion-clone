-- 버튼의 "페이지 · 주소 열기" 액션 (BO-1 · F-08-07)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 BO-1]
--
-- ① 액션 종류 `open_page_or_url` 을 더한다(0130 의 `ck_automation_action_type` 을 넓힌다).
-- ② 여는 액션은 자동화(버튼)마다 하나 — 화면이 여는 것은 한 번이다(부분 UNIQUE). 버튼에서만 쓸 수 있다는 것은 저장 검사가 본다
--    (자동화의 종류는 다른 표 `automation` 에 있어 CHECK 으로 쓰지 못한다).
--
-- 기존 행: 바뀌는 것이 없다 — CHECK 은 넓히기만 하고, 새 종류의 행은 아직 없다.

ALTER TABLE automation_action DROP CONSTRAINT ck_automation_action_type;
ALTER TABLE automation_action ADD CONSTRAINT ck_automation_action_type
  CHECK (type IN ('edit_property', 'add_page_to', 'insert_blocks', 'send_webhook', 'define_variables', 'show_confirmation', 'send_notification',
                  'open_page_or_url'));

CREATE UNIQUE INDEX ux_automation_action_open ON automation_action (automation_id) WHERE type = 'open_page_or_url';
