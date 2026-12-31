-- 비밀 초대 링크 — 워크스페이스마다 살아 있는 것 하나 · 언제나 멤버로 · 기한이 있다 — IL-1조각 (F-14-10)
--
-- 정본: docs/research/00-canonical-data-model.md §3.2 `workspace_invite` · §3.3 [보강 IL-1]
--       0002 의 `kind = 'link'` 를 처음으로 쓴다. 토큰은 0005 대로 해시만 저장한다.
--
-- ① 살아 있는 링크는 워크스페이스마다 하나 — 다시 만들기(rotate)가 옛 것을 끄는 것을 빠뜨리면 새 행이 서지 않는다. 링크가 샜을 때의 유일한 방어가
--    다시 만들기라(14 F-14-10), "바꿨는데 옛 링크도 통한다" 가 있으면 안 된다.
-- ② 링크는 `member` 로만 들인다 — 받는 사람을 모르는 링크로 owner · membership_admin 이 생기지 않는다(게스트 링크는 0035 가 이미 막는다).
-- ③ 기한이 꼭 있다. 여러 번 쓰므로 `accepted_at` · `accepted_by_user_id` 를 적지 않는다(누가 들어왔는지는 `workspace_member` 와 감사 로그가 안다).
--
-- 기존 행: `kind = 'link'` 인 행을 만드는 코드가 없었다.

CREATE UNIQUE INDEX ux_workspace_invite_link_live
  ON workspace_invite (workspace_id)
  WHERE kind = 'link' AND revoked_at IS NULL;

ALTER TABLE workspace_invite
  ADD CONSTRAINT ck_workspace_invite_link CHECK (
    kind <> 'link'
    OR (role = 'member' AND expires_at IS NOT NULL AND token_hash IS NOT NULL AND accepted_at IS NULL AND accepted_by_user_id IS NULL)
  );

COMMENT ON INDEX ux_workspace_invite_link_live IS
  'IL-1 ①. 살아 있는(끄지 않은) 초대 링크는 워크스페이스마다 하나 — 기한이 지난 것도 끄고 나서 새로 만든다.';
