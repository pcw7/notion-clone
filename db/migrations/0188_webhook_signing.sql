-- 웹훅 서명 키 — 페이지 웹훅 · 자동화 "웹훅 보내기" (80번 트랙 WH-1 · F-08-13 · F-11-19)
--
-- 정본: docs/research/00-canonical-data-model.md §3.8 [보강] 페이지 웹훅 · §3.10 [보강] 자동화 엔진 ⑫ ⑬ · [보강 WH-1]
--
-- ① page_webhook — 서명 키의 봉인(`sign_sealed` · AES-256-GCM — URL 봉인과 같은 길)과 만든 날(`sign_created_at`). 둘은 함께 있거나 함께 없다.
--    있는 웹훅은 백필하지 않는다 — 아무도 그 키를 볼 수 없으니 "서명 키 만들기" 로 생긴다.
-- ② automation_delivery — 쌓을 때의 서명 키 봉인(`sign_sealed`) 스냅샷. 나중에 액션을 고쳐도 쌓인 배달은 그때의 것이다(url_sealed · headers 와 같다).
--    자동화 쪽의 키 자체는 액션 설정(`automation_action.config` — jsonb)에 산다 — 새 칸이 필요 없다.
--
-- 기존 행: 새 칸은 모두 NULL(서명 없음 — 지금까지와 같다).

ALTER TABLE page_webhook
  ADD COLUMN sign_sealed     bytea       NULL,
  ADD COLUMN sign_created_at timestamptz NULL,
  ADD CONSTRAINT ck_page_webhook_sign_pair CHECK ((sign_sealed IS NULL) = (sign_created_at IS NULL));

ALTER TABLE automation_delivery
  ADD COLUMN sign_sealed bytea NULL;
