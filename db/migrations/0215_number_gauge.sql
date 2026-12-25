-- NG-1 — 숫자 게이지(막대 · 고리) (03 F-03-03 · 정본 00-canonical-data-model.md §3.5 [보강 NG-1])
--
-- 설정은 `property.config.show_as` 하나다 — 숫자 · 수식 · 롤업의 것은 없거나, 종류가 `bar` · `ring` 이고 `divide_by` 가 0 보다 큰 수인
-- 객체다. 색 이름 · `show_number` 는 앱이 검사한다(옵션 색의 목록이 하나다 — `src/lib/database/gauge.ts`). 새 키라 지울 옛 값이 없다.
-- 그 밖의 타입의 config 는 보지 않는다(타입 바꾸기가 config 를 비운다).

ALTER TABLE property
  ADD CONSTRAINT ck_property_show_as CHECK (
    type NOT IN ('number', 'formula', 'rollup')
    OR config -> 'show_as' IS NULL
    OR CASE
         WHEN jsonb_typeof(config -> 'show_as' -> 'divide_by') = 'number'
         THEN coalesce(config -> 'show_as' ->> 'type' IN ('bar', 'ring'), false)
              AND (config -> 'show_as' ->> 'divide_by')::numeric > 0
         ELSE false
       END
  );
