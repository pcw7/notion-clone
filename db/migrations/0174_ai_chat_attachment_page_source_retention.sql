-- AI 채팅 — 페이지에 있는 파일 넣기 · 붙인 파일의 보관 정리 (64번 트랙 FI-4 · F-10-16 범위 A)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [FI-4] · [보강 FI-0] ① ③ ⑧ · [FI-3] ③ · [보강] 공용 스케줄러 ② · 0171 · 0173 · 0068
--
-- ① 출처(provenance) — 페이지에 있는 파일을 붙이면 그 페이지 · 그 파일을 적는다(`source_page_id` · `source_file_id` — 둘이 함께 있거나 없다 ·
--    ck_ai_chat_attachment_source). 올린 파일은 둘 다 NULL(지금까지의 줄 그대로). 턴마다 · 구절을 읽을 때마다 그 사람이 **그 페이지를 지금도
--    볼 수 있는가**를 다시 본다(명령의 WHERE — 이 칸이 그 술어의 입력이다).
--    FK — 페이지 → block(id) · 파일 → file(id) 모두 ON DELETE CASCADE: 출처가 **영구히** 없어지면(휴지통을 비운 페이지 · 아무도 가리키지 않아
--    지운 파일) 그 사본(읽은 글 · 그림)도 함께 없어진다. 휴지통에 있는 페이지는 행이 남아 줄도 남고 턴에서만 빠진다(되살리면 돌아온다).
--    SET NULL 은 쓰지 않는다 — 출처가 비면 "올린 파일" 이 되어 다시 보기를 건너뛴다.
-- ② 겹치지 않는다 — 같은 페이지 파일을 한 사람의 초안에 두 번 · 한 대화에 두 번 붙이지 않는다(부분 UNIQUE 둘 — 명령이 먼저 보고 409
--    `already_attached` 를 준다 · 이것은 마지막 그물). 같은 파일을 두 페이지가 가리켜도 파일 하나다(파일 id 로 센다).
-- ③ 그림 바이트의 보관 — 보낸 질문의 그림은 30일 뒤 바이트를 비운다(`image_purged_at` 을 적는다 · 줄 · 이름 · 인용은 남는다). 그래서 그림
--    줄은 "바이트가 있다" 또는 "비웠다" 중 하나다(ck_ai_chat_attachment_kind 를 고친다) · 비우는 것은 보낸 줄만이고 올린 뒤의 시각이다
--    (ck_ai_chat_attachment_purged — 초안은 비우지 않고 지운다). 글 형식은 비운 표지를 갖지 않는다.
-- ④ 정리 작업 `ai_chat_file_gc` — 하루 지난 초안(모두의 것) · 30일 지난 보낸 그림의 바이트. 일의 종류 CHECK 에 더한다(`scheduler.ts` 의
--    HANDLERS · `enqueue.ts` 의 JobKind 와 함께).
-- ⑤ 인덱스 — 출처의 FK 둘(지울 때 CASCADE 가 찾는다 · 부분) · 초안의 나이(정리 작업 — 모두의 초안을 created_at 차례로) · 바이트가 있는 보낸
--    그림의 나이(정리 작업).
--
-- 기존 행: 출처 둘이 NULL · image_purged_at 이 NULL — 새 CHECK 들을 늘 지난다(고친 kind 도 옛 식과 같은 답을 준다 — 비운 표지가 없으면 옛 식이다).

ALTER TABLE ai_chat_attachment ADD COLUMN source_page_id uuid NULL;
ALTER TABLE ai_chat_attachment ADD COLUMN source_file_id uuid NULL;
ALTER TABLE ai_chat_attachment ADD COLUMN image_purged_at timestamptz NULL;

ALTER TABLE ai_chat_attachment ADD CONSTRAINT fk_ai_chat_attachment_source_page
  FOREIGN KEY (source_page_id) REFERENCES block (id) ON DELETE CASCADE;
ALTER TABLE ai_chat_attachment ADD CONSTRAINT fk_ai_chat_attachment_source_file
  FOREIGN KEY (source_file_id) REFERENCES file (id) ON DELETE CASCADE;
