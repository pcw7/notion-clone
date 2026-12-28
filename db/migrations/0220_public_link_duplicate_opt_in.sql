-- 웹 게시의 "복제 허용"은 켠 사람만 (DU-1 · F-06-08)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 `public_link` · §3.3 끝 [보강 DU-1]
--
-- 0084 의 `DEFAULT true` 는 `allow_duplicate` 를 읽는 것이 없던 때의 값이다 — 지금까지 게시한 사람은 복제를 허용한 적이 없고, 고를 화면도
-- 없었다. 읽기 시작하는 이 시점에 기본값을 끄고, 이미 있는 행도 모두 끈다(남이 가져가게 하는 것은 사람이 켠다).
ALTER TABLE public_link ALTER COLUMN allow_duplicate SET DEFAULT false;

UPDATE public_link SET allow_duplicate = false WHERE allow_duplicate;
