/**
 * 프로필 사진 — 주소의 모양 · 저장 열쇠 · 글자 아바타 (AC-5 · F-14-15 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑬ [AC-5] · DDL 의 "user".avatar_url(CHECK ck_user_avatar_url — 0160)
 *
 *   · `"user".avatar_url` 에는 **우리 사진 경로만** 산다 — `/api/avatars/{그 사람 id}/{22자 토큰}.{png|jpg|gif|webp}`(CHECK). 바깥 주소를
 *     넣지 못한다(추적 픽셀 · 남의 사진을 내 사진으로). 올릴 때마다 토큰이 새로 나므로 주소가 바뀐다 — 받은 쪽은 오래 캐시해도 된다.
 *   · 바이트는 파일 저장소(`file/storage.ts` — 블록의 파일과 같은 드라이버)의 `avatars/{사람 id}/{토큰}.{확장자}` 에 둔다. `file` 표에는
 *     넣지 않는다 — 그 표는 워크스페이스의 것(`workspace_id` NOT NULL · 참조 수)이고 사진은 계정의 것이다.
 *   · 화면은 사진이 없거나 못 받으면 **이름의 첫 글자**를 그 사람의 색 위에 그린다(`personInitial` · `personColor` — 접속자 표시와 같은 값).
 *
 * 순수 모듈이다 — 서버(경로 검사 · 서빙)와 화면(아바타)이 함께 쓴다.
 */

/** 받는 확장자 — 받는 이미지 넷(`file/limits.ts` `ALLOWED_IMAGE_MIME`)의 것. SVG 는 받지 않는다(스크립트를 품는다). */
export const AVATAR_EXTENSIONS = ['png', 'jpg', 'gif', 'webp'] as const
export type AvatarExtension = (typeof AVATAR_EXTENSIONS)[number]

const MIME_OF: Readonly<Record<AvatarExtension, string>> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
/** 파일 이름 — 22자 토큰(16바이트 base64url) + 확장자. CHECK(0160)와 같은 모양. */
const FILE = /^([A-Za-z0-9_-]{22})\.(png|jpg|gif|webp)$/
const PATH = new RegExp(`^/api/avatars/(${UUID})/([A-Za-z0-9_-]{22}\\.(?:png|jpg|gif|webp))$`)

/** 사진 경로 — 그 사람의 것. */
export function avatarPath(userId: string, token: string, extension: AvatarExtension): string {
  return `/api/avatars/${userId}/${token}.${extension}`
}

/** 경로를 사람 id 와 파일 이름으로 — 모양이 틀리면 null. */
export function parseAvatarPath(path: string): { readonly userId: string; readonly file: string } | null {
  const m = PATH.exec(path)
  return m === null ? null : { userId: m[1] as string, file: m[2] as string }
}

/** 파일 이름이 사진 파일의 모양인가 — 서빙 라우트가 주소에서 받는 값을 먼저 거른다. 맞으면 그 MIME. */
export function avatarFileMime(file: string): string | null {
  const m = FILE.exec(file)
  return m === null ? null : MIME_OF[m[2] as AvatarExtension]
}

/** 저장소의 열쇠 — `avatars/{사람 id}/{파일 이름}`. */
export function avatarStorageKey(userId: string, file: string): string {
  return `avatars/${userId}/${file}`
}

/**
 * 읽은 값을 화면의 사진 주소로 — 우리 사진 경로의 모양일 때만(바깥 주소 · 망가진 값은 null → 글자 아바타). DB 의 CHECK 가 이미 막지만
 * 화면은 받은 값을 믿지 않는다(접속자 표시의 값은 협업 서버를 거쳐 온다).
 */
export function avatarUrlOf(raw: unknown): string | null {
  return typeof raw === 'string' && PATH.test(raw) ? raw : null
}

/** 아바타의 글자 — 이름의 첫 글자(한글이면 그 한 글자 · 영문이면 대문자). 없으면 "?". */
export function personInitial(name: string): string {
  const first = [...name.trim()][0]
  return first === undefined ? '?' : first.toUpperCase()
}

/** 사람마다 정해진 색(user_id 의 해시) — 모두의 화면에서 같은 사람은 같은 색. 흰 글자가 읽히는 진한 색들. */
const PALETTE = ['#e03e3e', '#d9730d', '#0f7b6c', '#0b6e99', '#6940a5', '#ad1a72', '#64473a', '#2e7d32'] as const

export function personColor(userId: string): string {
  let hash = 0
  for (let i = 0; i < userId.length; i += 1) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0
  return PALETTE[hash % PALETTE.length] as string
}
