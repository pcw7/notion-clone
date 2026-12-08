/**
 * 협업 서버 — Hocuspocus 자체 호스팅 (F-05-02 · F-05-19 · F-05-01 · CRDT 5a조각 · 5c조각 · 5d조각)
 *
 * 정본: 판결 C-11(페이지 = 동기화 단위 = 권한 단위 = 채널 단위 = CRDT 문서 단위) · V-5(쓰기 경로 ① 은 `doc_update` 1행
 *       append) · §3.7 런타임 구독 레지스트리("구독 시점 권한검사 + 권한 회수 시 서버 강제 unsubscribe")
 *       마스터 문서 §6.2(Hocuspocus 를 별도 프로세스로 · API 3000 / 협업 3001)
 *
 * Hocuspocus 문서 하나 = 페이지 하나다. 문서 이름은 `{workspaceId}:{pageId}` — 세션을 워크스페이스로 해석해야 권한을 물을
 * 수 있다. 서버를 띄우는 것은 `scripts/collab-server.mjs`(`npm run collab`).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 쌓은 것만 퍼뜨린다
 * ──────────────────────────────────────────────────────────────────────
 *
 * Hocuspocus 는 받은 update 를 메모리 문서에 적용하는 순간 다른 연결에 퍼뜨린다. 그래서 update 는 적용되기 **전에** 쌓는다 —
 * `beforeSync` 훅은 적용 전에 불리고 Hocuspocus 가 끝나기를 기다린다(한 연결의 메시지는 차례로 처리된다 · 4.7.0 소스).
 * 쌓기가 거부되면 던진다 — 그 update 는 메모리 문서에 들어가지 않고 그 문서 연결이 닫힌다(진단으로 확인했다).
 *
 *   - 쌓기는 `appendDocUpdate`(`block/body-write.ts`) — 세션은 **update 마다 다시 해석한다**(F-05-19 "매 mutation 서버 재검사")
 *   - **행 투영은 미룬다**(5d). 하위 페이지 참조를 건드리지 않은 update 는 쌓기만 하고, 그 페이지의 투영을 창에 청한다
 *     (`projection-scheduler.ts` — 처음 청한 때부터 1s 뒤 한 번). 참조를 건드린 update 는 쌓는 트랜잭션에서 곧바로 투영한다 —
 *     휴지통 권한 거부처럼 받는 순간 정할 것이 있다. 퍼뜨리기는 투영과 무관하다(아래). 내릴 때 열린 창을 곧바로 돌린다
 *   - 참여자의 로컬 문서에는 거부된 update 가 이미 들어가 있다. provider 는 닫힌 문서에 다시 붙지 않고 `close` 의
 *     `reason` 만 받는다 — 로컬 문서를 버리고 다시 여는 것은 에디터 바인딩(6조각)의 일이다
 *
 * ──────────────────────────────────────────────────────────────────────
 * 퍼뜨리기는 커밋 신호를 따라 한 줄로 (5c)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 메모리 문서에 적용하는 곳은 **로그의 꼬리를 적용하는 곳 하나**이고, 그것을 커밋 신호(`change-feed.ts` — 쓰는 트랜잭션의 트리거가
 * 커밋될 때 보낸다, 마이그레이션 0016)가 부른다. 신호는 커밋 순서대로 온다.
 *
 *   - 꼬리에는 참여자가 보낸 변경 · 같은 seq 의 수선 · 다른 프로세스(서버 명령 경로 ②)가 쌓은 것이 함께 있다 — 명령이 쓴 것도
 *     누가 편집하기를 기다리지 않고 곧바로 간다. 수선을 따로 퍼뜨리는 길은 없다(`doc-store.ts` "구조 위반은 여기서 한 번 고친다")
 *   - **권한 신호를 받으면 그 범위의 연결을 다시 판정해 닫은 뒤에야 다음 꼬리를 적용한다.** 그리고 꼬리는 **신호가 알린 seq 까지만**
 *     읽는다 — 끝까지 읽으면 이미 커밋됐지만 신호가 아직 오지 않은 회수보다 앞지른다. 둘이 합쳐 "회수가 커밋된 뒤에 커밋된 본문은
 *     회수된 연결에 가지 않는다"가 된다
 *   - 참여자 update 는 쌓은 뒤 **그 seq 가 꼬리로 적용될 때까지 기다린다.** 그 뒤 Hocuspocus 가 다시 적용하는 것은 이미 가진 것이라
 *     이벤트가 없다(5a 진단). 쌓자마자 직접 적용하면 앞에 커밋된 회수의 신호보다 먼저 퍼진다
 *   - 신호를 듣는 연결이 끊기면 그 사이 신호는 사라진다. 다시 붙으면 **꼬리를 먼저 읽고 → 모든 연결을 다시 판정하고 → 먼저 읽은
 *     꼬리를 적용한다.** 먼저 읽은 꼬리는 판정 전에 커밋된 것이라, 그보다 앞선 회수는 판정이 보고 뒤의 회수는 그 꼬리보다 뒤다
 *   - 메모리 문서는 로그의 부분집합이다 — 받아들인 update 가 로그에 없는 것에 기댈 수 없다
 *
 * ──────────────────────────────────────────────────────────────────────
 * 연결을 받을 때
 * ──────────────────────────────────────────────────────────────────────
 *
 *   - 신원은 업그레이드 요청의 **세션 쿠키**다. 쿠키는 httpOnly 라 브라우저 코드가 읽어 토큰으로 보낼 수 없다 — provider
 *     의 토큰 자리는 쓰지 않는다
 *   - `Origin` 이 있으면 앱의 출처여야 한다 — 쿠키를 싣는 WebSocket 은 다른 사이트의 페이지도 열 수 있다(CSWSH).
 *     `Origin` 이 없으면 브라우저가 아니다 — 쿠키를 가진 쪽이 직접 붙은 것이라 막을 이유가 없다
 *   - 볼 수 없는 페이지 · 없는 페이지 · 멤버가 아닌 워크스페이스는 모두 `not_found` 다(F-05-19 "404와 403을 구분하면 페이지
 *     존재가 새어나간다" · `auth/route-session.ts` 와 같은 매핑)
 *   - 볼 수만 있으면 읽기 전용 연결이다 — Hocuspocus 가 그 연결의 update 를 적용하지 않는다
 *   - 코멘트만 있으면 **제안만 쓰는 연결**이다(SG-5b · 정본 [보강 SG-1] ⑨) — 읽기 전용이 아니고, 쓰기 경로 ①이 update 마다 제안인지
 *     본다(`suggest_only`). 고칠 수 있는 연결과 Hocuspocus 로는 같으므로 첫 동기화 때 모드를 stateless 로 알린다(`collab-protocol.ts`)
 *   - 권한 검사(`onAuthenticate`)와 연결 등록 사이에는 문서 불러오기가 끼어 있다. 그 사이에 커밋된 회수는 다시 판정할 연결이 아직
 *     없어 지나간다 — 그래서 **첫 동기화(SyncStep1)에 답하기 전에** 한 번 더 판정한다. 그보다 뒤에 커밋된 회수는 이미 등록된 연결을
 *     권한 신호가 잡는다
 *   - **첫 판정을 지나기 전의 연결에는 방송하지 않는다**(10n-55). Hocuspocus 는 문서가 준비되면 곧바로 연결을 문서에 등록하고
 *     (`addConnection`) 그 뒤에 쌓인 첫 메시지를 처리한다 — 첫 판정(DB 를 기다린다)이 끝나기 전에 문서의 갱신 방송(다른 참여자의 편집 ·
 *     꼬리 적용 · 불러오기 때 모아 둔 갱신의 `flush`)이 그 연결에도 간다. 회수된 연결이 판정에 닫히기 전에 본문을 받은 적이 있다(#437 의
 *     검사가 한 번 잡았다). 그래서 문서의 방송(`broadcast`)을 감싸 첫 판정을 지난 연결에만 보낸다. 지나면 SyncStep2 가 그때의 상태를
 *     통째로 주므로 건너뛴 방송을 잃지 않는다
 *   - **등록할 때 곧바로 보내는 awareness(다른 참여자의 이름 · 커서)도 첫 판정 뒤로 미룬다**(10n-56). Hocuspocus 는 연결의 생성자에서
 *     지금의 awareness 를 방송이 아니라 직접 보낸다(`sendCurrentAwareness`) — 위의 감싸기에 걸리지 않는다. 그 메서드를 감싸 판정 전에는
 *     보내지 않고, 판정을 지나는 순간 한 번 보낸다
 *
 * ──────────────────────────────────────────────────────────────────────
 * 받은 뒤에 권한이 바뀌면 (F-05-19 · 5c)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 권한 신호(워크스페이스 · 사용자 단위 — 0016 머리말)를 받으면 그 범위의 연결을 전부 **연결을 받을 때와 같은 판정**(세션 → 페이지
 * 권한)으로 다시 본다.
 *
 *   - 볼 수 없게 됐으면 `not_found`, 세션이 끊겼으면 세션 거부 이유로 닫는다
 *   - 고칠 수 있던 연결이 볼 수만 있게 됐으면 `forbidden` 으로 **닫는다** — 읽기 전용으로 바꾸지 않는다. Hocuspocus 의 읽기 전용
 *     연결은 보낸 update 를 닫지 않고 조용히 버리고(`MessageReceiver` — 4.7.0 소스), provider 는 자기가 읽기 전용이 된 것을 모른다.
 *     쓰기 거부(5a)와 같은 이유로 닫아야 참여자가 알고 읽기 전용으로 다시 연다(6조각)
 *   - 연결의 모드(`edit` · `suggest` · `view`)는 받을 때 정해 두고 지금 권한의 모드와 견준다(SG-5b) — 내려갔으면 `forbidden` ·
 *     올라갔으면 `upgraded`. 제안만 쓰던 연결이 볼 수만 있게 되거나, 고칠 수 있던 연결이 제안만 쓰게 돼도 `forbidden` 이다
 *   - 볼 수만 있던 연결이 고칠 수 있게 됐으면 `upgraded` 로 닫는다(10n-67 · HANDOFF §3.2-300) — 읽기 전용 플래그를 그 자리에서 풀지
 *     않는다(읽기 전용 동안 서버가 버린 update 에 기대는 다음 update 가 `missing_dependencies` 로 닫힌다). 참여자는 문서를 버리지 않고
 *     곧바로 다시 붙어 고칠 수 있는 연결로 받는다(`collab-connection.ts` — 읽기 전용이라 버릴 편집이 없다)
 *   - 판정하지 못하면(DB 오류) `unavailable` 로 닫는다 — 회수를 모른 채 두지 않는다. `beforeRecheckVerdict` 가 판정 중 오류를 끼운다(CR-1 ④)
 *   - **세션이 시간이 지나 만료되는 것**은 DB 신호가 없다(0016 은 쓰기만 본다). 그래서 연결마다 만료 타이머 하나를 둔다(CR-1) — 첫 판정을
 *     지날 때 건다 · 해석이 준 `expiresAt` + 1초에 그 사람의 연결을 다시 판정한다(`user:` 줄) · 해석이 `expired` 로 거부하면 `unauthenticated`
 *     로 닫힌다. 그대로 두는 연결은 새 만료 시각으로 다시 건다(연장) · DB 시계가 아직 만료 전이면 최소 1초 뒤 다시 본다 · 24.8일을 넘는
 *     만료는 상한에서 다시 건다 · 연결이 닫히거나 서버가 내려가면 걷는다. 협업 연결은 로그인 세션 쿠키만 받는다(개인 토큰은 오지 않는다)
 *
 * 거부 이유(`CollabRejection`)가 provider 와의 계약이다: 연결을 받을 때는 `authenticationFailed` 로, 받은 뒤에는 `close` 로 간다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 편집 확인 요청에 답한다 (6c)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 브라우저 연결(`collab-connection.ts`)은 서버가 확인한 편집만 보존본에서 지운다. 확인은 stateless 요청에 대한 답이다
 * (`collab-protocol.ts`) — 서버가 그 요청을 처리할 때에는 같은 연결에서 앞서 받은 update 가 전부 쌓여 있다(위 "쌓은 것만
 * 퍼뜨린다"). 읽기 전용 연결에는 확인하지 않는다고 답한다.
 */

