-- 마지막으로 나간 시각 — 다시 들어와도 남는다 (IL-1 · F-14-10)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 `workspace_member` · 불변식 M1 · [보강 IL-1] ④
--
-- 초대 링크는 "링크를 만든 뒤에 나갔거나 내보내진 사람"을 들이지 않는다. 그런데 `removed_at` 은 다시 들어오면 비워진다 — 내보낸 사람을 누군가
-- 페이지 하나의 게스트로 다시 부르면, 그 사람이 쥐고 있던 옛 링크로 멤버까지 올라갈 수 있었다(게스트는 관리자가 아닌 사람도 부를 수 있다).
-- 그래서 비워지지 않는 칸을 따로 둔다. 쓰는 곳이 여럿이라(내보내기 · 나가기 · 게스트 빼기 · 계정 지우기) 트리거가 적는다.

ALTER TABLE workspace_member ADD COLUMN last_removed_at timestamptz NULL;
UPDATE workspace_member SET last_removed_at = removed_at WHERE removed_at IS NOT NULL;

COMMENT ON COLUMN workspace_member.last_removed_at IS '마지막으로 나간(내보내진) 시각 — 다시 들어와도 비우지 않는다. 트리거가 적는다(0229)';

CREATE FUNCTION workspace_member_last_removed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.last_removed_at := NEW.removed_at;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_workspace_member_last_removed
  BEFORE INSERT OR UPDATE OF removed_at ON workspace_member
  FOR EACH ROW WHEN (NEW.removed_at IS NOT NULL)
  EXECUTE FUNCTION workspace_member_last_removed();
