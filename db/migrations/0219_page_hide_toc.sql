-- 떠 있는 목차 가리기 — 페이지 행의 `format.page_hide_toc` — TOC-1 (F-01-16 · F-02-07)
--
-- 정본: docs/research/00-canonical-data-model.md §3.4 [보강 TOC-1] (키 목록은 [보강 PL-1] ①)
--
-- 0126 `block_page_appearance` 를 새 키까지 넓혀 다시 건다 — 규칙은 같다: 페이지 행만 · 가렸을 때만 true 하나를 적는다(보이면 키를 지운다).
-- 기존 행: 이 키를 쓰는 곳이 없었다.

ALTER TABLE block DROP CONSTRAINT block_page_appearance;

ALTER TABLE block
  ADD CONSTRAINT block_page_appearance
  CHECK (CASE
    WHEN NOT (format ?| ARRAY['page_font', 'page_small_text', 'page_full_width', 'page_hide_toc']) THEN true
    WHEN type <> 'page' THEN false
    WHEN format ? 'page_font' AND (jsonb_typeof(format -> 'page_font') <> 'string' OR format ->> 'page_font' NOT IN ('serif', 'mono')) THEN false
    WHEN format ? 'page_small_text' AND format -> 'page_small_text' <> 'true'::jsonb THEN false
    WHEN format ? 'page_full_width' AND format -> 'page_full_width' <> 'true'::jsonb THEN false
    WHEN format ? 'page_hide_toc' AND format -> 'page_hide_toc' <> 'true'::jsonb THEN false
    ELSE true
  END);
