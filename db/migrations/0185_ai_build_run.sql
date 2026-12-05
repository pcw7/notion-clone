-- AI 로 데이터베이스 만들기 — 기능 `build` · 제안 · 적용 기록 `ai_build_run` (76번 트랙 BA-1 · F-10-15 · F-10-12)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 BA-1] · [보강 AI-1] ⑦(ai_usage 의 기능 목록)
--       10-ai-features.md F-10-15(생성 전 확인 단계 · 선언적인 것만 · 부분 생성물 없음)
--
-- ① ai_usage.feature 에 `build` — 제안 하나 = 응답 하나(셈의 원장은 여전히 이 표다 · 적용은 AI 를 다시 부르지 않아 세지 않는다).
--    목록은 닫힌 채 넓힌다(ck_ai_usage_feature 를 같은 이름으로 갈아 끼운다 — 0164 의 꼴).
-- ② ai_build_run — 제안(`proposed`) → 적용(`applied`) 또는 버림(`discarded`). `spec` 은 서버가 정규화한 구조 제안이고 `dropped` 는 만들 수 없어
--    뺀 것(이름 · 까닭)이다. 적용하면 만든 데이터베이스(`database_id`)를 가리킨다 — 데이터베이스 블록이 영구 삭제되면 NULL(기록은 남는다).
--    · ck_ai_build_run_status       — 상태 셋
--    · ck_ai_build_run_applied      — `applied` 일 때만 applied_at 이 있다(적용 시각은 상태와 한 몸)
--    · ck_ai_build_run_prompt       — 프롬프트 1 ~ 2000자
--    · ck_ai_build_run_spec · _dropped — spec 은 객체 · dropped 는 배열
--    · ck_ai_build_run_database     — 데이터베이스는 적용한 기록만 가리킨다
--    · 워크스페이스 · 사용자가 지워지면 따라간다(ON DELETE CASCADE — 계정 삭제는 account-deletion 이 직접 지운다)
-- ③ 색인 — 그 사람의 최근 제안(워크스페이스 · 사용자 · 최근 것부터).

-- ① 기능 목록
ALTER TABLE ai_usage DROP CONSTRAINT ck_ai_usage_feature;
ALTER TABLE ai_usage ADD CONSTRAINT ck_ai_usage_feature CHECK (feature IN ('ask', 'edit', 'translate', 'block', 'chat', 'autofill', 'build'));

-- ② 제안 · 적용 기록
CREATE TABLE ai_build_run (
  id           uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  prompt       text NOT NULL
               CONSTRAINT ck_ai_build_run_prompt CHECK (char_length(prompt) BETWEEN 1 AND 2000),
  spec         jsonb NOT NULL
               CONSTRAINT ck_ai_build_run_spec CHECK (jsonb_typeof(spec) = 'object'),
  dropped      jsonb NOT NULL DEFAULT '[]'::jsonb
               CONSTRAINT ck_ai_build_run_dropped CHECK (jsonb_typeof(dropped) = 'array'),
  status       text NOT NULL DEFAULT 'proposed'
               CONSTRAINT ck_ai_build_run_status CHECK (status IN ('proposed', 'applied', 'discarded')),
  database_id  uuid NULL REFERENCES block(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  applied_at   timestamptz NULL,
  CONSTRAINT ck_ai_build_run_applied CHECK ((status = 'applied') = (applied_at IS NOT NULL)),
  CONSTRAINT ck_ai_build_run_database CHECK (database_id IS NULL OR status = 'applied')
);

-- ③ 그 사람의 최근 제안
CREATE INDEX ix_ai_build_run_user ON ai_build_run (workspace_id, user_id, created_at DESC);

COMMENT ON TABLE ai_build_run IS
  'AI 로 데이터베이스 만들기(BA-1 · F-10-15)의 제안 · 적용 기록. spec 은 서버가 정규화한 구조 제안(꼴은 lib/ai/build-spec.ts) · dropped 는 만들 수 없어 뺀 것.';
COMMENT ON COLUMN ai_build_run.database_id IS
  '적용해 만든 데이터베이스 블록. 블록이 영구 삭제되면 NULL(기록은 남는다). applied 가 아니면 늘 NULL — ck_ai_build_run_database.';
