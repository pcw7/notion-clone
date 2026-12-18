-- 열 집계 · 그룹 머리의 계산에 "그룹마다 세기 · 그룹마다 비율" — CG-1 (F-04-16 · F-03-05)
--
-- 정본: docs/research/00-canonical-data-model.md §3.6 [보강] 열 집계 ① [보강 CG-1]
--       03 F-03-05 — 상태 속성의 그룹(할 일 · 진행 중 · 완료)마다 칸 수 · 비율. 노션의 "Count per group" · "Percent per group"
--
-- 함수 이름의 목록은 `is_calculation_name` 하나다(0055 ① · 0112) — 그 목록에 `count_per_group` · `percent_per_group` 을 더한다. 목록은
-- `database/calculations.ts` 의 `CALCULATIONS` 와 같다. 두 CHECK(`ck_view_property_calculation` · `ck_view_group_by_calculation`)가 이
-- 함수를 보므로 함께 넓어진다. 이름을 더하기만 하므로 이미 있는 행은 그대로 맞다.

CREATE OR REPLACE FUNCTION is_calculation_name(name text) RETURNS boolean
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$
    SELECT name IN (
      'count_all', 'count_values', 'count_empty', 'count_unique', 'percent_empty', 'percent_not_empty',
      'sum', 'average', 'median', 'min', 'max', 'range',
      'earliest_date', 'latest_date', 'date_range',
      'checked', 'unchecked', 'percent_checked', 'percent_unchecked',
      'percent_complete',
      'count_per_group', 'percent_per_group'
    )
  $$;
