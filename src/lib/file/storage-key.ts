/**
 * 저장소 키 검사 — 로컬 드라이버와 S3 호환 드라이버(R2-1)가 함께 쓴다.
 *
 * `storage.ts` 에서 떼어 냈다 — `storage.ts` 는 드라이버를 고르려고 `s3-storage.ts` 를 가져오고, `s3-storage.ts` 는 이 검사를 쓴다.
 * 한 파일에 두면 두 모듈이 서로를 가져오는 순환이 된다.
 */

/**
 * 역슬래시(U+005C). **소스에 직접 쓰지 않는다** — 이 저장소를 고치는 도구들이
 * 이스케이프를 한 겹 먹어서 문자열이 닫히지 않는 일을 실제로 겪었다.
 */
const BACKSLASH = String.fromCharCode(0x5c)

/**
 * 키가 저장 폴더 안을 가리키는가. 아니면 null.
 *
 * **경로 정규화(`path.normalize`)를 쓰지 않는다.** 스토리지 키는 플랫폼 경로가 아니라
 * S3 식 키라 구분자가 늘 `/` 다. 정규화하면 윈도우에서 `ws/a.png` 가 역슬래시 형태로
 * 바뀌어 **들어온 키와 나간 키가 달라진다** — 키를 비교하거나 기록하는 쪽이 조용히
 * 어긋난다(실제로 테스트가 이걸 잡았다). 대신 세그먼트를 직접 본다.
 */
export function safeKey(key: string): string | null {
  if (key === '' || key.startsWith('/')) return null
  // 역슬래시는 리눅스에서 파일명의 일부로 통과해 버리므로 아예 받지 않는다.
  if (key.includes(BACKSLASH)) return null
  // `C:` 같은 드라이브 접두어.
  if (/^[a-zA-Z]:/.test(key)) return null
  const segments = key.split('/')
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null
  return key
}
