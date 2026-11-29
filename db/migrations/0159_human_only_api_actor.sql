-- 사람 전용 표의 DB 제약 · "API 로" 의 표지 (AC-4 · F-14-14)
--
-- 정본: docs/research/00-canonical-data-model.md §3.2 [보강 AC-0] ⑪ ⑫ [AC-4] · §3.1 [보강 API-1] ② · DDL 의 "user" · block ·
--       doc_update · page_version · comment · activity_event · audit_event
--
-- 행위자의 종류는 **트랜잭션마다** `notion.actor_kind` 설정으로 온다(`set_config(…, true)` — 트랜잭션이 끝나면 사라진다). 앱에서 그것을
-- 적는 자리는 `src/lib/db/tx.ts` 의 `withTransaction` 하나다(쓰기 트랜잭션을 여는 유일한 자리). 공개 API 의 문(`v1Route`)이 토큰
-- 컨텍스트의 행위자를 묶어 두면 그 안에서 여는 트랜잭션마다 `api_token` 과 `notion.actor_token`(토큰 행 id)을 적는다. **비어 있으면
-- 사람**이다 — 로그인 세션 · 가입 · 로그인 · 운영자 스크립트 · 워커는 아무것도 적지 않는다(로그인은 컨텍스트가 생기기 전의 일이다).
--
-- ① 사람 전용 표 — 행위자가 사람이 아니면(설정이 비어 있지 않으면) 쓰지 못한다. 트리거 `tg_human_only_actor` · 23514 ·
--    `CONSTRAINT = 'tg_human_only_actor'`. 앱은 이미 `isLoginSession()` 으로 거부한다(`session_required`) — 이것은 그 검사를
--    잊은 코드의 안전망이다. 표:
--      · 계정 · 보안 — credential · mfa_method · mfa_backup_code · user_email · user_session · otp_challenge · api_token
--      · 사람 행의 계정 칸 — "user" 의 INSERT · DELETE · `perm_gen` 을 뺀 모든 칸의 UPDATE(권한 세대는 공유 · 그룹이 올린다)
--      · 멤버 · 요금제 — workspace_member · workspace_invite · billing_subscription · workspace 의 `plan_code` · `deleted_at` · `deleted_by`
-- ② 사람 전용 표의 행은 사람(`type='person'`)의 것만 — `user_id` 가 있는 일곱 표(credential … api_token · otp_challenge 는 user_id 가
--    있을 때)에 봇 · 에이전트의 행이 들어오지 못한다(다른 표를 보는 술어라 CHECK 으로 쓸 수 없다 — 같은 트리거가 본다 ·
--    `tg_human_only_person`). 사람 행을 사람이 아닌 것으로 바꾸는 쪽도 그런 행이 있으면 거부한다.
-- ③ `user.bot_integration_id` 는 `type='bot'` 일 때만(CHECK). 지금 봇 행은 없다(⑪ — 만들지 않는다).
-- ④ "API 로" 의 표지 — 칸의 **기본값**이 행위자 설정을 읽는다(명령마다 적지 않는다 · 잊을 수 없다). 같은 사람 id 를 쓰고 출처만 따로 둔다:
--      · block.created_via_api · block.last_edited_via_api — 마지막 편집은 `last_edited_by` · `last_edited_at` 을 쓰는 UPDATE 마다
--        트리거가 다시 적는다(앱에서 고치면 거짓으로 돌아간다)
--      · doc_update.via_api — `origin='api'` 는 "에디터가 아닌 서버 명령(정본 V-5 의 경로 ②)"이라 이동 · 휴지통 · 자동화도 쓴다. 토큰의
--        표지가 될 수 없어 칸을 따로 둔다
--      · page_version.api_editor_ids — 그 구간에서 API 로 고친 사람(`editor_ids` 의 부분집합 — CHECK)
--      · comment.via_api(글을 API 로 고쳐도 켠다 — 한 번 켜지면 남는다) · activity_event.via_api · audit_event.actor_token_id(어느
--        토큰인가 — 감사는 토큰을 지운 뒤에도 남으므로 FK 없음)
--    기본값의 함수는 STABLE 이라 큰 표(block · doc_update)에 칸을 더해도 다시 쓰지 않는다(지금 행은 마이그레이션 때의 값 — 거짓 · NULL).

-- ── 행위자 ───────────────────────────────────────────────────────────────

CREATE FUNCTION actor_kind() RETURNS text LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT coalesce(current_setting('notion.actor_kind', true), '') $$;