import * as Y from 'yjs'
import { Connection, Server, type Document, type LocalTransactionOrigin } from '@hocuspocus/server'

import { SESSION_COOKIE } from '../auth/constants.ts'
import { resolveSessionContext, type SessionContext, type SessionDenialReason } from '../auth/session-context.ts'
import { appendDocUpdate, projectPendingBody, type AppendFailure } from '../block/body-write.ts'
import { asWorkspaceId, isUuid, type WorkspaceId } from '../ids.ts'
import { openChangeFeed, type ChangeFeed, type ChangeFeedHandlers, type CollabSignal } from './change-feed.ts'
import { collabDocumentName, confirmationReply, modeNotice, parseConfirmationRequest } from './collab-protocol.ts'
import { loadDocState, pageAccess, readDocUpdatesAfter, type PageAccess } from './doc-store.ts'
import { createProjectionScheduler, type ProjectionScheduler } from './projection-scheduler.ts'
import { sanitizePresence } from './presence.ts'
import { viewersOf, type PresenceStore } from './presence-registry.ts'
import { withReadTransaction } from '../db/tx.ts'

/** y-protocols/sync 의 메시지 종류. SyncStep1(0)은 state vector 뿐이고 답으로 본문이 간다. 둘 · 셋이 update 를 싣는다. */
const SYNC_STEP_1 = 0
const SYNC_STEP_2 = 1
const SYNC_UPDATE = 2

