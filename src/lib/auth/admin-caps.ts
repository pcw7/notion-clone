/**
 * 관리 권한 — 관리 역할(`admin_role`)이 묶는 넷 (80번 트랙 AR-1 · F-17-13 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 AR-1]
 *
 * 레벨이 아니라 **부분집합**이다 — 서로 포함하지 않는다(`content.moderate` 만 `content.read` 를 함께 가져야 하는 규칙 하나뿐).
 * 멤버 관리 · 역할 바꾸기 · 보안 설정 · 요금제 · 관리 역할 자체의 관리는 여기에 없다(스스로 권한을 올리는 길을 만들지 않는다).
 * DB 를 부르지 않는다 — 세션 컨텍스트 · 화면 · 명령이 함께 쓴다.
 */

export const ADMIN_CAPS = ['audit.read', 'content.read', 'content.moderate', 'analytics.read'] as const
export type AdminCap = (typeof ADMIN_CAPS)[number]

/** 화면의 이름 — 목록의 차례이기도 하다. */
export const ADMIN_CAP_LABELS: Readonly<Record<AdminCap, string>> = {
  'audit.read': '감사 로그 열람',
  'content.read': '콘텐츠 검색(목록 · 보기)',
  'content.moderate': '콘텐츠 조치(공유 회수 · 게시 취소 · 즉시 영구 삭제)',
  'analytics.read': '워크스페이스 분석',
}

export function isAdminCap(value: unknown): value is AdminCap {
  return typeof value === 'string' && (ADMIN_CAPS as readonly string[]).includes(value)
}

/** 역할이 담을 수 있는 권한 목록인가 — 비지 않고 · 알려진 것만 · 중복 없고 · 조치면 열람을 함께(DB 의 CHECK 와 같은 규칙). */
export function isValidAdminCapSet(value: unknown): value is readonly AdminCap[] {
  if (!Array.isArray(value) || value.length === 0) return false
  if (!value.every(isAdminCap)) return false
  if (new Set(value).size !== value.length) return false
  return !value.includes('content.moderate') || value.includes('content.read')
}

/** 알려진 권한만 · 중복 없이 · 정해진 차례로. DB 에서 읽은 값을 컨텍스트에 싣기 전에 건다(닫힌 쪽 — 모르는 값은 버린다). */
export function normalizeAdminCaps(value: readonly string[] | null | undefined): readonly AdminCap[] {
  if (!value) return []
  return ADMIN_CAPS.filter((cap) => value.includes(cap))
}

/** 관리 역할을 받을 수 있는 워크스페이스 역할(DB 의 `ck_workspace_member_admin_role` 과 같다) — owner 는 이미 다 가진다. */
export function canHoldAdminRole(workspaceRole: string): boolean {
  return workspaceRole === 'member' || workspaceRole === 'membership_admin'
}
