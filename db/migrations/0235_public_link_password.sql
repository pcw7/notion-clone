-- 게시한 페이지의 암호 (UL-1 · F-06-07 · F-06-08)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 끝 [보강 UL-1]
--
-- ① `public_link.password_hash` — 만료 · 검색 설정처럼 링크의 설정 하나다. 게시를 껐다 켜도 남는다. 계정 비밀번호와 같은 argon2id 모양만
--    받는다(0046 의 CHECK 와 같은 식) — 평문이 들어올 길을 DB 가 닫는다.
-- ② `public_unlock_failure` — 여는 시도의 실패(시도 제한). `visitor` 는 방문자의 HMAC(hex 64자)이고 원문(IP · UA)은 남기지 않는다. 링크를
--    지우면 함께 간다(CASCADE). 하루 지난 줄은 수명 잡(`data_retention`)이 지운다.
--
-- 기존 행: `password_hash` 는 NULL(암호 없음) — 지금의 공개 화면은 그대로 열린다.

ALTER TABLE public_link ADD COLUMN password_hash text NULL;
ALTER TABLE public_link
  ADD CONSTRAINT ck_public_link_password_argon2id CHECK (password_hash IS NULL OR password_hash LIKE '$argon2id$v=19$%');

CREATE TABLE public_unlock_failure (
  node_id uuid NOT NULL REFERENCES public_link(node_id) ON DELETE CASCADE,
  visitor text NOT NULL CONSTRAINT ck_public_unlock_failure_visitor CHECK (visitor ~ '^[0-9a-f]{64}$'),
  at      timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX ix_public_unlock_failure ON public_unlock_failure (node_id, at);
