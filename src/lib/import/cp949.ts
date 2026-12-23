/**
 * CP949(windows-949 · UHC) 판독 — CV-1 (F-09-12 · 순수 · 의존성 없음)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 CV-1] ②
 *
 * **Node 의 `TextDecoder('euc-kr')` 를 그대로 쓰면 글이 조용히 깨진다** — KS X 1001 만 알고, CP949 의 확장 한글(똠 · 햏 · 펲 …)은 `fatal` 이어도
 * 앞 바이트를 버리거나 제어 문자로 흘린다(Node 24 · ICU 78 에서 `81 41` → `A` · `8C 63` → U+008C `c`). 그래서 바이트를 여기서 짝으로 끊는다.
 *
 *   · KS X 1001 영역(앞 · 뒤 바이트 모두 A1~FE) — `TextDecoder` 에 짝 하나씩 물어 표를 만든다
 *   · 확장 영역 — KS X 1001 에 없는 한글 음절 8,822자를 **유니코드 순서대로** 담은 영역이라 표 없이 계산된다. 앞 81~A0 은 뒤 41~5A · 61~7A ·
 *     81~FE(178자씩), 앞 A1~C5 는 뒤 41~5A · 61~7A · 81~A0(84자씩), 마지막 C6 은 41~52
 *
 * 모르는 바이트가 하나라도 있으면 null.
 */

let tables: { readonly standard: ReadonlyMap<number, string>; readonly extended: readonly string[] } | null = null

function buildTables(): NonNullable<typeof tables> {
  const decoder = new TextDecoder('euc-kr', { fatal: true })
  const standard = new Map<number, string>()
  for (let lead = 0xa1; lead <= 0xfe; lead += 1) {
    for (let trail = 0xa1; trail <= 0xfe; trail += 1) {
      try {
        const ch = decoder.decode(Uint8Array.of(lead, trail))
        if (ch.length === 1 && ch.charCodeAt(0) >= 0xa0) standard.set((lead << 8) | trail, ch)
      } catch {
        // 빈 자리
      }
    }
  }
  // 1998년에 더해진 세 자리(€ · ® · ㉾) — 엑셀이 쓴다
  standard.set(0xa2e6, '€').set(0xa2e7, '®').set(0xa2e8, '㉾')
  const inStandard = new Set(standard.values())
  const extended: string[] = []
  for (let code = 0xac00; code <= 0xd7a3; code += 1) {
    const ch = String.fromCharCode(code)
    if (!inStandard.has(ch)) extended.push(ch)
  }
  return { standard, extended }
}

/** 확장 영역의 뒤 바이트 순번 — 41~5A · 61~7A · 81~FE. 아니면 -1. */
function trailIndex(trail: number): number {
  if (trail >= 0x41 && trail <= 0x5a) return trail - 0x41
  if (trail >= 0x61 && trail <= 0x7a) return trail - 0x61 + 26
  return trail >= 0x81 && trail <= 0xfe ? trail - 0x81 + 52 : -1
}

function extendedIndex(lead: number, trail: number): number {
  const t = trailIndex(trail)
  if (t === -1) return -1
  if (lead >= 0x81 && lead <= 0xa0) return (lead - 0x81) * 178 + t
  // A1 부터는 뒤 A1~FE 가 KS X 1001 의 자리라 확장은 앞의 84자뿐
  if (lead >= 0xa1 && lead <= 0xc6 && t < 84 && (lead < 0xc6 || t < 18)) return 32 * 178 + (lead - 0xa1) * 84 + t
  return -1
}

export function decodeCp949(bytes: Uint8Array): string | null {
  const { standard, extended } = (tables ??= buildTables())
  const parts: string[] = []
  let ascii = 0
  const flush = (end: number) => {
    // 이어진 ASCII 는 한 번에 — 큰 파일에서 글자마다 조각을 만들지 않는다
    if (end > ascii) parts.push(Buffer.from(bytes.buffer, bytes.byteOffset + ascii, end - ascii).toString('latin1'))
  }
  for (let i = 0; i < bytes.length; i += 1) {
    const lead = bytes[i]!
    if (lead < 0x80) continue
    flush(i)
    const trail = bytes[i + 1]
    if (trail === undefined) return null
    const ch = lead >= 0xa1 && trail >= 0xa1 ? standard.get((lead << 8) | trail) : extended[extendedIndex(lead, trail)]
    if (ch === undefined) return null
    parts.push(ch)
    i += 1
    ascii = i + 1
  }
  flush(bytes.length)
  return parts.join('')
}
