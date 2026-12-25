-- DF-2 — 수식 · 롤업의 숫자 표시 형식 (03 F-03-03 · F-03-11 · F-03-12 · 정본 00-canonical-data-model.md §3.5 [보강 DF-2])
--
-- 0211 의 `ck_property_number_format` 을 수식 · 롤업까지 넓힌다. 키는 같은 `config.format` 이고 이름도 같은 아홉이다
-- (`src/lib/database/number-format.ts` 의 NUMBER_FORMATS). 그 밖의 타입의 config 는 전처럼 보지 않는다.

ALTER TABLE property DROP CONSTRAINT ck_property_number_format;

-- 걸기 전에 어긋난 값을 지운다(없는 것과 같다)
UPDATE property
   SET config = config - 'format'
 WHERE type IN ('number', 'formula', 'rollup')
   AND config ->> 'format' NOT IN ('number', 'number_with_commas', 'percent', 'won', 'dollar', 'euro', 'yen', 'pound', 'yuan');

ALTER TABLE property
  ADD CONSTRAINT ck_property_number_format CHECK (
    type NOT IN ('number', 'formula', 'rollup')
    OR config ->> 'format' IS NULL
    OR config ->> 'format' IN ('number', 'number_with_commas', 'percent', 'won', 'dollar', 'euro', 'yen', 'pound', 'yuan')
  );
