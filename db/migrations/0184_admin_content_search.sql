-- 관리자 콘텐츠 검색 — 74번 트랙 CS-1조각 (F-07-15 · F-11-06 나머지)
--
-- 정본: docs/research/00-canonical-data-model.md §3.8 끝 [보강] 감사 로그 ① · §3.10 [보강] 엔타이틀먼트(키는 소비자가 생길 때 더한다) · [보강 CS-1]
--       07-search-navigation.md F-07-15 *"관리자 콘텐츠 검색 · 감사는 `effective()` 의 항이 아니라 별도 경로"*
--
-- ① 감사 이벤트 둘 — `admin.content_searched`(검색 한 번) · `admin.content_exported`(CSV 한 번). 검색마다 한 줄을 쌓는다(보는 것 자체가
--    감사의 대상이다). 내용(제목 · 본문)은 싣지 않는다 — 질의 글(200자까지) · 필터 · 결과 수만. 기존 CHECK 를 같은 목록 + 둘로 바꾼다.
-- ② 요금제 키 `admin.content_search`(boolean · Enterprise 만) — 관리자 콘텐츠 검색을 **연다**. 모든 요금제가 키를 같은 종류로 갖는다
--    (`billing.db.test.ts` ①).

ALTER TABLE audit_event DROP CONSTRAINT ck_audit_event_type;
ALTER TABLE audit_event ADD CONSTRAINT ck_audit_event_type CHECK (event_type IN (
  'account.login', 'account.security_changed',
  'workspace.member_invited', 'workspace.member_joined', 'workspace.member_removed', 'workspace.member_role_changed',
  'workspace.setting_changed', 'workspace.exported', 'workspace.deleted', 'workspace.restored',
  'page.permission_changed', 'page.publish_changed', 'page.permanently_deleted',
  'admin.content_searched', 'admin.content_exported'));

INSERT INTO plan_entitlement (plan_id, key, kind, value)
SELECT p.id, 'admin.content_search', 'boolean', v.value
  FROM plan p
  JOIN (VALUES ('free', 'false'::jsonb), ('plus', 'false'::jsonb), ('business', 'false'::jsonb), ('enterprise', 'true'::jsonb)) AS v(code, value)
    ON v.code = p.code;