CREATE FUNCTION actor_via_api() RETURNS boolean LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT coalesce(current_setting('notion.actor_kind', true), '') = 'api_token' $$;

CREATE FUNCTION actor_api_token_id() RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT CASE WHEN coalesce(current_setting('notion.actor_kind', true), '') = 'api_token'
               THEN nullif(current_setting('notion.actor_token', true), '')::uuid END $$;

COMMENT ON FUNCTION actor_kind() IS
  '이 트랜잭션의 행위자 종류(AC-4) — 빈 글 = 사람(로그인 세션 · 가입 · 운영자 · 워커) · api_token = 공개 API 의 개인 토큰. tx.ts 가 적는다.';

-- ── ① ② 사람 전용 표 ───────────────────────────────────────────────────────

CREATE FUNCTION human_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kind    text := actor_kind();
  owner   uuid;
  changed boolean;
BEGIN
  IF kind <> '' THEN
    RAISE EXCEPTION '사람 전용 표(%)는 로그인 세션만 쓴다 — 지금 행위자: %', TG_TABLE_NAME, kind
      USING ERRCODE = '23514', CONSTRAINT = 'tg_human_only_actor';
  END IF;
  -- ② 사람의 행만 — user_id 가 있는 표만 인자 'person' 으로 건다
  IF TG_OP <> 'DELETE' AND TG_NARGS > 0 AND TG_ARGV[0] = 'person' THEN
    owner := NEW.user_id;
    IF TG_OP = 'INSERT' THEN
      changed := true;
    ELSE
      changed := owner IS DISTINCT FROM OLD.user_id;
    END IF;
    IF changed AND owner IS NOT NULL AND EXISTS (SELECT 1 FROM "user" WHERE id = owner AND type <> 'person') THEN
      RAISE EXCEPTION '사람 전용 표(%)에 사람이 아닌 사용자(%)의 행', TG_TABLE_NAME, owner
        USING ERRCODE = '23514', CONSTRAINT = 'tg_human_only_person';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON credential
  FOR EACH ROW EXECUTE FUNCTION human_only_guard('person');
CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON mfa_method
  FOR EACH ROW EXECUTE FUNCTION human_only_guard('person');
CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON mfa_backup_code
  FOR EACH ROW EXECUTE FUNCTION human_only_guard('person');
CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON user_email
  FOR EACH ROW EXECUTE FUNCTION human_only_guard('person');
CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON user_session
  FOR EACH ROW EXECUTE FUNCTION human_only_guard('person');
CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON otp_challenge
  FOR EACH ROW EXECUTE FUNCTION human_only_guard('person');
CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON api_token
  FOR EACH ROW EXECUTE FUNCTION human_only_guard('person');

CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON workspace_member
  FOR EACH ROW EXECUTE FUNCTION human_only_guard();
CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON workspace_invite
  FOR EACH ROW EXECUTE FUNCTION human_only_guard();
CREATE TRIGGER tg_human_only_actor BEFORE INSERT OR UPDATE OR DELETE ON billing_subscription
  FOR EACH ROW EXECUTE FUNCTION human_only_guard();
CREATE TRIGGER tg_human_only_actor BEFORE UPDATE OF plan_code, deleted_at, deleted_by ON workspace
  FOR EACH ROW EXECUTE FUNCTION human_only_guard();

-- 사람 행 — 계정 칸(`perm_gen` · `id` · `created_at` 을 뺀 모두)과 넣기 · 지우기. 사람을 사람이 아닌 것으로 바꾸면 ② 를 다시 본다.
CREATE FUNCTION human_only_user_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kind text := actor_kind();
BEGIN
  IF kind <> '' THEN
    RAISE EXCEPTION '사람 행의 계정 칸은 로그인 세션만 쓴다 — 지금 행위자: %', kind
      USING ERRCODE = '23514', CONSTRAINT = 'tg_human_only_actor';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.type <> 'person' AND OLD.type = 'person' AND (
       EXISTS (SELECT 1 FROM credential WHERE user_id = NEW.id)
    OR EXISTS (SELECT 1 FROM mfa_method WHERE user_id = NEW.id)
    OR EXISTS (SELECT 1 FROM mfa_backup_code WHERE user_id = NEW.id)
    OR EXISTS (SELECT 1 FROM user_email WHERE user_id = NEW.id)
    OR EXISTS (SELECT 1 FROM user_session WHERE user_id = NEW.id)
    OR EXISTS (SELECT 1 FROM otp_challenge WHERE user_id = NEW.id)
    OR EXISTS (SELECT 1 FROM api_token WHERE user_id = NEW.id)) THEN
    RAISE EXCEPTION '사람 전용 표에 행이 있는 사용자(%)를 사람이 아닌 것으로 바꿀 수 없다', NEW.id
      USING ERRCODE = '23514', CONSTRAINT = 'tg_human_only_person';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER tg_human_only_actor
  BEFORE INSERT OR DELETE OR UPDATE OF type, bot_integration_id, status, deleted_at, primary_email_id, name, preferred_name, avatar_url,
    is_managed, managed_by_org_id, external_id, analytics_opt_out, support_access_granted_until
  ON "user"
  FOR EACH ROW EXECUTE FUNCTION human_only_user_guard();