/** 로그 꼬리를 메모리 문서에 적용하는 Y 트랜잭션의 origin — Hocuspocus 의 저장 훅을 건너뛴다(쓸 것은 이미 로그에 있다). */
const LOG_ORIGIN: LocalTransactionOrigin = { source: 'local', skipStoreHooks: true }

/** 서버가 문서 연결을 닫을 때의 코드. provider 는 코드를 1000 으로 바꾸고 이유만 받는다(5a 진단) — 계약은 이유다. */
const CLOSE_CODE = 4403

/** 만료 시각 직후(DB 시계 오차를 감안)에 다시 판정한다(CR-1). */
const EXPIRY_SKEW_MS = 1000
/** 판정이 통과했는데 만료 시각이 이미 지났을 때(DB 시계가 느리다) 다시 보기까지의 최소 간격 — 빠른 반복을 막는다. */
const EXPIRY_MIN_RETRY_MS = 1000
/** `setTimeout` 의 상한(2^31-1ms ≈ 24.8일) — 넘는 만료는 상한에서 다시 건다. */
const MAX_TIMER_MS = 2 ** 31 - 1

export type CollabServerOptions = {
  /** 0 이면 OS 가 고른다(검사). */
  readonly port: number
  /** 받을 `Origin` — 앱의 출처(`http://localhost:3000` 같은). */
  readonly allowedOrigins: readonly string[]
  readonly quiet?: boolean
  /** SIGINT · SIGTERM 에 스스로 내려간다. 검사는 끈다. */
  readonly stopOnSignals?: boolean
  /** 커밋 신호를 여는 함수. 없으면 Postgres LISTEN(`openChangeFeed`). 검사가 신호를 붙잡아 두거나 다시 붙는 간격을 줄 때 바꾼다. */
  readonly openFeed?: (handlers: ChangeFeedHandlers) => Promise<ChangeFeed>
  /** 밀린 투영의 창. 없으면 `projectPendingBody` 를 기본 창(`PROJECTION_DELAY_MS`)으로. 검사가 창을 길게 두고 `flush` 로 돌린다. */
  readonly projector?: ProjectionScheduler
  /**
   * 지금 그 페이지를 보는 사람을 적는 곳(AW-2 · `presence-registry.ts`) — 알림 배달의 ③ 이 읽는다. 없으면 적지 않는다(검사).
   * `npm run collab`(`scripts/collab-server.mjs`)은 Valkey 에 적는다.
   */
  readonly presenceStore?: PresenceStore
  /** 첫 동기화의 판정 직전에 기다린다 — 검사가 "등록됐지만 아직 판정 전" 인 창을 붙잡아 둔다(10n-55). 없으면 기다리지 않는다. */
  readonly beforeFirstSyncVerdict?: (context: CollabContext) => Promise<void>
  /**
   * 받은 뒤의 다시 판정(`recheck`)이 연결 하나를 판정하기 직전에 부른다 — 검사가 던져 "판정 중 DB 오류" 를 만든다(CR-1 ④ — 그러면 연결은
   * `unavailable` 로 닫힌다). 없으면 아무것도 하지 않는다. 제품 경로는 쓰지 않는다.
   */
  readonly beforeRecheckVerdict?: (context: CollabContext) => Promise<void>
  /** 만료 타이머를 건 연결의 수가 바뀔 때마다 부른다 — 검사가 "끊은 연결의 타이머가 남지 않는다" 를 본다(CR-1 ③). 제품 경로는 쓰지 않는다. */
  readonly onExpiryTimers?: (count: number) => void
}

