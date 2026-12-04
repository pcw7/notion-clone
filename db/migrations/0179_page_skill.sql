-- 스킬 — 반복 작업의 지시문을 적은 페이지에 세운 표시 — 68번 트랙 SK-1 (F-10-19)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 SK-1] · §3.2 `block` 표 · 판결 X-3(page 만의 축)
--       10-ai-features.md F-10-19 *"신규 테이블 불필요 — page.is_skill boolean 하나 + 검색용 부분 인덱스 WHERE is_skill"*
--
-- ① block.is_skill · block.skill_description — 스킬은 별도 엔티티가 아니라 보통 페이지의 표시다(권한 · 버전 · 협업 · 검색 · 휴지통이 그대로).
--    이 칸을 `page` 확장 표가 아니라 `block` 에 두는 까닭: 데이터베이스 **행 페이지**도 type='page' 인 block 이다(정본 C-3 — 행은 block 의 행 ·
--    `page` 표는 그 확장). 행도 스킬이 될 수 있어야 하므로 두 갈래 모두에 있는 표(block)에 둔다. 칸의 규칙은 lifecycle 과 같은 방식 —
--    page 만의 칸이라 CHECK 으로 묶는다.
-- ② CHECK 셋:
--      ck_block_skill_page_only        is_skill · skill_description 은 type='page' 만 갖는다(비페이지는 false · NULL)
--      ck_block_skill_description_on   skill_description 은 is_skill 일 때만 둔다(스킬이 풀리면 설명도 없다)
--      ck_block_skill_description_shape 설명은 1~300자 · 앞뒤 공백(줄바꿈 포함) 없음 — 비었으면 NULL 로 둔다(빈 글을 적지 않는다)
-- ③ 부분 인덱스 ix_block_skill (workspace_id) WHERE is_skill — 스킬 찾기가 워크스페이스의 스킬만 훑게 한다. 질의의 제목 · 설명 부분 일치는
--    이렇게 좁혀진 몇 행에 건다(pg_bigm 색인을 따로 만들지 않는다 — 정본 [보강 SK-1] ④).
-- ④ activity_event.type 에 'page.skill_changed' — 만들기 · 풀기 · 설명 고치기를 남긴다(payload 는 `change` 코드 하나 — 사람이 쓴 글을 담지 않는다).
-- ⑤ live_block(0006 · 0008 · 0159 — `SELECT *` 를 만들 때 펼쳐 둔 뷰)은 새 칸을 모른다 — 같은 정의로 다시 만든다(0159 와 같다).
--
-- 기존 행: 새 칸은 기본값(false · NULL)이라 모든 CHECK 을 그대로 지난다. CHECK 은 넓히기(activity)만 · 새 CHECK 은 새 칸에만 건다.

ALTER TABLE block
  ADD COLUMN is_skill boolean NOT NULL DEFAULT false,
  ADD COLUMN skill_description text NULL;

ALTER TABLE block
  ADD CONSTRAINT ck_block_skill_page_only CHECK (type = 'page' OR (is_skill = false AND skill_description IS NULL)),
  ADD CONSTRAINT ck_block_skill_description_on CHECK (is_skill OR skill_description IS NULL),
  ADD CONSTRAINT ck_block_skill_description_shape CHECK (
    skill_description IS NULL
    OR (char_length(skill_description) BETWEEN 1 AND 300 AND skill_description ~ '^\S(.*\S)?$'));

CREATE INDEX ix_block_skill ON block (workspace_id) WHERE is_skill;

CREATE OR REPLACE VIEW live_block AS SELECT * FROM block WHERE lifecycle = 'live';

ALTER TABLE activity_event DROP CONSTRAINT activity_event_type_check;
ALTER TABLE activity_event ADD CONSTRAINT activity_event_type_check CHECK (type IN (
  'block.updated', 'property.updated', 'comment.created', 'user.mentioned',
  'page.created', 'page.moved', 'page.trashed',
  'suggestion.created', 'suggestion.accepted',
  'access.requested', 'access.granted',
  'reminder.fired',
  'person.assigned',
  'automation.notified',
  'verification.expired',
  'template_repeat.paused',
  'page.skill_changed'));

COMMENT ON COLUMN block.is_skill IS 'SK-1: 이 페이지가 스킬(반복 작업의 지시문)인가. type=page 만(행 페이지 포함). 서버 명령 setPageSkillIn 만 쓴다.';
COMMENT ON COLUMN block.skill_description IS 'SK-1: 스킬의 한 줄 설명(1~300자 · 앞뒤 공백 없음) — 찾기 결과에 본문 없이 보인다. is_skill 일 때만. NULL 이면 설명 없음.';
