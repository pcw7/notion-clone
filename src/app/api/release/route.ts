/**
 * GET /api/release — 지금 도는 배포의 표지 (플랫폼 잔여 10h-1 · F-12-17)
 *
 * 정본: 00-canonical-data-model.md §3.10 끝 [보강] 새 버전 알림 ②
 *
 *   200  `{ release: string | null }` — 세션 없이 · DB 없이. 모르면(개발) null
 *
 * 워크스페이스 화면의 감시자가 화면이 다시 보일 때 · 10분마다 묻는다(`release-watcher.tsx`).
 *
 * 헤더는 `no-cache` — 쓸 때마다 다시 묻게 해 낡은 표지를 받지 않는다. **`no-store` 는 쓰지 않는다**(FX-17): Chrome 은 JS 요청으로 `no-store`
 * 응답을 받은 문서를 뒤로 가기 캐시에 넣지 않는데, 감시자가 캐시에서 돌아온 순간 이것을 물어 그 뒤로 어느 화면도 다시 캐시에 들지
 * 못했다(정본 [보강 ST-2] ⑧ 끝).
 */

import { currentRelease } from '@/lib/platform/release-server'

export function GET(): Response {
  return Response.json({ release: currentRelease() }, { headers: { 'cache-control': 'no-cache' } })
}