-- ── ③ 봇의 통합 ─────────────────────────────────────────────────────────

ALTER TABLE "user"
  ADD CONSTRAINT ck_user_bot_integration CHECK (bot_integration_id IS NULL OR type = 'bot');

-- ── ④ "API 로" 의 표지 ───────────────────────────────────────────────────

ALTER TABLE block
  ADD COLUMN created_via_api boolean NOT NULL DEFAULT actor_via_api(),
  ADD COLUMN last_edited_via_api boolean NOT NULL DEFAULT actor_via_api();

-- `live_block`(0006 · 0008 — 모든 일반 조회가 보는 뷰)은 `SELECT *` 를 **만들 때** 칸으로 펼쳐 둔다. block 에 칸을 더한 것은 이번이 처음이라
-- 뷰가 새 칸을 모른다 — 같은 정의로 다시 만든다(새 칸이 끝에 붙는다 · OR REPLACE 가 받는다).
CREATE OR REPLACE VIEW live_block AS SELECT * FROM block WHERE lifecycle = 'live';

CREATE FUNCTION block_stamp_edit_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.last_edited_via_api := actor_via_api();
  RETURN NEW;
END $$;

-- 마지막 편집을 쓰는 UPDATE 마다(값이 같아도 — 그 칸을 SET 한 문장이면) 지금 행위자로 다시 적는다
CREATE TRIGGER tg_block_edit_origin BEFORE UPDATE OF last_edited_by, last_edited_at ON block
  FOR EACH ROW EXECUTE FUNCTION block_stamp_edit_origin();

ALTER TABLE doc_update ADD COLUMN via_api boolean NOT NULL DEFAULT actor_via_api();

ALTER TABLE page_version
  ADD COLUMN api_editor_ids uuid[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT ck_page_version_api_editors CHECK (api_editor_ids <@ editor_ids);

ALTER TABLE comment ADD COLUMN via_api boolean NOT NULL DEFAULT actor_via_api();

-- 코멘트는 API 로 고칠 수도 있다(`PATCH /v1/comments`) — 글을 바꾸는 UPDATE 가 토큰이면 표지를 켠다. 한 번 켜지면 남는다(작성자 줄은
-- "누가 · 어떻게 썼나" 다 — 앱에서 다시 고쳐도 API 로 쓴 글이 섞여 있다).
CREATE FUNCTION comment_stamp_edit_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.via_api := OLD.via_api OR actor_via_api();
  RETURN NEW;
END $$;

CREATE TRIGGER tg_comment_edit_origin BEFORE UPDATE OF rich_text ON comment
  FOR EACH ROW EXECUTE FUNCTION comment_stamp_edit_origin();

ALTER TABLE activity_event ADD COLUMN via_api boolean NOT NULL DEFAULT actor_via_api();

ALTER TABLE audit_event ADD COLUMN actor_token_id uuid NULL DEFAULT actor_api_token_id();

COMMENT ON COLUMN block.last_edited_via_api IS
  '마지막 편집이 공개 API 의 개인 토큰으로 왔는가(AC-4) — 사람은 last_edited_by 그대로. 트리거 tg_block_edit_origin 이 적는다.';
COMMENT ON COLUMN doc_update.via_api IS
  '공개 API 의 개인 토큰으로 쌓은 update 인가(AC-4). origin=''api'' 는 서버 명령의 경로(이동 · 휴지통 · 자동화 포함)라 다르다.';
COMMENT ON COLUMN page_version.api_editor_ids IS
  '그 구간에서 공개 API 로 고친 사람(AC-4) — editor_ids 의 부분집합. 화면은 그 이름 뒤에 "API 로" 를 붙인다.';
COMMENT ON COLUMN audit_event.actor_token_id IS
  '공개 API 의 개인 토큰으로 한 일이면 그 토큰 행 id(AC-4) — 토큰을 지워도 남는다(FK 없음).';
