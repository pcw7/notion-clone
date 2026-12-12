-- 차트 꾸밈 — 색 · 축 이름 · 범례 · 격자선 — 80번 트랙 CH-7 (F-04-08)
--
-- 정본: docs/research/00-canonical-data-model.md §3.6 [보강 CH-7]
--
-- 0131 의 `ck_view_chart_layout` 을 갈아 끼운다. 앞의 세 키(`kind` · `data_labels` · `cumulative`)는 0131 그대로 필수다.
-- 새 다섯 키는 **선택**이다(없으면 읽는 쪽이 기본값으로 읽는다 — 지금 저장된 뷰는 한 줄도 다시 쓰지 않는다). 있으면 모양이 맞아야 한다.
--
--   color        'auto' 또는 옵션 색 이름 아홉(`default` 제외) — `database/chart.ts` 의 `CHART_COLORS` 와 같다
--   x_axis_name  null 또는 글(1~60자 · 앞뒤 공백 없음 — 빈 글은 null 로 저장한다)
--   y_axis_name  같다
--   legend       boolean
--   grid_lines   boolean
--
-- 모르는 키는 여전히 거부한다. ⚠ CHECK 은 NULL 이면 통과다 — 묶음 전체를 `IS TRUE` 로 접는다(0127 · 0131 과 같은 함정).

ALTER TABLE view DROP CONSTRAINT ck_view_chart_layout;

ALTER TABLE view
  ADD CONSTRAINT ck_view_chart_layout
  CHECK (
    NOT (configuration ? 'chart')
    OR (
      jsonb_typeof(configuration -> 'chart') = 'object'
      AND ((configuration -> 'chart') - ARRAY['kind', 'data_labels', 'cumulative', 'color', 'x_axis_name', 'y_axis_name', 'legend', 'grid_lines']::text[]) = '{}'::jsonb
      AND (configuration -> 'chart' ->> 'kind') IN ('column', 'bar', 'line', 'donut', 'number')
      AND jsonb_typeof(configuration -> 'chart' -> 'data_labels') = 'boolean'
      AND jsonb_typeof(configuration -> 'chart' -> 'cumulative') = 'boolean'
      AND (
        NOT ((configuration -> 'chart') ? 'color')
        OR (
          jsonb_typeof(configuration -> 'chart' -> 'color') = 'string'
          AND (configuration -> 'chart' ->> 'color') IN ('auto', 'gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red')
        )
      )
      AND (
        NOT ((configuration -> 'chart') ? 'x_axis_name')
        OR jsonb_typeof(configuration -> 'chart' -> 'x_axis_name') = 'null'
        OR (
          jsonb_typeof(configuration -> 'chart' -> 'x_axis_name') = 'string'
          AND char_length(configuration -> 'chart' ->> 'x_axis_name') BETWEEN 1 AND 60
          AND (configuration -> 'chart' ->> 'x_axis_name') = btrim(configuration -> 'chart' ->> 'x_axis_name')
        )
      )
      AND (
        NOT ((configuration -> 'chart') ? 'y_axis_name')
        OR jsonb_typeof(configuration -> 'chart' -> 'y_axis_name') = 'null'
        OR (
          jsonb_typeof(configuration -> 'chart' -> 'y_axis_name') = 'string'
          AND char_length(configuration -> 'chart' ->> 'y_axis_name') BETWEEN 1 AND 60
          AND (configuration -> 'chart' ->> 'y_axis_name') = btrim(configuration -> 'chart' ->> 'y_axis_name')
        )
      )
      AND (NOT ((configuration -> 'chart') ? 'legend') OR jsonb_typeof(configuration -> 'chart' -> 'legend') = 'boolean')
      AND (NOT ((configuration -> 'chart') ? 'grid_lines') OR jsonb_typeof(configuration -> 'chart' -> 'grid_lines') = 'boolean')
    ) IS TRUE
  );
