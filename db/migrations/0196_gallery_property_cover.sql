-- 갤러리 · 보드 카드의 미리보기에 파일 속성 — `view.configuration.gallery.cover` 에 'property' + `cover_property_id` — GF-1 (F-04-07 · F-04-09)
--
-- 정본: docs/research/00-canonical-data-model.md §3.6 [보강] 갤러리 ④ · [보강 PC-5](0125) · [보강 BC-1] · [보강 GF-1]
--       0057 · 0125 는 "파일 속성이 생기면 `cover` 에 더한다" 고 적었다. files 속성(`property_type` 'files' · `FileRef`)은 이미 있다.
--
-- 0125 의 CHECK 을 다시 세운다 — 미리보기의 넷째 값 'property'(그 행의 files 속성의 첫 이미지). 규칙 둘이 늘었다:
--   · `cover_property_id` 는 `cover = 'property'` 일 때 **만** 있다(그리고 그때는 반드시 있다) — 한 키가 다른 값과 어긋난 채 저장되지 않게
--   · 속성 id 는 글자 21자의 base62 다(`property.id` 는 uuid 가 아니라 nanoid(21) — 0013 · 정본 C-4)
-- 그 속성이 "이 표의 살아 있는 files 속성" 인지는 CHECK 이 모른다(다른 표 · 다른 타입 · 지운 속성 — 명령이 쓸 때 보고, 읽기가 지워진 것은 'none' 처럼 무시한다).
-- 속성은 지워졌다 돌아올 수 있으므로 FK 로 묶지 않는다(캘린더 · 지도와 같은 태도).
-- 기존 행: 'page_content' · 'page_cover' · 'none' 뿐이다 — 바꿀 행이 없다.
--
-- ⚠ 묶음 전체를 `IS TRUE` 로 접는다 — 키가 빠지면 NULL 이 되어 통과하는 구멍(0055 · 0057 과 같다).

ALTER TABLE view DROP CONSTRAINT ck_view_gallery_layout;
ALTER TABLE view
  ADD CONSTRAINT ck_view_gallery_layout
  CHECK (
    NOT (configuration ? 'gallery')
    OR (
      jsonb_typeof(configuration -> 'gallery') = 'object'
      AND (configuration -> 'gallery' ->> 'cover') IN ('page_content', 'page_cover', 'property', 'none')
      AND (configuration -> 'gallery' ->> 'cover_size') IN ('small', 'medium', 'large')
      AND (configuration -> 'gallery' ->> 'cover_aspect') IN ('cover', 'contain')
      -- 속성 id 는 'property' 일 때만 있고, 그때는 반드시 있다
      AND ((configuration -> 'gallery' ->> 'cover') = 'property') = ((configuration -> 'gallery') ? 'cover_property_id')
      AND (
        NOT ((configuration -> 'gallery') ? 'cover_property_id')
        OR (
          jsonb_typeof(configuration -> 'gallery' -> 'cover_property_id') = 'string'
          AND (configuration -> 'gallery' ->> 'cover_property_id') ~ '^[A-Za-z0-9]{21}$'
        )
      )
      -- 모르는 키는 두지 않는다(세 키 + 속성 id)
      AND ((configuration -> 'gallery') - ARRAY['cover', 'cover_size', 'cover_aspect', 'cover_property_id']::text[]) = '{}'::jsonb
    ) IS TRUE
  );