export type CollabContext = {
  readonly token: string
  readonly workspaceId: WorkspaceId
  readonly pageId: string
  /** 연결을 받을 때 해석한 세션 — 문서를 불러오고 다시 판정할 범위를 고르는 데만 쓴다. 판정은 매번 다시 해석한다. */
  readonly session: SessionContext
  /** 그 사람의 이름 — 접속자 표시(AW-1)의 awareness `user` 를 서버가 채울 때 쓴다(클라이언트가 보낸 이름은 버린다). */
  readonly userName: string
  /** 그 사람의 프로필 사진 경로(AC-5) — 이름과 같이 awareness `user` 에 싣는다 · 없으면 null. */
  readonly userAvatarUrl: string | null
  /** 받을 때의 연결 모드(SG-5b) — 다시 판정할 때 지금 권한의 모드와 견준다. `view` 면 읽기 전용 연결이다. */
  readonly mode: Exclude<PageAccess, 'none'>
  /**
   * 동기화 블록 사본의 연결(SB-2 · SB-3 · 정본 [보강 SB-0] ⑧ [SB-3 고침] · SY7)이다 — 주소의 `embed=1`. 모드는 `edit`(A 를 고칠 수 있고
   * 잠기지 않았다) · `view`(그 밖 — 제안만인 사람도. 중첩 편집기에는 제안 모드가 없다) 둘뿐이다(`embedMode`).
   */
  readonly embed: boolean
}

/** 사본의 연결을 가르는 주소 매개변수(`collab-connection.ts` 의 embed 갈래가 붙인다). */
export const EMBED_PARAMETER = 'embed'

/** provider 가 받는 거부 이유 — 머리말. 쓰기 거부는 `appendDocUpdate` 의 이유 그대로다. */
export type CollabRejection =
  | 'unauthenticated'
  | 'not_found'
  | 'sso_required'
  | 'forbidden_origin'
  /** 권한 신호를 받고 다시 판정하지 못했다 — 닫는 쪽으로 기운다. */
  | 'unavailable'
  /** 볼 수만 있던 연결이 고칠 수 있게 됐다(10n-67) — 거부가 아니라 다시 붙으라는 뜻이다. 다시 붙으면 고칠 수 있는 연결로 받는다. */
  | 'upgraded'
  | AppendFailure

export { collabDocumentName }

export function parseCollabDocumentName(name: string): { readonly workspaceId: WorkspaceId; readonly pageId: string } | null {
  const parts = name.split(':')
  if (parts.length !== 2 || !isUuid(parts[0]) || !isUuid(parts[1])) return null
  return { workspaceId: asWorkspaceId(parts[0]), pageId: parts[1] }
}

type LogRow = { readonly seq: string; readonly payload: Uint8Array }
type Waiter = { readonly seq: bigint; resolve(): void; reject(error: Error): void }

