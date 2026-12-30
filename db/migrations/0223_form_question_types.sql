-- 폼이 다중 선택 · URL · 이메일 · 전화도 묻는다 — FQ-1조각 (F-13-01 · F-13-03)
--
-- 정본: docs/research/00-canonical-data-model.md §3.6 끝 [보강] 폼 [보강 FQ-1]
--
-- ① `form_question.max_selections` — 다중 선택 질문에서 고를 수 있는 최대 개수(1~100 · 비면 제한 없음). 상한 100 은 칸 하나가 담는 옵션 수
--    (`MAX_MULTI_SELECT`)와 같다. 질문의 타입(속성의 지금 타입)은 다른 표의 것이라 CHECK 으로 못 건다 — 명령이 본다. 속성의 타입이
--    바뀌면 값은 남지만 쓰지 않는다.
-- ② 보이기 조건에 연산자 둘 — `contains` · `not_contains`(다중 선택의 옵션 하나를 골랐는가). 둘 다 옵션이 있어야 한다.
--
-- 기존 행: 새 칸은 비어 있다 · 옛 연산자의 규칙은 그대로라 바뀌는 것이 없다.

ALTER TABLE form_question
  ADD COLUMN max_selections smallint NULL
    CONSTRAINT ck_form_question_max_selections CHECK (max_selections BETWEEN 1 AND 100),
  DROP CONSTRAINT ck_form_question_show_if_operator,
  ADD CONSTRAINT ck_form_question_show_if_operator
    CHECK (show_if_operator IN ('equals', 'not_equals', 'contains', 'not_contains', 'is_checked', 'is_not_checked', 'is_empty', 'is_not_empty')),
  DROP CONSTRAINT ck_form_question_show_if,
  ADD CONSTRAINT ck_form_question_show_if CHECK (
    (show_if_property_id IS NULL AND show_if_operator IS NULL AND show_if_option_id IS NULL)
    OR (
      show_if_property_id IS NOT NULL AND show_if_property_id <> property_id AND show_if_operator IS NOT NULL
      AND (show_if_option_id IS NOT NULL) = (show_if_operator IN ('equals', 'not_equals', 'contains', 'not_contains'))
    )
  );
