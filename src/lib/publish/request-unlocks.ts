/**
 * 이 요청의 연 표시(UL-1) — **Next.js 런타임 전용**(`next/headers` · `session-cookie.ts` 와 같은 까닭으로 따로 둔다). 화면 · Route Handler 만
 * import 한다.
 */

import { cookies } from 'next/headers'

import type { Unlocks } from './public-unlock.ts'

export async function requestUnlocks(): Promise<Unlocks> {
  const jar = await cookies()
  return { get: (name) => jar.get(name)?.value }
}