export function createCollabServer(options: CollabServerOptions): Server<CollabContext> {
  /** 불러온 메모리 문서 — 페이지 id 로. 신호가 가리키는 문서와 다시 판정할 연결을 여기서 찾는다. */
  const loaded = new Map<string, Document>()
  /** 메모리 문서마다 적용한 마지막 seq. 문서를 내렸다 다시 올리면 새 인스턴스라 불러온 seq 부터 다시 센다. */
  const appliedSeq = new WeakMap<Document, bigint>()
  /**
   * 메모리 문서마다 꼬리 적용을 한 줄로 세운다. 없어도 수렴은 한다 — 이미 가진 update 는 다시 적용해도 아무 일이 없다. 줄을 세우는
   * 것은 알던 seq 가 뒤로 가 같은 로그를 다시 읽지 않게 하려는 것이다.
   */
  const catchingUp = new WeakMap<Document, Promise<void>>()
  /** 쌓은 참여자 update 가 꼬리로 적용되기를 기다리는 쪽(머리말). */
  const waiters = new WeakMap<Document, Waiter[]>()
  gateInitialAwareness()
  /** 다시 판정할 범위 — `ws:{id}` · `user:{id}` — 와 다시 붙은 뒤의 전부 다시 맞추기. */
  let pending = { scopes: new Set<string>(), resync: false }
  /** 지금 도는 다시 판정. 꼬리 적용은 이것이 끝난 뒤에 한다(머리말). */
  let rechecking: Promise<void> | null = null
  let feed: ChangeFeed | null = null
  const projector = options.projector ?? createProjectionScheduler({ project: (pageId, ctx) => projectPendingBody(ctx, pageId) })

  const settleWaiters = (document: Document, outcome: bigint | Error): void => {
    const list = waiters.get(document)
    if (list === undefined) return
    waiters.set(
      document,
      list.filter((waiter) => {
        if (outcome instanceof Error) waiter.reject(outcome)
        else if (waiter.seq <= outcome) waiter.resolve()
        else return true
        return false
      }),
    )
  }

  /** 읽어 둔 로그를 적용한다. 그 사이 다른 적용이 앞서 갔으면 그 seq 까지는 건너뛴다. */
  const applyRows = (document: Document, rows: readonly LogRow[]): void => {
    let known = appliedSeq.get(document)
    if (known === undefined || document.isDestroyed) return
    for (const row of rows) {
      const seq = BigInt(row.seq)
      if (seq <= known) continue
      Y.applyUpdate(document, row.payload, LOG_ORIGIN)
      known = seq
    }
    appliedSeq.set(document, known)
    settleWaiters(document, known)
  }

  const applyLogTail = async (document: Document, pageId: string, through: bigint | undefined): Promise<void> => {
    const known = appliedSeq.get(document)
    if (known === undefined || document.isDestroyed) return
    if (through !== undefined && known >= through) return
    applyRows(document, await readDocUpdatesAfter(pageId, String(known), through === undefined ? undefined : String(through)))
  }

  /**
   * 꼬리를 `through` 까지(없으면 끝까지) 적용한다 — 그 문서의 앞선 적용과 **지금 도는 다시 판정이 끝난 뒤에**(머리말).
   *
   * 끝까지 읽는 것은 문서를 막 불러왔을 때뿐이다 — 그때는 아직 붙은 연결이 없고, 첫 연결은 첫 동기화 전에 다시 판정한다.
   */
  const catchUp = (document: Document, pageId: string, through?: bigint): Promise<void> => {
    const run = Promise.all([catchingUp.get(document), rechecking]).then(() => applyLogTail(document, pageId, through))
    catchingUp.set(
      document,
      run.catch((error: unknown) => {
        console.error('[collab] 로그 꼬리를 적용하지 못했다:', pageId, error)
        settleWaiters(document, error instanceof Error ? error : new Error(String(error)))
      }),
    )
    return run
  }

  const appliedThrough = (document: Document, seq: bigint): Promise<void> => {
    const known = appliedSeq.get(document)
    if (known !== undefined && known >= seq) return Promise.resolve()
    return new Promise((resolve, reject) => {
      waiters.set(document, [...(waiters.get(document) ?? []), { seq, resolve, reject }])
    })
  }

  /** 범위 안의 연결을 다시 판정해 닫는다(머리말 "받은 뒤에 권한이 바뀌면"). */
  const recheck = async (inScope: (context: CollabContext) => boolean): Promise<void> => {
    const targets: Connection[] = []
    for (const document of loaded.values()) {
      for (const connection of document.getConnections()) {
        if (inScope(connection.context as CollabContext)) targets.push(connection)
      }
    }
    await Promise.all(
      targets.map(async (connection) => {
        let verdict: CollabRejection | null
        let expiresAt: Date | undefined
        try {
          const context = connection.context as CollabContext
          await options.beforeRecheckVerdict?.(context)
          ;({ reason: verdict, expiresAt } = await connectionVerdict(context))
        } catch (error) {
          console.error('[collab] 연결의 권한을 다시 판정하지 못했다 — 닫는다:', error)
          verdict = 'unavailable'
        }
        if (verdict !== null) connection.close({ code: CLOSE_CODE, reason: verdict })
        // 그대로 두는 연결은 새 만료 시각으로 타이머를 다시 건다(세션이 연장됐을 수 있다 · DB 시계가 아직 만료 전이면 곧 다시 본다)
        else if (expiryTimers.has(connection)) armExpiry(connection, expiresAt)
      }),
    )
  }

  /**
   * 연결마다 만료 타이머 하나(CR-1) — 세션이 쓰기 없이 `expires_at` 을 지나가는 것은 DB 신호가 없다. 그 시각(+`EXPIRY_SKEW_MS`)에 그 사람의
   * 연결을 다시 판정한다(`requestRecheck` 의 줄 — 해석이 `expired` 로 거부하면 `unauthenticated` 로 닫힌다). 연결이 닫히면 걷는다.
   */
  const expiryTimers = new Map<Connection, ReturnType<typeof setTimeout>>()

  const disarmExpiry = (connection: Connection): void => {
    const timer = expiryTimers.get(connection)
    if (timer === undefined) return
    clearTimeout(timer)
    expiryTimers.delete(connection)
    options.onExpiryTimers?.(expiryTimers.size)
  }

  const isOpen = (connection: Connection): boolean => {
    for (const document of loaded.values()) {
      for (const open of document.getConnections()) if (open === connection) return true
    }
    return false
  }

  const armExpiry = (connection: Connection, expiresAt: Date | undefined): void => {
    const known = expiryTimers.has(connection)
    const old = expiryTimers.get(connection)
    if (old !== undefined) clearTimeout(old)
    if (expiresAt === undefined) {
      if (known) disarmExpiry(connection)
      return
    }
    // 이미 지난 시각이면(DB 시계가 아직 만료 전이라 판정이 통과했다) 최소 간격으로 — 빠른 반복이 아니다
    const wait = Math.max(expiresAt.getTime() + EXPIRY_SKEW_MS - Date.now(), EXPIRY_MIN_RETRY_MS)
    const timer = setTimeout(() => {
      if (!isOpen(connection)) return disarmExpiry(connection) // 닫힌 연결의 타이머가 남지 않게
      if (wait > MAX_TIMER_MS) return armExpiry(connection, expiresAt) // 상한에서 다시 건다
      requestRecheck(`user:${(connection.context as CollabContext).session.userId}`)
    }, Math.min(wait, MAX_TIMER_MS))
    timer.unref()
    expiryTimers.set(connection, timer)
    if (!known) {
      connection.onClose(() => disarmExpiry(connection))
      options.onExpiryTimers?.(expiryTimers.size)
    }
  }

  /** 끊긴 사이의 신호를 잃었다 — 꼬리를 먼저 읽고, 모든 연결을 다시 판정하고, 먼저 읽은 꼬리를 적용한다(머리말). */
  const resyncAll = async (): Promise<void> => {
    const tails = await Promise.all(
      [...loaded].map(async ([pageId, document]) => {
        const known = appliedSeq.get(document)
        const rows = known === undefined ? [] : await readDocUpdatesAfter(pageId, String(known))
        return { document, rows }
      }),
    )
    await recheck(() => true)
    for (const { document, rows } of tails) applyRows(document, rows)
  }

  const drainRechecks = async (): Promise<void> => {
    await Promise.resolve() // `rechecking` 에 이 약속이 들어간 뒤에 돈다
    while (pending.resync || pending.scopes.size > 0) {
      const job = pending
      pending = { scopes: new Set(), resync: false }
      if (job.resync) await resyncAll()
      else await recheck((context) => job.scopes.has(`ws:${context.workspaceId}`) || job.scopes.has(`user:${context.session.userId}`))
    }
    rechecking = null
  }

  const requestRecheck = (scope: string | 'resync'): void => {
    if (scope === 'resync') pending.resync = true
    else pending.scopes.add(scope)
    rechecking ??= drainRechecks()
  }

  const handlers: ChangeFeedHandlers = {
    onSignal(signal: CollabSignal) {
      if (signal.kind === 'access') {
        requestRecheck(`ws:${signal.workspaceId}`)
      } else if (signal.kind === 'session') {
        requestRecheck(`user:${signal.userId}`)
      } else if (signal.kind === 'doc') {
        const document = loaded.get(signal.pageId)
        const seq = BigInt(signal.seq)
        const known = document === undefined ? undefined : appliedSeq.get(document)
        if (document !== undefined && (known === undefined || known < seq)) {
          catchUp(document, signal.pageId, seq).catch(() => undefined) // 기록은 catchUp 이 한다
        }
      }
    },
    onResync() {
      requestRecheck('resync')
    },
  }

  return new Server<CollabContext>({
    port: options.port,
    quiet: options.quiet ?? false,
    stopOnSignals: options.stopOnSignals ?? true,

    async onListen() {
      feed = await (options.openFeed ?? openChangeFeed)(handlers)
    },

    async onDestroy() {
      for (const connection of [...expiryTimers.keys()]) disarmExpiry(connection)
      await projector.flush()
      await feed?.close()
      feed = null
    },

    async onAuthenticate({ documentName, requestHeaders, requestParameters, connectionConfig }) {
      const origin = requestHeaders.get('origin')
      if (origin !== null && !options.allowedOrigins.includes(origin)) throw rejection('forbidden_origin')

      const address = parseCollabDocumentName(documentName)
      if (address === null) throw rejection('not_found')
      const token = sessionTokenOf(requestHeaders)
      if (token === null) throw rejection('unauthenticated')
      const resolved = await resolveSessionContext(token, address.workspaceId)
      if (!resolved.ok) throw rejection(sessionRejection(resolved.reason))

      const access = await pageAccess(resolved.context, address.pageId)
      if (access === 'none') throw rejection('not_found')
      // 사본의 연결(SB-3)은 A 를 고칠 수 있고 잠기지 않았을 때만 쓴다 — 클라이언트가 보내지 않는 것에 기대지 않는다(SY7 · 서버가 문이다)
      const embed = requestParameters.get(EMBED_PARAMETER) === '1'
      const mode = embed ? embedMode(access) : access
      connectionConfig.readOnly = mode === 'view'

      // 접속자 표시(AW-1) — awareness 의 이름은 서버가 채운다. 연결을 받을 때 한 번 읽는다(이름을 바꾸면 다시 붙을 때 바뀐다).
      // 사진(AC-5)도 같이 — 사진을 바꾸면 다시 붙을 때 바뀐다(이름과 같다)
      const named = await withReadTransaction((tx) =>
        tx.queryMaybe<{ name: string; avatar_url: string | null }>(`SELECT name, avatar_url FROM "user" WHERE id = $1`, [resolved.context.userId]),
      )
      const context: CollabContext = {
        token,
        ...address,
        session: resolved.context,
        userName: named?.name ?? '',
        userAvatarUrl: named?.avatar_url ?? null,
        mode,
        embed,
      }
      return context
    },

    /**
     * 접속자 표시(AW-1 · 정본 §3.7 presence [보강 AW-1] ①) — 받은 awareness 를 퍼뜨리기 전에 다듬는다: 정해진 칸만 남기고 `user` 는
     * **이 연결의 사람**으로 덮어쓴다. 클라이언트가 보낸 이름 · id 를 믿으면 남의 이름으로 자리를 띄울 수 있다. 서버 안에서 쓴
     * awareness(연결이 없다)는 그대로다.
     */
    async beforeHandleAwareness({ states, context }) {
      if (context === undefined) return
      const user = { user_id: context.session.userId, name: context.userName, avatar_url: context.userAvatarUrl }
      // `states` 는 받은 update 를 푼 임시 상태다 — 이것을 고쳐야 다시 싸서 퍼뜨린다(`awareness` 는 문서의 살아 있는 상태라 고치지 않는다)
      for (const [clientId, state] of [...states]) states.set(clientId, sanitizePresence(state, user))
    },

    /**
     * 지금 보는 사람(AW-2 · 정본 §3.7 presence [보강 AW-2]) — awareness 가 바뀌거나 갱신될 때마다(provider 는 15초마다) 그 페이지의
     * 접속자를 통째로 다시 적는다. 연결이 나가 상태가 지워질 때도 온다(마지막 사람이 나가면 지운다). 다듬은 뒤의 상태다(`user` 는 서버가 채웠다).
     */
    async onAwarenessUpdate({ documentName, awareness }) {
      if (options.presenceStore === undefined) return
      const address = parseCollabDocumentName(documentName)
      if (address !== null) options.presenceStore.record(address.pageId, viewersOf(awareness.getStates()))
    },

    async onLoadDocument({ context, document }) {
      const loadedState = await loadDocState(context.session, context.pageId)
      if (!loadedState.ok) throw rejection('not_found')
      appliedSeq.set(document, BigInt(loadedState.value.seq))
      gateBroadcasts(document, (connection) => passedFirstSync.has(connection))
      return loadedState.value.ydoc
    },

    async afterLoadDocument({ context, document }) {
      // 등록한 **뒤에** 꼬리를 읽는다 — 불러온 뒤 등록 전에 커밋된 것은 이 읽기가, 등록 뒤에 커밋된 것은 신호가 가져온다.
      // ⚠ 검사로 강제하지 못한 방어다 — 불러오기와 등록 사이에 커밋을 끼우는 장면을 만들지 못했고, 이 읽기를 빼는 반사실에서
      // 검사가 전부 통과했다.
      loaded.set(context.pageId, document)
      try {
        await catchUp(document, context.pageId)
      } catch (error) {
        loaded.delete(context.pageId)
        throw error
      }
    },

    async afterUnloadDocument({ documentName }) {
      const address = parseCollabDocumentName(documentName)
      const document = address === null ? undefined : loaded.get(address.pageId)
      if (address === null || document === undefined || !document.isDestroyed) return
      loaded.delete(address.pageId)
      settleWaiters(document, new Error(`문서를 내렸다: ${documentName}`))
    },

    async onStateless({ connection, payload }) {
      // 편집 확인 요청(`collab-protocol.ts`) — 한 연결의 메시지는 차례로 처리되므로 지금 그 연결에서 앞서 받은 update 는 전부
      // 쌓였다. 답은 지금 보낸다.
      const token = parseConfirmationRequest(payload)
      if (token !== null) connection.sendStateless(confirmationReply(token, connection.readOnly))
    },

    async beforeSync({ type, payload, connection, context, document }) {
      if (type === SYNC_STEP_1) {
        // 첫 동기화에 본문을 답하기 전에 다시 판정한다(머리말 "연결을 받을 때"). 지나야 방송도 받는다 — 곧이은 SyncStep2 가 그때의 상태를 준다.
        await options.beforeFirstSyncVerdict?.(context)
        const { reason, expiresAt } = await connectionVerdict(context)
        if (reason !== null) throw rejection(reason)
        passedFirstSync.add(connection)
        armExpiry(connection, expiresAt)
        // 연결 모드를 알린다(SG-5b) — 곧이은 SyncStep2 보다 먼저 간다. 읽기 전용 연결은 Hocuspocus 의 scope 로 이미 안다
        if (context.mode !== 'view') connection.sendStateless(modeNotice(context.mode))
        // 등록할 때 미뤄 둔 지금의 awareness 를 이제 보낸다(머리말 · 10n-56)
        ;(Connection.prototype as unknown as InitialAwareness).sendCurrentAwareness.call(connection)
        return
      }
      if (type !== SYNC_STEP_2 && type !== SYNC_UPDATE) return
      if (connection.readOnly) return // Hocuspocus 가 적용하지 않는다

      const resolved = await resolveSessionContext(context.token, context.workspaceId)
      if (!resolved.ok) throw rejection(sessionRejection(resolved.reason))
      const appended = await appendDocUpdate(resolved.context, context.pageId, payload, { origin: 'editor', projection: 'deferred' })
      if (!appended.ok) throw rejection(appended.reason)
      if (!appended.appended) return
      // 곧바로 투영했으면(참조를 건드린 update) 창에서 잠그기 전에 따라잡은 것을 보고 끝난다.
      projector.request(context.pageId, resolved.context)
      await appliedThrough(document, BigInt(appended.seq))
    },
  })
}

