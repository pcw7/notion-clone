-- AI 채팅에 PDF 넣기 — 붙인 파일의 형식에 pdf (64번 트랙 FI-2 · F-10-16 범위 A)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 FI-0] ① ② ⑧ ⑨ · [FI-2] · 0171(ai_chat_attachment)
--
-- ck_ai_chat_attachment_format — 형식 여덟 → 아홉(pdf). 두는 것은 FI-1 그대로 **읽은 글만**이다(원본 바이트 없음 · ≤ 204,800자 · 공백만은
-- 아니다) — PDF 의 글은 글 층에서 읽은 쪽마다의 글이고 쪽마다 머리 줄 `[페이지 N]` 이 있다(출처의 쪽은 이 줄로 센다 · 칸을 더하지 않는다).
-- 글 층이 없는 PDF(스캔)는 줄이 아니다 — 올리기의 거부다(`no_text_layer` · 조용히 빈 글로 가지 않는다 — 공백만인 글은 0171 의 CHECK 이 이미
-- 막는다).
--
-- 기존 행: 형식 여덟 중 하나 — 새 CHECK 은 그것을 품으므로 늘 지난다.

ALTER TABLE ai_chat_attachment DROP CONSTRAINT ck_ai_chat_attachment_format;
ALTER TABLE ai_chat_attachment ADD CONSTRAINT ck_ai_chat_attachment_format
  CHECK (format IN ('text', 'markdown', 'csv', 'tsv', 'json', 'docx', 'pptx', 'xlsx', 'pdf'));

COMMENT ON TABLE ai_chat_attachment IS
  'FI-1 · FI-2: AI 채팅에 붙인 파일 — 읽은 글만(원본 바이트 없음 · ≤ 204,800자 · PDF 는 쪽 머리 줄과 함께). 초안(대화 · 메시지 NULL) → 보낸 질문에 묶인다. 주인만 읽는다 · 대화를 지우면 함께.';
