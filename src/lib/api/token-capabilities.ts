/**
 * 개인 토큰의 능력(capabilities) — 읽기 전용 토큰 (MC-4 · F-09-02 · F-09-19 · 순수 — 브라우저 묶음에도 들어간다)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ⑮ · 마이그레이션 0178
 *       09-api-integrations.md F-09-02 *"토큰 × capability × 페이지 공유"* · F-09-19 *"프롬프트 인젝션"*
 *
 * 노션 통합의 능력과 같은 이름 · 뜻이다. **토큰의 능력은 사람의 권한과 곱이다** — 둘 다 있어야 된다(능력이 있어도 그 사람이 못 고치는 페이지는
 * 못 고치고, 사람이 고칠 수 있어도 능력이 없으면 못 한다). 판정은 문에서 한다(`/v1` — `v1Route` · MCP — `server.ts`) — 핸들러에 흩지 않는다.
 *
 *   read_content · update_content · insert_content   본문 · 데이터베이스 · 검색
 *   read_comments · insert_comments                  코멘트
 *   read_users · read_user_emails                    사용자(이메일은 `read_users` 를 전제 — 우리 `/v1/users` 가 이메일을 내주기 때문이다)
 */

export const TOKEN_CAPABILITIES = [
  'read_content',
  'update_content',
  'insert_content',
  'read_comments',
  'insert_comments',
  'read_users',
  'read_user_emails',
] as const

export type TokenCapability = (typeof TOKEN_CAPABILITIES)[number]

/** 새 토큰의 기본 · 0178 이전에 만든 토큰의 값 — 전부(지금과 같은 동작). */
export const ALL_CAPABILITIES: readonly TokenCapability[] = TOKEN_CAPABILITIES

/** 읽기 전용 — 에이전트에 먼저 쓰라고 권하는 묶음. 이메일은 뺀다. */
export const READ_ONLY_CAPABILITIES: readonly TokenCapability[] = ['read_content', 'read_comments', 'read_users']

/** 어느 토큰으로든 되는 주소 · 도구(자기 자신 — `GET /v1/users/me`). */
export type SelfCapability = 'self'

/** 화면의 말(체크박스 · 표). */
export const CAPABILITY_LABEL: Readonly<Record<TokenCapability, string>> = {
  read_content: '내용 읽기',
  update_content: '내용 고치기',
  insert_content: '내용 넣기',
  read_comments: '코멘트 읽기',
  insert_comments: '코멘트 달기',
  read_users: '사용자 읽기',
  read_user_emails: '이메일 보기',
}

/** 거부 글에 쓰는 영어 이름 — 노션 통합 설정의 이름. */
export const CAPABILITY_ENGLISH: Readonly<Record<TokenCapability, string>> = {
  read_content: 'Read content',
  update_content: 'Update content',
  insert_content: 'Insert content',
  read_comments: 'Read comments',
  insert_comments: 'Insert comments',
  read_users: 'Read user information',
  read_user_emails: 'Read user information including email addresses',
}

/** 짧은 이름(목록 한 줄의 조각). */
const CAPABILITY_SHORT: Readonly<Record<TokenCapability, string>> = {
  read_content: '읽기',
  insert_content: '넣기',
  update_content: '고치기',
  read_comments: '코멘트 읽기',
  insert_comments: '코멘트 달기',
  read_users: '사용자',
  read_user_emails: '이메일',
}

/** 노션과 같은 거부 글 — `/v1` 의 403 `restricted_resource`. */
export const MISSING_CAPABILITY_MESSAGE = 'Insufficient permissions for this endpoint.'

const KNOWN: ReadonlySet<string> = new Set(TOKEN_CAPABILITIES)

export function isTokenCapability(value: unknown): value is TokenCapability {
  return typeof value === 'string' && KNOWN.has(value)
}

/**
 * 능력의 목록 → 정리한 목록(고정된 차례 · 겹침은 하나로). 배열이 아니거나 · 비었거나 · 모르는 값이 있거나 · 이메일인데 `read_users` 가 없으면 null.
 * 마이그레이션 0178 의 CHECK 와 같은 판정이다.
 */
export function parseCapabilities(input: unknown): TokenCapability[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > TOKEN_CAPABILITIES.length * 4) return null
  if (!input.every(isTokenCapability)) return null
  const chosen = new Set<string>(input)
  if (chosen.has('read_user_emails') && !chosen.has('read_users')) return null
  return TOKEN_CAPABILITIES.filter((c) => chosen.has(c))
}

/** 능력을 가졌는가 — `capabilities` 는 토큰 컨텍스트의 것. */
export function capabilityAllows(capabilities: readonly TokenCapability[], needed: TokenCapability | SelfCapability): boolean {
  return needed === 'self' || capabilities.includes(needed)
}

/**
 * 이 컨텍스트가 그 능력을 가졌는가 — **개인 토큰의 컨텍스트만 제한된다**(`apiToken` 이 없는 컨텍스트는 사람의 권한이 전부다). 문은 늘 토큰의
 * 컨텍스트로만 부른다 — 이 함수는 사용자 객체의 이메일처럼 문 밖에서 한 번 더 물을 때 쓴다.
 */
export function contextAllows(ctx: { readonly apiToken?: { readonly capabilities: readonly TokenCapability[] } }, needed: TokenCapability | SelfCapability): boolean {
  return ctx.apiToken === undefined || capabilityAllows(ctx.apiToken.capabilities, needed)
}

/** 미리 정한 묶음 — 둘. 화면의 라디오가 쓴다. 나머지는 `custom`. */
export type CapabilityPreset = 'all' | 'read_only' | 'custom'

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x))

export function capabilityPreset(capabilities: readonly TokenCapability[]): CapabilityPreset {
  if (sameSet(capabilities, ALL_CAPABILITIES)) return 'all'
  if (sameSet(capabilities, READ_ONLY_CAPABILITIES)) return 'read_only'
  return 'custom'
}

/** 목록의 한 줄 — "전부" · "읽기 전용" · "읽기 · 넣기"(차례는 `TOKEN_CAPABILITIES`). */
export function capabilitySummary(capabilities: readonly TokenCapability[]): string {
  const preset = capabilityPreset(capabilities)
  if (preset === 'all') return '전부'
  if (preset === 'read_only') return '읽기 전용'
  return TOKEN_CAPABILITIES.filter((c) => capabilities.includes(c))
    .map((c) => CAPABILITY_SHORT[c])
    .join(' · ')
}

/** 웹훅 이벤트가 받으려면 필요한 능력 — 코멘트 이벤트는 `read_comments` · 나머지(페이지 · 데이터베이스 · 데이터 소스)는 `read_content`. `test` 는 없다. */
export function webhookEventCapability(eventType: string): TokenCapability | null {
  if (eventType === 'test') return null
  return eventType.startsWith('comment.') ? 'read_comments' : 'read_content'
}

/** 토큰이 받을 수 없는 이벤트들 — 구독을 만들 때 거부하고 · 배달 때 건너뛴다. */
export function eventsBeyondCapabilities(eventTypes: readonly string[], capabilities: readonly TokenCapability[]): string[] {
  return eventTypes.filter((t) => {
    const needed = webhookEventCapability(t)
    return needed !== null && !capabilities.includes(needed)
  })
}
