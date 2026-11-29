-- 프로필 사진 · 프라이버시 토글 둘 (AC-5 · F-14-15)
--
-- 정본: docs/research/00-canonical-data-model.md §3.2 [보강 AC-0] ⑬ [AC-5] · DDL 의 "user" · §3.1 [보강] 설정 정보구조 ②
--
-- ① **발견 가능성** — `"user".discoverable_by_email`(기본 켬). 끄면 그 사람과 워크스페이스를 함께 쓰지 않는 사람이 이메일로 공유 · 초대할 때
--    이름 · 사진을 알려 주지 않는다 — 응답이 아무의 것도 아닌 주소와 같다(게스트 초대는 대기 초대가 된다 · `workspace/guest.ts`). 설정의
--    값은 전용 칸에 둔다(설정 정보구조 ② — 해석의 자리가 사람 행을 읽는다).
-- ② **조회 기록** — 새 칸이 없다. `account.show_view_history` 는 0002 의 `"user".analytics_opt_out`(17 F-17-03 의 계정 층 — 노션의
--    "Show my view history" 가 바로 그것)을 뒤집어 읽고 쓴다.
-- ③ **사진 주소** — `"user".avatar_url` 에는 그 사람의 사진 경로만(`/api/avatars/{그 사람 id}/{22자 토큰}.{png|jpg|gif|webp}`). 바깥 주소 ·
--    남의 경로를 넣지 못한다(추적 픽셀 · 남의 사진). 지금까지 그 칸을 채우는 길이 없었다 — 시험이 남긴 바깥 주소는 비운다(사진이 없는
--    것과 같다 · 글자 아바타).
-- ④ 사람 전용 칸 — 0159 의 `tg_human_only_actor` 는 `"user"` 의 칸을 이름으로 적어 건다. 새 칸 `discoverable_by_email` 을 그 목록에 넣으려고
--    트리거를 다시 만든다(같은 함수 · 칸만 하나 더). `avatar_url` · `analytics_opt_out` 은 이미 들어 있다.

ALTER TABLE "user" ADD COLUMN discoverable_by_email boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN "user".discoverable_by_email IS
  '발견 가능성(AC-5) — 끄면 워크스페이스를 함께 쓰지 않는 사람이 이메일로 공유 · 초대할 때 이름 · 사진을 알려 주지 않는다(아무의 것도 아닌 주소와 같은 응답).';

UPDATE "user" SET avatar_url = NULL
 WHERE avatar_url IS NOT NULL
   AND NOT (starts_with(avatar_url, '/api/avatars/' || id::text || '/') AND avatar_url ~ '^/api/avatars/[0-9a-f-]{36}/[A-Za-z0-9_-]{22}\.(png|jpg|gif|webp)$');

ALTER TABLE "user"
  ADD CONSTRAINT ck_user_avatar_url CHECK (
    avatar_url IS NULL
    OR (starts_with(avatar_url, '/api/avatars/' || id::text || '/') AND avatar_url ~ '^/api/avatars/[0-9a-f-]{36}/[A-Za-z0-9_-]{22}\.(png|jpg|gif|webp)$')
  );

COMMENT ON COLUMN "user".avatar_url IS
  '프로필 사진(AC-5) — 그 사람의 사진 경로만(/api/avatars/{id}/{22자 토큰}.{확장자} · CHECK ck_user_avatar_url). 바이트는 파일 저장소의 avatars/{id}/{파일}.';

DROP TRIGGER tg_human_only_actor ON "user";
CREATE TRIGGER tg_human_only_actor
  BEFORE INSERT OR DELETE OR UPDATE OF type, bot_integration_id, status, deleted_at, primary_email_id, name, preferred_name, avatar_url,
    is_managed, managed_by_org_id, external_id, analytics_opt_out, support_access_granted_until, discoverable_by_email
  ON "user"
  FOR EACH ROW EXECUTE FUNCTION human_only_user_guard();
