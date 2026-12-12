-- 관리 역할 — 워크스페이스 소유자가 "관리 권한의 부분집합"을 묶어 멤버에게 준다 — 80번 트랙 AR-1 (F-17-13)
--
-- 정본: docs/research/00-canonical-data-model.md §3.3 [보강 AR-1] · §3.10 [보강] 엔타이틀먼트 · §3.8 끝 [보강] 감사 로그 ① · [보강 RD-1] ③(조직 잠금은 범위 밖)
--
-- ① `admin_role` — 워크스페이스 안의 역할 정의. `caps` 는 관리 권한 넷의 부분집합(`audit.read` · `content.read` · `content.moderate` · `analytics.read`)이다.
--    비지 않고 · 모르는 권한이 없고 · 중복이 없고 · `content.moderate` 면 `content.read` 를 함께 가진다(조치는 목록을 본 사람의 것).
--    이름은 워크스페이스 안에서 대소문자를 무시하고 유일하다(부분 UNIQUE 아님 — 지우기는 행 삭제다).
-- ② `workspace_member.admin_role_id` — 멤버에게 준 역할. `(workspace_id, admin_role_id)` 복합 FK 가 **같은 워크스페이스의 역할만** 가리키게 한다
--    (`admin_role` 의 `UNIQUE (workspace_id, id)` 가 그 닻). 역할을 지우면 배정은 풀린다 — 복합 FK 에서도 PG15+ 의 `ON DELETE SET NULL (admin_role_id)`
--    열 목록 형식이 되므로 워크스페이스 칸은 건드리지 않고 그 칸만 비운다(NOT NULL 인 워크스페이스 칸을 비우려다 실패하지 않는다).
--    CHECK: 배정은 `member` · `membership_admin` 에게만(owner 는 이미 다 가진다 · 게스트 · 제한된 멤버는 관리 권한을 받지 않는다).
--    역할을 바꾸거나(강등 · 게스트로) 내보내는 명령은 같은 트랜잭션에서 배정을 먼저 비운다 — 빠뜨리면 이 CHECK 가 실패로 드러낸다.
-- ③ FK 칼럼 색인(§3.3 — 부모 행을 지울 때 자식 표를 훑지 않게): `workspace_member (workspace_id, admin_role_id) WHERE admin_role_id IS NOT NULL`
--    (역할 지우기 · 역할별 배정 수) · `admin_role (created_by) WHERE created_by IS NOT NULL`.
-- ④ 감사 이벤트 다섯 — `admin_role.created` · `.updated` · `.deleted` · `.assigned` · `.revoked`. 기존 CHECK 를 같은 목록 + 다섯으로 바꾼다.
-- ⑤ 요금제 키 `admin.custom_roles`(boolean · Enterprise 만) — 역할 정의 · 배정이 **효력을 갖는가**. 내려가면 정의 · 배정은 남고 효력만 꺼진다(읽을 때 판정).

CREATE TABLE admin_role (
  id           uuid PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspace(id) ON DELETE CASCADE,
  name         text NOT NULL,
  caps         text[] NOT NULL,
  created_by   uuid NULL REFERENCES "user"(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT ck_admin_role_name CHECK (char_length(name) BETWEEN 1 AND 100 AND name !~ '^\s|\s$'),
  CONSTRAINT ck_admin_role_caps_known CHECK (
    caps <@ ARRAY['audit.read', 'content.read', 'content.moderate', 'analytics.read']::text[]
  ),
  CONSTRAINT ck_admin_role_caps_nonempty CHECK (cardinality(caps) >= 1),
  -- 중복 없음 — CHECK 는 하위 질의를 못 쓰므로 알려진 넷의 등장 횟수가 각각 1 이하임을 본다(위의 부분집합 CHECK 와 함께면 중복이 없다)
  CONSTRAINT ck_admin_role_caps_distinct CHECK (
    cardinality(array_positions(caps, 'audit.read')) <= 1 AND cardinality(array_positions(caps, 'content.read')) <= 1
    AND cardinality(array_positions(caps, 'content.moderate')) <= 1 AND cardinality(array_positions(caps, 'analytics.read')) <= 1
  ),
  CONSTRAINT ck_admin_role_moderate_needs_read CHECK (NOT ('content.moderate' = ANY (caps)) OR 'content.read' = ANY (caps)),
  -- 복합 FK 의 닻 — 워크스페이스가 다른 역할을 가리키지 못하게
  CONSTRAINT ux_admin_role_workspace_id UNIQUE (workspace_id, id)
);

CREATE UNIQUE INDEX ux_admin_role_name ON admin_role (workspace_id, lower(name));
CREATE INDEX ix_admin_role_created_by ON admin_role (created_by) WHERE created_by IS NOT NULL;

ALTER TABLE workspace_member ADD COLUMN admin_role_id uuid NULL;

ALTER TABLE workspace_member ADD CONSTRAINT fk_workspace_member_admin_role
  FOREIGN KEY (workspace_id, admin_role_id) REFERENCES admin_role (workspace_id, id)
  ON DELETE SET NULL (admin_role_id);

ALTER TABLE workspace_member ADD CONSTRAINT ck_workspace_member_admin_role
  CHECK (admin_role_id IS NULL OR role IN ('member', 'membership_admin'));

CREATE INDEX ix_workspace_member_admin_role ON workspace_member (workspace_id, admin_role_id) WHERE admin_role_id IS NOT NULL;

COMMENT ON TABLE admin_role IS
  'AR-1: 관리 역할 — 소유자가 관리 권한(audit.read · content.read · content.moderate · analytics.read)의 부분집합을 묶은 것. 멤버 관리 · 보안 · 요금제 · 관리 역할 자체는 권한에 없다.';
COMMENT ON COLUMN workspace_member.admin_role_id IS
  'AR-1: 준 관리 역할 — member · membership_admin 만 · 요금제 admin.custom_roles(Enterprise) 일 때만 효력이 있다(읽을 때 판정).';

ALTER TABLE audit_event DROP CONSTRAINT ck_audit_event_type;
ALTER TABLE audit_event ADD CONSTRAINT ck_audit_event_type CHECK (event_type IN (
  'account.login', 'account.security_changed',
  'workspace.member_invited', 'workspace.member_joined', 'workspace.member_removed', 'workspace.member_role_changed',
  'workspace.setting_changed', 'workspace.exported', 'workspace.deleted', 'workspace.restored',
  'page.permission_changed', 'page.publish_changed', 'page.permanently_deleted',
  'admin.content_searched', 'admin.content_exported',
  'admin_role.created', 'admin_role.updated', 'admin_role.deleted', 'admin_role.assigned', 'admin_role.revoked'));

INSERT INTO plan_entitlement (plan_id, key, kind, value)
SELECT p.id, 'admin.custom_roles', 'boolean', v.value
  FROM plan p
  JOIN (VALUES ('free', 'false'::jsonb), ('plus', 'false'::jsonb), ('business', 'false'::jsonb), ('enterprise', 'true'::jsonb)) AS v(code, value)
    ON v.code = p.code;