/**
 * 첫 동기화의 판정을 지난 연결 — 문서의 방송과 처음의 awareness 는 이들에게만 간다(머리말 "연결을 받을 때" · 10n-55 · 10n-56). 모듈에
 * 하나다 — `Connection` 의 프로토타입을 감싼 함수가 이것을 본다(연결은 객체마다 하나라 서버가 여럿이어도 섞이지 않는다).
 */
const passedFirstSync = new WeakSet<Connection>()

/** Hocuspocus `Connection` 의 처음 awareness 보내기 — 타입은 private 이라 이 모양으로만 만진다. */
type InitialAwareness = { sendCurrentAwareness(this: Connection): void }

let initialAwarenessGated = false

/**
 * 연결이 등록될 때 곧바로 보내는 지금의 awareness 를 첫 판정 뒤로 미룬다(10n-56). Hocuspocus 는 연결의 생성자에서 그것을 방송이 아니라
 * 직접 보내므로 방송의 감싸기(`gateBroadcasts`)에 걸리지 않는다. 판정을 지나는 순간에는 `beforeSync` 가 한 번 부른다. 프로토타입을 한 번만
 * 감싼다 · 없으면 던진다(Hocuspocus 를 올리면 `collab-server.db.test` ⑮ 가 본다).
 */
