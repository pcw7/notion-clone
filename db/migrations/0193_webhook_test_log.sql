-- 웹훅 "시험 보내기" 속도 제한 · 배달 기록 색인 (WH-2 · F-11-19)
--
-- 정본: docs/research/00-canonical-data-model.md §3.8 [보강] 페이지 웹훅 · [보강 WH-2] · 마이그레이션 0075 · 0076
--
-- ① `page_webhook.last_test_at` — 시험 보내기를 마지막으로 누른 시각. 웹훅마다 30초에 한 번(행을 잠그고 비교해 쓴다 — 동시에 눌러도 하나만 통과).
--    시험은 큐(`webhook_delivery`)에 넣지 않으므로 속도 제한의 흔적은 이 칼럼 하나뿐이다. NULL 은 한 번도 안 눌렀다.
-- ② `ix_webhook_delivery_history` — 배달 기록(웹훅마다 최근 20건 · 최근 순)의 질의 모양 `WHERE webhook_id = $1 ORDER BY created_at DESC, id DESC`.
--    기존 색인은 모두 상태 · 시각의 부분 색인이라 webhook_id 로 시작하는 것이 없다(웹훅을 지울 때의 CASCADE 도 이 색인을 쓴다).
--
-- 기존 행: 칼럼을 NULL 로 더하기만 한다.

ALTER TABLE page_webhook ADD COLUMN last_test_at timestamptz NULL;

CREATE INDEX ix_webhook_delivery_history ON webhook_delivery (webhook_id, created_at DESC, id DESC);
