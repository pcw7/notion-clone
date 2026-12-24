-- DF-1 — 날짜 표시 형식 (04 F-04-12 · 정본 00-canonical-data-model.md §3.6 [보강 DF-1])
--
-- 형식은 뷰의 것이다 — 0015 부터 있던 `view_property.date_format` · `time_format` 을 쓴다. 이름은 `src/lib/database/date-format.ts` 의
-- DATE_FORMATS · TIME_FORMATS 와 같다. NULL 은 기본(full · 24_hour).

-- 걸기 전에 어긋난 값을 지운다(없는 것과 같다)
UPDATE view_property SET date_format = NULL
 WHERE date_format NOT IN ('full', 'short', 'year_month_day', 'month_day_year', 'day_month_year', 'relative');
UPDATE view_property SET time_format = NULL
 WHERE time_format NOT IN ('24_hour', '12_hour', 'hidden');

ALTER TABLE view_property
  ADD CONSTRAINT ck_view_property_date_format CHECK (
    date_format IS NULL
    OR date_format IN ('full', 'short', 'year_month_day', 'month_day_year', 'day_month_year', 'relative')
  ),
  ADD CONSTRAINT ck_view_property_time_format CHECK (
    time_format IS NULL
    OR time_format IN ('24_hour', '12_hour', 'hidden')
  );