ALTER TABLE ai_chat_attachment ADD CONSTRAINT ck_ai_chat_attachment_source
  CHECK ((source_page_id IS NULL) = (source_file_id IS NULL));

ALTER TABLE ai_chat_attachment DROP CONSTRAINT ck_ai_chat_attachment_kind;
ALTER TABLE ai_chat_attachment ADD CONSTRAINT ck_ai_chat_attachment_kind CHECK (
  CASE WHEN format IN ('png', 'jpeg', 'gif', 'webp')
       THEN (image IS NOT NULL) <> (image_purged_at IS NOT NULL) AND content IS NULL AND NOT truncated
       ELSE image IS NULL AND image_purged_at IS NULL AND content IS NOT NULL
  END
);
ALTER TABLE ai_chat_attachment ADD CONSTRAINT ck_ai_chat_attachment_purged
  CHECK (image_purged_at IS NULL OR (session_id IS NOT NULL AND image_purged_at >= created_at));

CREATE UNIQUE INDEX ux_ai_chat_attachment_draft_source ON ai_chat_attachment (workspace_id, user_id, source_file_id)
  WHERE session_id IS NULL AND source_file_id IS NOT NULL;
CREATE UNIQUE INDEX ux_ai_chat_attachment_chat_source ON ai_chat_attachment (session_id, source_file_id)
  WHERE session_id IS NOT NULL AND source_file_id IS NOT NULL;
CREATE INDEX ix_ai_chat_attachment_source_page ON ai_chat_attachment (source_page_id) WHERE source_page_id IS NOT NULL;
CREATE INDEX ix_ai_chat_attachment_source_file ON ai_chat_attachment (source_file_id) WHERE source_file_id IS NOT NULL;
CREATE INDEX ix_ai_chat_attachment_draft_age ON ai_chat_attachment (created_at) WHERE session_id IS NULL;
CREATE INDEX ix_ai_chat_attachment_image_age ON ai_chat_attachment (created_at) WHERE image IS NOT NULL AND session_id IS NOT NULL;

ALTER TABLE scheduled_job DROP CONSTRAINT ck_scheduled_job_kind;
ALTER TABLE scheduled_job ADD CONSTRAINT ck_scheduled_job_kind
  CHECK (kind IN ('version_gc', 'trash_purge', 'trash_hard_delete', 'reminder_fire', 'data_retention', 'webhook_deliver', 'automation_dispatch',
                  'automation_webhook', 'verification_expire', 'api_webhook_deliver', 'ai_autofill_dispatch', 'ai_autofill_schedule',
                  'ai_chat_file_gc'));

COMMENT ON COLUMN ai_chat_attachment.source_page_id IS
  'FI-4: 페이지에 있는 파일을 붙였으면 그 페이지 — 턴 · 구절 읽기마다 그 사람이 지금도 볼 수 있어야 쓴다(아니면 빠진다). 영구히 지워지면 줄도 함께.';
COMMENT ON COLUMN ai_chat_attachment.source_file_id IS
  'FI-4: 페이지에 있는 파일을 붙였으면 그 파일 — 한 사람의 초안 · 한 대화에 한 번(부분 UNIQUE).';
COMMENT ON COLUMN ai_chat_attachment.image_purged_at IS
  'FI-4: 보낸 질문의 그림 바이트를 비운 시각(30일 — 정리 작업 ai_chat_file_gc). 줄 · 이름 · 인용은 남고 썸네일은 410.';
COMMENT ON TABLE ai_chat_attachment IS
  'FI-1 ~ FI-4: AI 채팅에 붙인 파일 — 글 형식은 읽은 글만(원본 바이트 없음 · ≤ 204,800자) · 그림은 바이트만(≤ 2.5 MiB · 보낸 뒤 30일이면 비운다). 올린 것 또는 볼 수 있는 페이지의 파일(출처를 적고 턴마다 다시 본다). 초안(하루 — 정리 작업이 지운다) → 보낸 질문에 묶인다. 주인만 읽는다 · 대화를 지우면 함께.';
