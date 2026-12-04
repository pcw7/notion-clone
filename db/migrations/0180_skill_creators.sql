-- "스킬을 만들 수 있는 사람" — 워크스페이스 정책의 한 칸 — 68번 트랙 SK-2 (F-10-19)
--
-- 정본: docs/research/00-canonical-data-model.md §3.10 [보강 SK-1] 의 SK-2 절 · §3.2 `security_policy`
--
-- ① security_policy.skill_creators — 'members'(모든 멤버 · 기본) | 'admins'(소유자 · 멤버 관리자만).
--    스킬은 "저장된 프롬프트"라 만들기 · 설명 고치기가 곧 지시문을 세우는 일이다. 워크스페이스가 그 문을 좁힐 수 있게 한다.
--    끄기(스킬 표시 풀기)는 어느 쪽에서나 된다(안전한 쪽). 이 설정을 바꿔도 이미 있는 스킬은 그대로다 — 이 칸은 "다음에 누가 세우는가"만 정한다.
--    행이 없으면 기본값('members') — 다른 칸과 같다(읽는 쪽이 없는 행을 기본값으로 읽는다).
-- ② CHECK ck_security_policy_skill_creators — 두 값만. who_can_add_restricted_members 는 CHECK 이 없지만(0036 의 글자 칸) 이 칸은 처음부터 닫는다.
--
-- 판정은 `block/page-skill.ts` 의 `setPageSkillIn` 이 읽는다(앱 화면 · MCP 의 `create-pages`/`update-page` 의 `is_skill` 이 같은 명령이다).

ALTER TABLE security_policy
  ADD COLUMN skill_creators text NOT NULL DEFAULT 'members',
  ADD CONSTRAINT ck_security_policy_skill_creators CHECK (skill_creators IN ('members', 'admins'));

COMMENT ON COLUMN security_policy.skill_creators IS 'SK-2: 스킬을 세우거나 설명을 고칠 수 있는 사람 — members(모든 멤버 · 기본) | admins(소유자 · 멤버 관리자). 끄기는 늘 된다.';
