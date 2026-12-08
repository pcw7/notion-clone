/**
 * 익스포트의 속도 제한 — 내려받기 · 요약 (EX-1 · 정본 §3.10 근처 [보강 EX-1])
 *
 * 익스포트는 동기 스트리밍이라(잡 · 만료 링크 없음) 부를 때마다 스냅샷을 읽고 ZIP 을 서버가 만든다. 같은 사람이 반복해서 누르거나
 * 스크립트로 부르면 그만큼 DB 와 서버가 일한다. 그래서 무거운 일 **앞에서** 센다. 새 구현은 없다 — `rate-limit.ts` 의 `consume`(Valkey ·
 * 고정 윈도우 · 저장소 장애면 fail-open)을 그대로 쓴다.
 *
 * 규칙(10분 창):
 *   - 내려받기: 사용자 10번 · 워크스페이스 30번. 사람 한 명이 몰아 받는 것도, 여러 멤버가 함께 몰아 서버를 잡는 것도 막는다.
 *     페이지 여러 개를 하나씩 연달아 백업하는 사람(전체 e2e 의 소유자도 한 판에 8번 넘게 받는다)을 막지 않을 만큼은 둔다 —
 *     한 번이 블록 20만 · ZIP 4GiB 로 묶여 있으니 10번이면 스크립트로 서버를 잡는 길은 막힌다.
 *   - 요약: 사용자 30번. 화면이 단추를 열 때마다 · 행 범위를 바꿀 때마다 부르므로 내려받기보다 넉넉하다. 하지만 요약도 스냅샷을 읽는
 *     같은 준비(`prepareExport`)라 무한하지는 않다.
 *   - 뷰 CSV(`views/[viewId]/export`)는 세지 않는다 — 한 뷰의 행 읽기(행 상한 `MAX_VIEW_EXPORT_ROWS`)라 표 화면의 행 읽기와 무게가 같다.
 *
 * 세는 자리: 세션 · 권한(워크스페이스 전체는 소유자만 · 멤버 정책) **뒤**, 스냅샷 읽기 **앞**. 권한이 없는 요청은 세지 않는다 —
 * 남의 몫을 깎지 못하게(호출하는 쪽이 `permitted` 로 알린다). 사용자 열쇠를 먼저 세고, 거절되면 워크스페이스 열쇠는 세지 않는다.
 *
 * 요약은 자기 몫을 센 뒤 내려받기 몫을 **읽어**(`peek` · 깎지 않는다) 바닥이면 같은 429 를 준다 — 화면이 내려받기 단추 앞에서 이유를 보이게.
 *
 * 열쇠는 `consume` 이 `rl:` 를 붙인다: `rl:export:<종류>:user:<userId>` · `rl:export:download:workspace:<workspaceId>`.
 * 공개 API 의 개인 토큰으로 익스포트하는 길은 지금 없다(라우트가 세션만 받는다) — 생기면 같은 사용자 열쇠로 센다(`SessionContext`
 * 가 두 길에서 같은 `userId` 를 준다).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { retryAfterSeconds } from '../api/v1-protocol.ts'
import { consume, peek, type RateLimitResult, type RateLimitRule } from '../rate-limit.ts'

export const EXPORT_DOWNLOAD_USER_RATE: RateLimitRule = { limit: 10, windowSeconds: 600 }
export const EXPORT_DOWNLOAD_WORKSPACE_RATE: RateLimitRule = { limit: 30, windowSeconds: 600 }
export const EXPORT_SUMMARY_USER_RATE: RateLimitRule = { limit: 30, windowSeconds: 600 }

export type ExportRateKind = 'download' | 'summary'

type Counter = (namespace: string, identity: string, rule: RateLimitRule) => Promise<RateLimitResult>

export type ExportRateOptions = {
  /** 시험용 — 규칙 · 카운터를 바꿔 끼운다. 운영은 위 상수와 `consume`. */
  readonly counter?: Counter
  /** 시험용 — 요약이 내려받기 몫을 읽는 `peek` 자리. */
  readonly looker?: Counter
  readonly rules?: {
    readonly downloadUser: RateLimitRule
    readonly downloadWorkspace: RateLimitRule
    readonly summaryUser: RateLimitRule
  }
}

/**
 * 한도 안이면 `null`, 넘었으면 429 응답(`Retry-After` 초 · 본문 `{ error: 'rate_limited', retryAfterSeconds }`).
 * `permitted` 가 false 면 세지 않고 `null` — 권한 거부는 뒤의 `prepareExport` 가 제 코드로 한다.
 */
export async function exportRateGate(
  ctx: Pick<SessionContext, 'userId' | 'workspaceId'>,
  kind: ExportRateKind,
  permitted: boolean,
  options: ExportRateOptions = {},
): Promise<Response | null> {
  if (!permitted) return null
  const count = options.counter ?? consume
  const rules = options.rules ?? {
    downloadUser: EXPORT_DOWNLOAD_USER_RATE,
    downloadWorkspace: EXPORT_DOWNLOAD_WORKSPACE_RATE,
    summaryUser: EXPORT_SUMMARY_USER_RATE,
  }

  const checks: readonly (readonly [string, string, RateLimitRule])[] =
    kind === 'download'
      ? [
          ['export:download:user', ctx.userId, rules.downloadUser],
          ['export:download:workspace', ctx.workspaceId, rules.downloadWorkspace],
        ]
      : [['export:summary:user', ctx.userId, rules.summaryUser]]

  const limited = (result: RateLimitResult): Response => {
    const seconds = retryAfterSeconds(result.resetSeconds)
    return Response.json(
      { error: 'rate_limited', retryAfterSeconds: seconds },
      { status: 429, headers: { 'Retry-After': String(seconds), 'cache-control': 'no-store' } },
    )
  }

  for (const [namespace, identity, rule] of checks) {
    const result = await count(namespace, identity, rule)
    if (!result.allowed) return limited(result)
  }

  // 요약은 내려받기 **앞**에 불린다 — 내려받기 몫이 이미 바닥이면 단추를 보이기 전에 여기서 "몇 초 뒤"를 알린다. 내려받기는 평범한
  // 링크(`download`)라 그쪽의 429 는 브라우저 다운로드 목록에 "실패"로만 보이고 이유를 말할 자리가 없다. 읽기만 한다(몫을 깎지 않는다).
  if (kind === 'summary') {
    const look = options.looker ?? peek
    for (const [namespace, identity, rule] of [
      ['export:download:user', ctx.userId, rules.downloadUser],
      ['export:download:workspace', ctx.workspaceId, rules.downloadWorkspace],
    ] as const) {
      const result = await look(namespace, identity, rule)
      if (!result.allowed) return limited(result)
    }
  }
  return null
}