function gateInitialAwareness(): void {
  if (initialAwarenessGated) return
  const proto = Connection.prototype as unknown as InitialAwareness
  const original = proto.sendCurrentAwareness
  if (typeof original !== 'function') throw new Error('Hocuspocus Connection.sendCurrentAwareness 가 없다 — 첫 판정 전 awareness 를 막을 수 없다')
  proto.sendCurrentAwareness = function (this: Connection) {
    if (passedFirstSync.has(this)) original.call(this)
  }
  initialAwarenessGated = true
}

/** Hocuspocus `Document` 의 방송 — 갱신 · awareness · stateless 가 모두 이것을 지난다(타입은 private 이라 이 모양으로만 만진다). */
type Broadcaster = { broadcast(encode: (address: string) => Uint8Array, filter?: (connection: Connection) => boolean): void }

/**
 * 문서의 방송을 감싼다 — `allowed` 를 지난 연결에만 보낸다(머리말 "연결을 받을 때" · 10n-55). Hocuspocus 는 연결을 등록한 뒤에 첫 메시지를
 * 처리하므로 첫 판정 전의 연결이 그사이 방송을 받는다. 판정을 지나면 SyncStep2 가 상태를 통째로 주므로 건너뛴 방송을 잃지 않는다.
 * ⚠ private 메서드를 감싼다 — Hocuspocus 를 올리면 `collab-server.db.test` ⑭ 가 이 감쌈이 듣는지 본다.
 */
