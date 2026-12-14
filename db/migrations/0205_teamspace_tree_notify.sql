-- teamspace 의 이름 · 아이콘 · 상태가 바뀌면 열린 사이드바에 알린다 — ST-3 (F-07-16 · F-06-04)
--
-- 정본: docs/research/00-canonical-data-model.md §3.7 런타임 구독 레지스트리 · [보강 ST-1] 사이드바 트리의 실시간 갱신 ·
--         [보강 ST-3] teamspace 머리의 실시간 갱신
--       본보기 0204_workspace_tree_notify.sql(같은 채널 `workspace_tree` · 문장 수준 전이 표 · 워크스페이스 id 하나만)
--
-- 0204 는 `block` 만 걸었다 — 사이드바의 teamspace 머리(이름 · 아이콘)와 줄 자체는 `teamspace` 표에서 오므로 신호가 없었다.
-- 이 마이그레이션이 `teamspace` 에 같은 신호를 건다. 표를 만들지 않고 · 채널도 새로 만들지 않는다(허브 · SSE · 화면은 그대로).
--
-- 사이드바(`listMyTeamspaces`)가 읽는 칸만 신호를 낸다:
--   만들기 · 지우기(INSERT · DELETE) · 이름(`name`) · 아이콘(`icon`) · 가시성(`visibility` — private 는 멤버가 아니면 줄이 없다) ·
--   보관 시각(`archived_at` — 보관되면 줄이 사라지고 되살리면 돌아온다)
-- 이 바뀔 때다. **내지 않는 것:** 초대 규칙(`who_can_invite`) · 기본 여부(`is_default`) · 멤버 기본 레벨 — 사이드바에 보이지 않는다.
--
-- 멤버십(`teamspace_member`)은 더하지 않는다 — 0028 의 `tg_collab_access_teamspace_member*` 가 이미 `collab_access`('ws:…')를
-- 내고 허브(`tree-feed.ts`)가 그 신호를 받아 `onAccess` 로 같은 "다시 읽어라"를 보낸다. 보관도 0028 `tg_collab_access_teamspace` 가
-- 이미 `collab_access` 를 내지만, 이름 · 아이콘 · 만들기 · 지우기에는 없어서 여기서 함께 걸어 한 곳에서 읽히게 한다.
--
-- 롤백하면 신호도 가지 않고 · 한 트랜잭션의 같은 워크스페이스 신호는 Postgres 가 커밋 때 하나로 합친다.

CREATE FUNCTION tree_notify_teamspace_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (SELECT DISTINCT workspace_id FROM new_rows) w;
  RETURN NULL;
END $$;

CREATE FUNCTION tree_notify_teamspace_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (SELECT DISTINCT workspace_id FROM old_rows) w;
  RETURN NULL;
END $$;

CREATE FUNCTION tree_notify_teamspace_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('workspace_tree', w.workspace_id::text)
    FROM (
      SELECT DISTINCT n.workspace_id
        FROM new_rows n
        JOIN old_rows o ON o.id = n.id
       WHERE n.name        IS DISTINCT FROM o.name
          OR n.icon        IS DISTINCT FROM o.icon
          OR n.visibility  IS DISTINCT FROM o.visibility
          OR n.archived_at IS DISTINCT FROM o.archived_at
    ) w;
  RETURN NULL;
END $$;

COMMENT ON FUNCTION tree_notify_teamspace_update() IS
  'ST-3: 사이드바에 보이는 teamspace 칸(이름 · 아이콘 · 가시성 · 보관)이 바뀌면 그 워크스페이스의 열린 사이드바에 "다시 읽어라"를 보낸다. 워크스페이스 id 만 싣는다.';

CREATE TRIGGER tg_teamspace_tree_notify_insert
  AFTER INSERT ON teamspace
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION tree_notify_teamspace_insert();

CREATE TRIGGER tg_teamspace_tree_notify_update
  AFTER UPDATE ON teamspace
  REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION tree_notify_teamspace_update();

CREATE TRIGGER tg_teamspace_tree_notify_delete
  AFTER DELETE ON teamspace
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT EXECUTE FUNCTION tree_notify_teamspace_delete();
