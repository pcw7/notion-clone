-- 관련 데이터베이스 탭 — LT-1 (F-16-08 · F-16-06 · 73번 트랙 첫 조각)
--
-- 정본: docs/research/00-canonical-data-model.md §3.6 `view`(`owner_kind='layout_tab'` · 불변식 VW1 · VW2 · VW3) · `layout_tab`
--       · [보강 LT-1] 관련 데이터베이스 탭
--       16-item-layout.md F-16-08 *"layout_tab(kind='linked_view', view_id, relation_property_id, name, icon, order_idx)"* · R2 · R3
--
-- ──────────────────────────────────────────────────────────────────────
-- 왜 — 탭 정의가 처음 쓰인다
-- ──────────────────────────────────────────────────────────────────────
--
-- 0044 는 `layout_tab` 에 `kind='linked_view'` · `view_id` · `relation_property_id` 를 두었지만 쓰는 곳이 없었다. 이제 탭을 만들면
-- 그 뷰(`owner_kind='layout_tab'`)와 탭 행이 한 트랜잭션에서 선다. 코드가 지키던 것을 표로 올린다 — 코드 한 곳이 어긋나도 표가 거부한다.
--
-- ① 탭의 관계 속성은 **이 레이아웃의 소스의 속성**이다 — (relation_property_id, data_source_id) 복합 FK. 0044 가 `property` 에 둔
--    `ux_property_source` 가 가리킬 자리다. 지우면 관계 속성만 비운다(`ON DELETE SET NULL (relation_property_id)` — PG15+) —
--    `data_source_id` 는 NOT NULL 이라 칸을 지정하지 않으면 지울 수 없다. 비운 탭은 "구성 오류"로 남는다(자동으로 지우지 않는다).
--    content 탭은 관계 속성이 없으므로(NULL) 이 FK 를 지나지 않는다(MATCH SIMPLE).
-- ② 탭의 뷰는 `owner_kind='layout_tab'` 인 뷰다 — 트리거. 보통 DB 뷰를 탭에 끼우면 VW2("DB 뷰 탭 목록에 노출되지 않는다")가 뒤집힌다.
-- ③ 한 뷰는 한 탭의 것이다 — 부분 UNIQUE. 둘이 나눠 쓰면 한쪽을 지울 때(뷰 CASCADE) 다른 탭이 사라진다.
-- ④ 탭 뷰는 데이터베이스에 붙지 않는다 — `database_id` 도 대시보드 부모도 없다(`ck_view_layout_tab_detached`). 소스(`data_source_id`)는
--    대상 표 T 다. DB 뷰 탭 목록은 `database_id` 로 걸러 오므로 이 뷰는 어느 목록에도 들어갈 길이 없다(VW2 의 두 번째 그물).

-- ① 관계 속성은 이 레이아웃의 소스의 것
ALTER TABLE layout_tab
  ADD CONSTRAINT fk_layout_tab_relation_source
  FOREIGN KEY (relation_property_id, data_source_id)
  REFERENCES property (id, data_source_id)
  ON DELETE SET NULL (relation_property_id);

-- ② 탭의 뷰는 layout_tab 뷰다
CREATE FUNCTION layout_tab_view_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- 뷰가 아예 없는 탭은 0044 의 `ck_layout_tab_view` 몫이다(BEFORE 트리거가 CHECK 보다 먼저 도므로 여기서 가로채지 않는다)
  IF NEW.kind = 'linked_view' AND NEW.view_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM view v WHERE v.id = NEW.view_id AND v.owner_kind = 'layout_tab'
  ) THEN
    RAISE EXCEPTION 'linked_view 탭의 뷰는 owner_kind=layout_tab 이어야 합니다: %', NEW.view_id
      USING ERRCODE = '23514', CONSTRAINT = 'trg_layout_tab_view';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER trg_layout_tab_view
  BEFORE INSERT OR UPDATE OF kind, view_id ON layout_tab
  FOR EACH ROW EXECUTE FUNCTION layout_tab_view_guard();

-- ③ 한 뷰는 한 탭의 것
CREATE UNIQUE INDEX layout_tab_one_view ON layout_tab (view_id) WHERE view_id IS NOT NULL;

-- ④ 탭 뷰는 데이터베이스에 붙지 않는다
ALTER TABLE view
  ADD CONSTRAINT ck_view_layout_tab_detached
  CHECK (owner_kind <> 'layout_tab' OR (database_id IS NULL AND dashboard_view_id IS NULL));