function gateBroadcasts(document: Document, allowed: (connection: Connection) => boolean): void {
  const target = document as unknown as Broadcaster
  if (typeof target.broadcast !== 'function') throw new Error('Hocuspocus Document.broadcast 가 없다 — 첫 판정 전 연결을 막을 수 없다')
  const broadcast = target.broadcast.bind(document)
  target.broadcast = (encode, filter) => broadcast(encode, (connection) => allowed(connection) && (filter === undefined || filter(connection)))
}

/** 연결 모드의 차례(SG-5b) — 견주기에만 쓴다(권한 판정은 `pageAccess` 가 했다). */
const MODE_RANK: Readonly<Record<CollabContext['mode'], number>> = { view: 0, suggest: 1, edit: 2 }

/**
 * 사본의 연결의 모드(SB-3 · SY7) — `pageAccess` 의 `edit`(`edit_content` · 잠기지 않음)만 쓴다. 제안만인 사람은 읽기 전용이다(중첩
 * 편집기에는 제안 모드가 없다 · 정본 ㉑). 레벨을 견주지 않는다 — `pageAccess` 가 능력 비트로 정한 답을 옮길 뿐이다.
 */
const embedMode = (access: Exclude<PageAccess, 'none'>): 'edit' | 'view' => (access === 'edit' ? 'edit' : 'view')

/** 이 연결이 지금 권한으로도 그대로 있어도 되는가 — 아니면 닫을 이유. 연결을 받을 때와 같은 판정이다. */
async function connectionVerdict(context: CollabContext): Promise<{ readonly reason: CollabRejection | null; readonly expiresAt?: Date }> {
  const resolved = await resolveSessionContext(context.token, context.workspaceId)
  if (!resolved.ok) return { reason: sessionRejection(resolved.reason) }
  const access = await pageAccess(resolved.context, context.pageId)
  // "볼 수 없음" 이 먼저다 — 사본의 연결도 권한을 잃으면 닫는다(SB-2 §3.3-749 ③)
  if (access === 'none') return { reason: 'not_found' }
  // 사본의 연결(SB-3)은 모드 둘(`edit` · `view`)로 견준다 — 제안만으로 내려가면 읽기 전용으로 다시 연다
  const now = context.embed ? embedMode(access) : access
  if (MODE_RANK[now] < MODE_RANK[context.mode]) return { reason: 'forbidden' }
  // 올라갔다(10n-67 · SG-5b) — 연결의 모드를 그 자리에서 바꾸지 않고 닫는다(머리말). 받을 때는 지금 권한으로 정하므로 첫 동기화에서는 드물다
  if (MODE_RANK[now] > MODE_RANK[context.mode]) return { reason: 'upgraded' }
  // 그대로 둔다 — 이 세션의 만료 시각을 함께 준다(CR-1 · 만료 타이머가 쓴다)
  return { reason: null, expiresAt: resolved.context.expiresAt }
}

/** Hocuspocus 는 던진 값의 `reason` 을 provider 에 보낸다 — 연결을 받을 때는 permission denied 로, 받은 뒤에는 닫기로. */
function rejection(reason: CollabRejection): Error & { readonly reason: CollabRejection } {
  return Object.assign(new Error(reason), { reason })
}

function sessionRejection(reason: SessionDenialReason): CollabRejection {
  if (reason === 'not_a_member' || reason === 'member_inactive' || reason === 'workspace_deleted') return 'not_found'
  if (reason === 'sso_required') return 'sso_required'
  return 'unauthenticated'
}

function sessionTokenOf(headers: Headers): string | null {
  const cookie = headers.get('cookie')
  if (cookie === null) return null
  for (const part of cookie.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === SESSION_COOKIE) return part.slice(eq + 1).trim() || null
  }
  return null
}
