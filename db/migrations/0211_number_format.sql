-- NF-1 — 숫자 속성의 표시 형식 (03 F-03-03 · 정본 00-canonical-data-model.md §3.5 [보강 NF-1])
--
-- 형식은 `property.config.format` 하나다. 숫자 속성의 것은 아홉 이름(`src/lib/database/number-format.ts` 의 NUMBER_FORMATS 와 같다)
-- 이거나 없어야 한다. 화면만 바꾸는 값이라 셀 · 색인은 손대지 않는다. 숫자가 아닌 타입의 config 는 보지 않는다(타입 바꾸기가 config 를 비운다).

-- 걸기 전에 어긋난 값을 지운다(없는 것과 같다)
UPDATE property
   SET config = config - 'format'
 WHERE type = 'number'
   AND config ->> 'format' NOT IN ('number', 'number_with_commas', 'percent', 'won', 'dollar', 'euro', 'yen', 'pound', 'yuan');

ALTER TABLE property
  ADD CONSTRAINT ck_property_number_format CHECK (
    type <> 'number'
    OR config ->> 'format' IS NULL
    OR config ->> 'format' IN ('number', 'number_with_commas', 'percent', 'won', 'dollar', 'euro', 'yen', 'pound', 'yuan')
  );
