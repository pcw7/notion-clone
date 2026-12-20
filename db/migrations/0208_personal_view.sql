-- 나만 보는 뷰 — 모양 · 색인 · 신호 — OV-1 (F-04-01 · F-04-17)
--
-- 정본: docs/research/00-canonical-data-model.md §3.6 `view.owner_user_id` [보강 OV-1] · §3.7 [보강] X-5 의 단계 ⑯(개인 설정의 신호)
--
-- `view.owner_user_id` 는 0015 부터 "값이 있으면 개인 뷰"로 정해 두고 쓰지 않았다(값이 든 행이 없다). 이 파일부터 쓴다.
--
-- ── ① 모양 ──
-- 개인 뷰는 데이터베이스의 탭(`owner_kind = 'database_view'`)이고 폼 · 대시보드가 아니다. 대시보드 위젯 · 페이지의 레이아웃 탭 · 폼은 여럿이
-- 함께 쓰는 자리라 한 사람의 것이 될 수 없다. 기본 템플릿(`default_template_page_id`)은 "이 뷰에서 새로 만들면"의 모두의 설정이라 개인 뷰에는
-- 걸리지 않는다.
--
-- ── ② 사람이 지워지면 ──
-- `view_user_override` 와 같다(0059 — `ON DELETE CASCADE`). 0015 는 동작을 적지 않아(NO ACTION) 개인 뷰가 있는 `"user"` 행은 지울 수 없게
-- 된다. 계정 삭제 명령은 그 행을 지우지 않고 표시만 하므로(`auth/account-deletion.ts`) 개인 뷰는 남고, 주인이 들어올 수 없으니 아무에게도
-- 보이지 않는다.
--
-- ── ③ 신호 — 공유 뷰는 모두에게, 개인 뷰는 주인에게만 ──
-- 뷰가 바뀌면 `data_source_change` 에 `view` 를 적고 표의 신호를 보낸다(0063 · 0153) — 그 표를 보는 모두가 델타를 읽는다. 개인 뷰는 적지 않고
-- 0154 의 개인 신호(`p:<표>:<뷰>:<사람>:<보낸 탭>` · `view_personal_change`)를 주인에게만 보낸다. 개인 뷰의 손 순서(`row_position`)는 신호를 내지
-- 않는다 — 그 명령이 뷰 행의 `updated_at` 을 함께 고쳐 개인 신호 하나가 된다(행을 지우거나 복제하는 사람이 남의 개인 뷰 자리를 지우고 넣을 때
-- 그 주인에게 신호가 갈 까닭이 없다 — 행의 신호는 따로 간다). 공유 뷰의 손 순서는 지금 그대로다.
--
-- 기존 행: 해당 없음(개인 뷰가 없다 · 공유 뷰의 신호는 그대로다).

-- ① 모양
ALTER TABLE view
  ADD CONSTRAINT ck_view_personal_kind
    CHECK (owner_user_id IS NULL OR (owner_kind = 'database_view' AND type NOT IN ('form', 'dashboard'))),
  ADD CONSTRAINT ck_view_personal_no_template
    CHECK (owner_user_id IS NULL OR default_template_page_id IS NULL);

-- 한 사람 · 한 데이터베이스의 개인 뷰를 세고(상한) 차례대로 읽는다(탭) · 사람을 지울 때(FK)
CREATE INDEX ix_view_personal ON view (owner_user_id, database_id, order_idx, id) WHERE owner_user_id IS NOT NULL;

COMMENT ON COLUMN view.owner_user_id IS
  '정본 §3.6 [보강 OV-1]. NULL = 공유 뷰 · 값 = 그 사람에게만 있는 개인 뷰(소유자 · 관리자에게도 없는 것이다).';

-- ② 사람이 지워지면
ALTER TABLE view
  DROP CONSTRAINT view_owner_user_id_fkey,
  ADD CONSTRAINT view_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES "user"(id) ON DELETE CASCADE;

-- ③ 신호 — 개인 신호 하나(0154 의 `view_personal_notify` 가 하던 것을 두 트리거가 나눠 쓴다).
-- `gone` 이면 뷰가 지워졌다 — 표시 행은 FK 로 함께 사라지므로 적지 않고 신호만 보낸다.
CREATE FUNCTION view_personal_log(source uuid, view_ref uuid, user_ref uuid, gone boolean) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF source IS NULL THEN
    RETURN;
  END IF;
  IF NOT gone THEN
    INSERT INTO view_personal_change (view_id, user_id) VALUES (view_ref, user_ref)
      ON CONFLICT (view_id, user_id) DO UPDATE SET xid = pg_current_xact_id(), at = now();
  END IF;
  PERFORM pg_notify('db_rows', 'p:' || source::text || ':' || view_ref::text || ':' || user_ref::text || ':'
                    || coalesce(current_setting('notion.view_origin', true), ''));
END $$;

CREATE OR REPLACE FUNCTION view_personal_notify() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target_view uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.view_id ELSE NEW.view_id END;
  target_user uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
  source uuid;
BEGIN
  SELECT v.data_source_id INTO source FROM view v WHERE v.id = target_view;
  -- 뷰 · 사람이 지워지는 중(cascade) — 알릴 화면이 없다(표시 행도 FK 로 함께 사라진다)
  IF source IS NULL OR NOT EXISTS (SELECT 1 FROM "user" u WHERE u.id = target_user) THEN
    RETURN NULL;
  END IF;
  PERFORM view_personal_log(source, target_view, target_user, false);
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION db_rows_notify_view() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.owner_user_id IS NULL THEN
      PERFORM db_rows_log(OLD.data_source_id, 'view', NULL, OLD.id);
    ELSE
      PERFORM view_personal_log(OLD.data_source_id, OLD.id, OLD.owner_user_id, true);
    END IF;
    RETURN NULL;
  END IF;
  -- 개인 뷰를 모두에게 내놓으면 새 값이 공유다 — 모두에게 알린다
  IF NEW.owner_user_id IS NULL THEN
    PERFORM db_rows_log(NEW.data_source_id, 'view', NULL, NEW.id);
  ELSE
    PERFORM view_personal_log(NEW.data_source_id, NEW.id, NEW.owner_user_id, false);
  END IF;
  RETURN NULL;
END $$;

-- 개인 뷰의 자리는 표를 찾지 않는다(source 가 NULL) — `db_rows_log` 가 아무것도 하지 않는다
CREATE OR REPLACE FUNCTION db_rows_notify_row_position() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target row_position;
BEGIN
  target := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  PERFORM db_rows_log((SELECT data_source_id FROM view WHERE id = target.view_id AND owner_user_id IS NULL),
                      'position', target.row_id, target.view_id);
  RETURN NULL;
END $$;
