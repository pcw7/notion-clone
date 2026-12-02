-- AI 채팅에 그림 넣기 — 붙인 파일에 그림의 바이트 (64번 트랙 FI-3 · F-10-16 범위 A)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 FI-0] ① ② ⑧ · [FI-3] · 0171(ai_chat_attachment) · 0172(pdf)
--
-- FI-0 ① 의 "원본 바이트는 두지 않는다" 에 **그림만 예외**를 둔다 — 글로 읽어 둘 것이 없고(모델이 그림 자체를 봐야 한다) 올린 뒤 보낸 턴 ·
-- 다시 연 대화의 썸네일이 그 바이트를 쓴다. 바이트는 **이 줄 안에** 둔다(파일 저장소가 아니다) — 대화 · 초안 · 계정을 지우면 줄과 함께 없어지고
-- (0171 의 CASCADE · 계정 지우기 그대로) 저장소에 남는 고아가 없다 · 주인 조건이 그 줄 하나에 걸린다.
--
--   · 형식 — 아홉 + 그림 넷(png · jpeg · gif · webp — 내용의 머리로 가린 것 · SVG 는 받지 않는다).
--   · ck_ai_chat_attachment_kind — 글 형식은 글만(그림 바이트 없음) · 그림 형식은 바이트만(글 없음 · 잘림 없음). 그래서 content 는 NULL 을
--     받게 풀고(글 형식은 이 CHECK 이 NOT NULL 을 지킨다) 글자 수 생성 열은 그림이면 NULL 이다.
--   · ck_ai_chat_attachment_image — 그림 바이트는 1 ~ 2.5 MiB(2,621,440 — 공급자의 base64 그림 상한 4 MB 안 · Groq 는 요청 하나에 4 MB) ·
--     바이트 수 칸(bytes)과 같다 · 머리가 그 형식의 것이다(PNG 서명 8바이트 · JPEG FF D8 FF · GIF87a/89a · RIFF….WEBP). 줄이기는 하지 않는다 —
--     넘으면 올리기가 까닭과 함께 거부한다.
--   · 저장은 EXTERNAL — 그림은 이미 압축돼 있다(TOAST 가 다시 압축하려 애쓰지 않는다 · 줄 밖에 둔다 — 목록 · 턴의 글 질의는 바이트를 읽지
--     않는다).
--
-- 기존 행: 글 형식 아홉 중 하나 · content NOT NULL · image 는 새 칸이라 NULL — 두 새 CHECK 을 늘 지난다.

ALTER TABLE ai_chat_attachment ALTER COLUMN content DROP NOT NULL;
ALTER TABLE ai_chat_attachment ADD COLUMN image bytea NULL;
ALTER TABLE ai_chat_attachment ALTER COLUMN image SET STORAGE EXTERNAL;

ALTER TABLE ai_chat_attachment DROP CONSTRAINT ck_ai_chat_attachment_format;
ALTER TABLE ai_chat_attachment ADD CONSTRAINT ck_ai_chat_attachment_format
  CHECK (format IN ('text', 'markdown', 'csv', 'tsv', 'json', 'docx', 'pptx', 'xlsx', 'pdf', 'png', 'jpeg', 'gif', 'webp'));

ALTER TABLE ai_chat_attachment ADD CONSTRAINT ck_ai_chat_attachment_kind CHECK (
  CASE WHEN format IN ('png', 'jpeg', 'gif', 'webp')
       THEN image IS NOT NULL AND content IS NULL AND NOT truncated
       ELSE image IS NULL AND content IS NOT NULL
  END
);

ALTER TABLE ai_chat_attachment ADD CONSTRAINT ck_ai_chat_attachment_image CHECK (
  image IS NULL OR (
    octet_length(image) = bytes AND bytes <= 2621440 AND
    CASE format
      WHEN 'png'  THEN substring(image FROM 1 FOR 8) = '\x89504e470d0a1a0a'::bytea
      WHEN 'jpeg' THEN substring(image FROM 1 FOR 3) = '\xffd8ff'::bytea
      WHEN 'gif'  THEN substring(image FROM 1 FOR 6) IN ('\x474946383761'::bytea, '\x474946383961'::bytea)
      WHEN 'webp' THEN substring(image FROM 1 FOR 4) = '\x52494646'::bytea AND substring(image FROM 9 FOR 4) = '\x57454250'::bytea
      ELSE false
    END
  )
);

COMMENT ON COLUMN ai_chat_attachment.image IS
  'FI-3: 붙인 그림의 바이트(png · jpeg · gif · webp · ≤ 2.5 MiB) — FI-0 ① 의 유일한 예외. 줄과 함께 지운다(대화 · 초안 · 계정). 주인만 읽는다.';
COMMENT ON TABLE ai_chat_attachment IS
  'FI-1 · FI-2 · FI-3: AI 채팅에 붙인 파일 — 글 형식은 읽은 글만(원본 바이트 없음 · ≤ 204,800자 · PDF 는 쪽 머리 줄과 함께) · 그림은 바이트만(≤ 2.5 MiB). 초안(대화 · 메시지 NULL) → 보낸 질문에 묶인다. 주인만 읽는다 · 대화를 지우면 함께.';
