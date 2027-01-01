/**
 * 본문 편집 로그 저장소 — `doc_update` · `doc_snapshot` (F-05-01 · F-05-02 · CRDT 2조각 · 4a조각)
 *
 * 정본: 00-canonical-data-model.md §3.7 — 불변식 S1(로그에 삭제 op 가 없다) · S2(seq 는 재동기 축)
 *       판결 C-11 · C-12 · V-5(쓰기 경로 ① 은 `doc_update` 1행 append, ② 는 서버가 로드해 update 1개)
 *       마이그레이션 0007_doc_sync.sql
 *
 * ──────────────────────────────────────────────────────────────────────
 * 로그가 정본, 스냅샷은 캐시
 * ──────────────────────────────────────────────────────────────────────
 *
 * 페이지 본문 = seq 1 부터의 update 를 차례로 적용한 결과. `doc_snapshot` 은 `merged_seq` 까지를 합쳐 둔
 * 것이라 읽기는 스냅샷 + 그 뒤 update 로 끝난다. 압축은 **스냅샷만** 새로 쓰고 로그를 지우지 않는다(S1 —
 * 로그의 물리 삭제는 purge 뿐이다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * seq 는 페이지 안에서 빈틈 없이 1씩
 * ──────────────────────────────────────────────────────────────────────
 *
 * 쓰기는 그 페이지의 스냅샷 행을 `FOR UPDATE` 로 잡고 마지막 seq + 1 을 쓴다. 한 페이지의 쓰기가 한 줄로
 * 서므로 PK 충돌 재시도가 없고 seq 에 빈틈이 없다 — 빈틈이 없어야 "합치지 않은 update 수 = 최신 seq −
 * merged_seq" 가 성립하고, 재동기(S2)에서 빈틈은 곧 유실이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 쓰기는 모두 본문 세션을 거친다 — `openBodyDoc`
 * ──────────────────────────────────────────────────────────────────────
 *
 * 세션은 **호출자의 트랜잭션 안에서** 스냅샷을 잠그고(처음이면 행에서 옮긴 뒤) 본문을 불러와, 변경을 모아
 * 한 seq 로 쌓는다. 쓰기 경로 둘이 같은 세션을 쓰고, 둘 다 `block/body-write.ts` 의 한 단위(페이지 행 잠금 → 세션 →
 * 투영 → 쌓기)를 거친다 — 본문 행은 Y.Doc 의 투영이라(4b) 투영 없이 쌓는 길을 두지 않는다.
 *
 *   ① 참여자가 보낸 update — `appendDocUpdate`(권한 검사 → 세션 → `applyUpdate` → 투영 → `commit`). 협업 서버가
 *     update 마다 부른다(5a조각이 투영과 함께 `body-write.ts` 로 옮겼다)
 *   ② 서버 명령 — 명령이 자기 권한을 검사하고 세션을 열어 ProseMirror 변경(`change`)을 쓴다. 하위 페이지를
 *     만드는 사람은 부모 본문의 `edit_content` 가 아니라 `create_child` 로 부모 문서에 참조를 넣으므로, 세션은
 *     권한을 보지 않는다
 *
 * ⚠ **처음 여는 세션은 그 순간의 행으로 옮긴다.** 하위 페이지 행을 먼저 넣고 부모 본문을 처음 열면 옮기기가 그
 *   참조를 이미 담는다(`doc-store.db.test.ts` ⑦ 이 고정한다). 명령은 세션을 먼저 열고 행을 쓴다 — 어겨도 참조가 둘이
 *   되지는 않는다(넣기가 멱등이다, `block/page-refs.ts` · `block/body-write.ts` 머리말).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 쌓기 전에 적용해 본다
 * ──────────────────────────────────────────────────────────────────────
 *
 *   - 깨진 바이트는 거부한다. 앞선 update 가 없는 update(적용하면 Yjs 가 pending 으로 들고 있는다)도
 *     거부한다 — 쌓으면 빠진 조각이 오기 전까지 본문에 보이지 않는 내용이 로그에 산다
 *   - 아무것도 바꾸지 않는 변경(이미 받은 것의 재전송)은 쌓지 않는다
 *   - ⚠ "바뀌었는가"를 **state vector 로 판정하지 않는다.** 지우기만 하는 update 는 state vector 를 바꾸지
 *     않는다(Yjs 는 삭제에 새 clock 을 쓰지 않는다). 그렇게 판정하면 삭제가 조용히 사라진다. Y.Doc 의
 *     `update` 이벤트는 삭제만 있어도 나오므로 그것으로 본다
 *   - 쌓는 것은 받은 바이트가 아니라 **적용해서 실제로 바뀐 부분**(그 이벤트가 준 update)이다
 *
 * ──────────────────────────────────────────────────────────────────────
 * 구조 위반은 여기서 한 번 고친다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 적용한 본문이 스키마를 어기면(동시 편집이 합쳐져서) 수선(`repair.ts`)까지 **같은 seq** 에 쌓는다. 수선을 쓰는
 * 곳이 이 줄 선 세션 하나라서 수선끼리 겹쳐 블록이 복제되지 않는다 — 참여자마다 고치면 복제된다.
 *
 *   - 수선은 보낸 쪽이 갖지 않은 변경이므로 돌려준다(`repair`). 협업 서버는 수선이 든 로그 꼬리를 메모리 문서에 적용해
 *     모든 연결에 퍼뜨린다(`collab-server.ts`)
 *   - 따로 seq 를 주지 않았다 — 수선은 이 변경을 지금 본문에 적용한 결과의 일부이고, 정본 origin 6값에
 *     "시스템 수선"이 없다. 그래서 수선의 actor · origin 은 그 변경을 쌓는 쪽의 것이다
 *   - 바뀐 것이 없는 쓰기(재전송)는 고치지 않는다 — 고칠 것은 바뀐 쓰기가 이미 고쳤다
 *
 * ──────────────────────────────────────────────────────────────────────
 * 투영이 어디까지 따라왔는가 — `projected_seq` (CRDT 5d)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 행 투영이 반영한 마지막 seq 를 스냅샷 행에 적는다(`markProjected` — 정본 §3.7 · X-1). 투영하는 단위가 스냅샷을 잠근 채 적으므로
 * 쌓기와 한 줄로 선다. 로그의 마지막 seq 보다 작으면 행이 낡았다 — 참여자 경로가 투영을 미룬 동안이다(`block/body-write.ts`).
 *
 *   - 처음 옮긴 페이지는 1 이다 — 행에서 만든 본문이라 행과 같다
 *   - 참여자 update 가 하위 페이지 참조를 넣거나 지웠는지 세션이 기록한다(`touchedPageRefs`). 그런 update 는 미루지 않는다 —
 *     휴지통 권한 · 올리기 · 빼기가 그 순간의 행으로 정해야 하는 판단이다
 *
 * ──────────────────────────────────────────────────────────────────────
 * Phase 0 페이지는 처음 읽을 때 한 번 옮긴다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 로그가 없는 페이지는 `block` 행에서 문서를 읽어 Y.Doc 을 만들고 seq 1 로 남긴다. `origin` 은 `'import'`
 * — 정본 CHECK 의 6값 중 "다른 형식에서 Y.Doc 을 처음 만든다"에 가장 가깝다. actor 는 없다(시스템).
 *
 *   - 행은 **같은 트랜잭션**에서 읽는다 — 따로 읽으면 그 사이의 저장이 Y.Doc 에서 빠진다
 *   - 옮긴 seq 1 은 이미 투영된 것이다(`projected_seq` = 1)
 *   - 둘이 동시에 처음 읽으면 스냅샷 행의 PK 가 한 명만 통과시키고(`ON CONFLICT DO NOTHING`) 진 쪽은 이긴
 *     쪽이 쓴 것을 읽는다. 각자 만든 Y.Doc 은 client id 가 달라 내용이 같아도 **다른 CRDT 이력**이고,
 *     둘이 섞이면 본문이 두 번 들어간다
 *   - 볼 수만 있는 사람이 처음 읽어도 옮긴다 — 내용은 그대로이고 형식만 바뀐다
 */

import * as Y from 'yjs'

import type { SessionContext } from '../auth/session-context.ts'
import { readLiveBody } from '../block/save-page-body.ts'
import { query } from '../db/pool.ts'
import { withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { isLocked } from '../permissions/lock.ts'
import { can } from '../permissions/levels.ts'
import { DATABASE_REF_NODE, MENTION_NODE, PAGE_REF_NODE } from '../editor/schema.ts'
import { recordVersionIfDue, type VersionIntent } from '../history/record.ts'
import { writeEditorChange, type EditorChange } from './body-edit.ts'
import { repairBodyYDoc } from './repair.ts'
import { createBodyYDoc, readBodyYDoc, type BodyRead, type BodyReadOptions } from './ydoc.ts'
import { emitBodyChangedIn } from '../api/webhook-emit.ts'
import { collectChangedBlocks } from './changed-blocks.ts'

/** 정본 `doc_update.origin` 의 CHECK 값 — `ai` 는 AI 가 서버에서 쓴 본문(AI-4 번역본 · 0147). */
export const DOC_ORIGINS = ['editor', 'api', 'automation', 'restore', 'import', 'external_sync', 'ai'] as const
export type DocOrigin = (typeof DOC_ORIGINS)[number]

/**
 * update 한 개의 상한 — F-12-16 의 본문 한도가 이제 여기 하나다(CRDT 6e).
 *
 * 본문을 통째로 받던 저장(PUT)이 사라지면서 "한 번에 받는 것"은 참여자가 보내는 update 하나가 됐다. 넘으면 **적용하기 전에**
 * 거부하고(`too_large`) 그 문서 연결을 닫는다 — 브라우저는 그 편집을 버리고 다시 열며 버린 내용을 보여 준다(6c · 6d).
 */
export const MAX_DOC_UPDATE_BYTES = 1024 * 1024

/**
 * 문서 한 개의 인코딩된 상태(`Y.encodeStateAsUpdate` 길이) 상한 — F-12-16 의 본문 한도 가운데 "쌓인 본문" 몫이다(DS-1 · 정본 [보강 DS-1]).
 * update 한 개의 상한(위)은 쌓이는 크기를 막지 못한다.
 *
 * 16 MiB — LP-1 의 측정(블록 1만 · 헤딩 1천 = 2.2MB)의 7배다. 1만 블록 페이지가 여유 있게 들어가고, 협업 서버가 문서를 통째로 들고(힙은 이것의
 * 십수 배) 첫 동기가 이 크기를 한 번에 보내는 비용이 감당되는 위쪽이다. **쓰기에만 건다** — 이미 넘은 문서는 열고 읽는다.
 */
export const MAX_DOC_BYTES = 16 * 1024 * 1024

let docBytesLimit = MAX_DOC_BYTES

/**
 * 시험용 — 지금 적용되는 상한. 시험이 작게 바꾼다(`overrideMaxDocBytes`) — 실제로 16 MiB 를 만들지 않으려고 모듈 값 하나를 바꾸는 쪽을 골랐다: 상한을
 * 보는 곳이 공개 API · 자동화 · AI · 복원 · 가져오기까지 열 곳이 넘어 옵션으로 흘리면 곳곳이 새고, 시험 파일마다 프로세스가 따로라 섞이지 않는다.
 */
export function currentMaxDocBytes(): number {
  return docBytesLimit
}

/** 시험용 — 상한을 바꾸고 되돌리는 함수를 돌려준다. 앱 코드는 부르지 않는다. */
export function overrideMaxDocBytes(limit: number): () => void {
  const previous = docBytesLimit
  docBytesLimit = limit
  return () => {
    docBytesLimit = previous
  }
}

/**
 * update 한 바이트가 합쳐 인코딩할 때 키울 수 있는 크기의 위쪽 배수(어림 `estimateDocBytes` 의 꼬리 몫).
 *
 * 조각을 그냥 더하면 **작게 어린다**: 앞선 구조체의 한가운데에 끼우거나 지우면 Yjs 가 그 구조체를 둘로 가르고, 갈라진 오른쪽 조각에 머리가 새로 붙는다
 * (info 1 + origin 10 + rightOrigin 10 + 길이 5 = 최대 26바이트 — 클라이언트 id · clock 이 varint 최대 5바이트일 때). update 한 구조체(≥ 5바이트) ·
 * 지움 범위(≥ 2바이트)는 앞선 구조체를 많아야 둘 가른다 → 최대 52 / 2 = 26 배. 실제 편집은 한두 배도 안 되지만 **상한을 지나치지 않게** 위쪽으로 잡는다.
 * 스냅샷은 쓸 때 그 시점의 전체 인코딩이라 이 배수가 필요 없다 — 꼬리(스냅샷 뒤 update ≤ `COMPACT_EVERY` 개)만 곱하므로 어림은 여전히 싸고, 상한에서
 * 멀리 떨어진 문서는 정확히 재지 않는다(`judgeDocSize`).
 */
export const UPDATE_GROWTH_FACTOR = 32

/**
 * 문서의 인코딩 크기를 싸게 어림한다 — 스냅샷 바이트 + (그 뒤 update · 이 세션의 변경 바이트) × `UPDATE_GROWTH_FACTOR`. 인코딩하지 않고 이미 아는 값으로
 * 센다. **실제 크기 이상이어야 한다**(작게 어리면 상한을 지나친다 — `doc-size-cap.db.test.ts` 가 쌓아 가며 고정한다).
 *
 * @param snapshot 스냅샷 바이트(문서를 만든 첫 조각 · 그 시점의 전체 인코딩)
 * @param tail 그 뒤의 update · 이 세션의 변경
 */
export function estimateDocBytes(snapshot: { readonly byteLength: number }, tail: readonly { readonly byteLength: number }[]): number {
  let tailBytes = 0
  for (const part of tail) tailBytes += part.byteLength
  return snapshot.byteLength + tailBytes * UPDATE_GROWTH_FACTOR
}

export type DocSizeVerdict = { readonly ok: true } | { readonly ok: false; readonly limit: number; readonly bytes: number }

/** 쓰기가 문서를 상한 너머로 키웠다 — `commit` 이 던진다(호출자의 트랜잭션이 되돌아간다). 호출자는 먼저 `checkDocSize` 로 거른다. */
export class DocTooLargeError extends Error {
  readonly limit: number
  readonly bytes: number
  constructor(limit: number, bytes: number) {
    super(`문서가 상한(${limit}바이트)을 넘는다: ${bytes}바이트`)
    this.name = 'DocTooLargeError'
    this.limit = limit
    this.bytes = bytes
  }
}

/** 지우기만 한 쓰기가 문서를 키워도 되는 천장 — 상한의 이 배수까지(아래 ③). */
export const DELETE_CEILING_FACTOR = 2

/**
 * 세션이 쓴 뒤 문서가 상한 안인가(DS-1). 받는 쓰기는 셋 가운데 하나다.
 *
 *   ① 어림(`estimateDocBytes` — 스냅샷 + 꼬리 × 배수 · 실제 이상)이 상한 안이다 — 인코딩하지 않는다(보통의 편집은 여기서 끝난다)
 *   ② 어림은 넘었지만 정확히 재니 상한 안이다(합쳐 인코딩하면 어림보다 작다)
 *   ③ **키우지 않는 쓰기** — 이미 상한을 넘은 문서에서도 줄이는 길은 열어 둔다:
 *      · 적용 뒤 크기 ≤ 적용 전 크기(정확히 잰다)
 *      · **지우기만 한 쓰기**(state vector 가 그대로 — 새 구조체가 없다)는 **상한의 두 배(`DELETE_CEILING_FACTOR`)까지** 받는다. 지우면 가운데가
 *        갈라져 머리가 늘고 무덤이 생겨 인코딩이 몇 바이트 **커질 수** 있다 — 이 줄이 없으면 상한 근처의 문서에서 글자 하나를 못 지운다.
 *        **천장을 두는 까닭**: 지우기를 통째로 풀어 주면 긴 글을 한 글자씩 건너뛰며 지워 남은 글자를 낱낱의 구조체로 가를 수 있다 — 남은 글자마다
 *        머리가 붙어 문서가 몇 배로 커진다(지울 글이 있는 만큼). 보통의 쓰기는 상한을 못 넘으니 천장 위의 문서는 상한 전부터 컸던 것뿐이고,
 *        거기서는 줄이는 지우기(위 줄)만 받는다(오케스트레이터 검토에서 고침 — 외주는 크기를 보지 않고 받았다)
 *
 * 쓰지 않은 세션(읽기 · 재전송)은 늘 받는다. 수선(`repairBodyYDoc`)이 쌓기 직전에 덧붙이는 몇 바이트는 이 판정 밖이다.
 */
export function judgeDocSize(input: {
  readonly ydoc: Y.Doc
  readonly changed: boolean
  readonly estimate: number
  readonly openedVector: Uint8Array
  readonly baseParts: readonly Uint8Array[]
}): DocSizeVerdict {
  const limit = docBytesLimit
  if (!input.changed || input.estimate <= limit) return { ok: true }
  const after = Y.encodeStateAsUpdate(input.ydoc).byteLength
  if (after <= limit) return { ok: true }
  const vector = Y.encodeStateVector(input.ydoc)
  const deleteOnly = vector.byteLength === input.openedVector.byteLength && vector.every((byte, i) => byte === input.openedVector[i])
  if (deleteOnly && after <= limit * DELETE_CEILING_FACTOR) return { ok: true }
  const base = new Y.Doc()
  for (const part of input.baseParts) Y.applyUpdate(base, part)
  const before = Y.encodeStateAsUpdate(base).byteLength
  base.destroy()
  return after <= before ? { ok: true } : { ok: false, limit, bytes: after }
}

/** 합치지 않은 update 가 이만큼 쌓이면 쓰기가 스냅샷을 새로 쓴다. */
export const COMPACT_EVERY = 100

/** 서버 명령이 세션에서 쓰는 변경의 Y 트랜잭션 origin. 참여자의 UndoManager 가 추적하지 않는다. */
export const SERVER_COMMAND_ORIGIN = 'server-command'

export type DocState = {
  readonly ydoc: Y.Doc
  /** 이 상태에 반영된 마지막 seq. 옮긴 페이지는 로그가 비어 있을 수 없으므로 `'1'` 이상이다. */
  readonly seq: string
}

export type LoadDocResult =
  | { readonly ok: true; readonly value: DocState }
  /** 없거나 볼 수 없거나 휴지통에 있는 페이지 — 구분하지 않는다(HANDOFF §3.3-31). */
  | { readonly ok: false; readonly reason: 'not_found' }

/**
 * 살아 있는 페이지에 대한 이 세션의 권한. 볼 수 없으면 없는 것과 같다(`none`). **잠긴 페이지는 `view`** 다(7f-1) — 고칠 수 있는
 * 사람도 잠금을 풀기 전에는 본문을 고치지 못한다. 잠금은 capability 가 아니라 이 판정의 뒤에 붙는 게이트다(`permissions/lock.ts`).
 */
/** `suggest` — 코멘트는 있고 고칠 수는 없다: 제안만 쓰는 연결이다(SG-5b · 정본 [보강 SG-1] ⑨ · 잠기면 `view`). */
export type PageAccess = 'none' | 'view' | 'suggest' | 'edit'

export type CommitOptions = BodyReadOptions & {
  /** 쌓는 사람. 시스템이면 null. */
  readonly actorId: string | null
  readonly origin: DocOrigin
  /** 압축 기준. 없으면 `COMPACT_EVERY`. */
  readonly compactEvery?: number
  /**
   * 이 세션의 변경이 없어도 수선을 본다. 밀린 투영만 하는 단위(`block/body-write.ts` `projectPendingBody`)는 받은 변경이 없는데,
   * 그 사이 행이 바뀌어 참조를 올리거나 빼야 할 수 있다 — 투영은 고친 문서를 읽었으므로 Y.Doc 에도 써야 한다.
   */
  readonly repairWithoutChanges?: boolean
}

export type BodyCommit =
  | { readonly appended: false; readonly seq: string }
  | { readonly appended: true; readonly seq: string; readonly repair: Uint8Array | null }

/** 호출자의 트랜잭션 안에서 잠근 한 페이지의 본문. 한 번 쌓으면 끝난다. */
export type BodyDocSession = {
  readonly pageId: string
  /** 잠근 뒤 읽은 본문 + 이 세션의 변경. */
  readonly ydoc: Y.Doc
  /** 잠근 뒤 읽은 본문의 마지막 seq. */
  readonly seq: string
  /** 잠근 스냅샷의 `projected_seq` — 행 투영이 반영한 마지막 seq(머리말). */
  readonly projectedSeq: string
  /** 이 세션이 본문을 바꿨는가 — 받은 update 가 이미 가진 것뿐이면 false 다. */
  readonly changed: boolean
  /**
   * 적용한 참여자 update 가 하위 페이지 참조 요소를 넣거나 지웠는가. 참조를 담은 블록을 지우거나 옮겨도(y-prosemirror 는 옮기기를
   * 지우고 새로 넣기로 쓴다) 안의 참조 요소가 함께 지워지고 들어간다(진단). 글자만 바꾼 update 는 아니다.
   */
  readonly touchedPageRefs: boolean
  /** 적용한 참여자 update 가 멘션 요소를 넣거나 지웠는가 — 그 update 는 미루지 않는다(멘션 알림의 행위자가 그 참여자다). */
  readonly touchedMentions: boolean
  /** 지금 본문을 정규화해 읽는다(`readBodyYDoc`). 투영이 이것으로 읽었으면 쌓을 때 같은 것을 넘긴다(`CommitOptions`). */
  read(options?: BodyReadOptions): BodyRead
  /** 지금 문서의 인코딩 크기를 싸게 어림한다(스냅샷 + 꼬리 × 배수 · 실제 이상) — `estimateDocBytes`. */
  docSizeEstimate(): number
  /**
   * 문서 크기 상한(`MAX_DOC_BYTES`)을 넘겼는가 — 적용한 뒤 · 쌓기 전에 본다(DS-1). 넘겼으면 이 세션은 쌓을 수 없다(`commit` 이 던진다).
   * 이 세션이 본문을 바꾸지 않았으면 늘 통과한다(이미 상한을 넘은 문서도 읽고 · 지우고 · 서식을 바꾼다 — `judgeDocSize`).
   */
  checkDocSize(): DocSizeVerdict
  /** ProseMirror 변경을 쓴다 — 서버 명령 경로 ②(`body-edit.ts`). */
  change(change: EditorChange): void
  /** 참여자가 보낸 update 를 적용한다 — 경로 ①. 실패를 돌려준 세션은 쌓을 수 없다. */
  applyUpdate(update: Uint8Array): 'applied' | 'invalid_update' | 'missing_dependencies'
  /** 이 세션의 변경을 한 seq 로 쌓는다(구조 위반의 수선까지 — 읽을 때 넘긴 것과 같은 것으로 고친다). */
  commit(options: CommitOptions): Promise<BodyCommit>
}

// ── 읽기 ──────────────────────────────────────────────────────────────

export async function loadDocState(ctx: SessionContext, pageId: string): Promise<LoadDocResult> {
  return withTransaction(async (tx) => {
    if ((await accessOf(tx, ctx, pageId)) === 'none') return { ok: false, reason: 'not_found' } as const
    const state = (await readState(tx, pageId)) ?? (await bootstrapThenRead(tx, ctx, pageId))
    return { ok: true, value: state } as const
  })
}

/** 이 세션이 이 페이지를 볼 수 있는가 · 제안할 수 있는가 · 고칠 수 있는가 — 협업 서버가 연결을 받을 때 묻는다. */
export async function pageAccess(ctx: SessionContext, pageId: string): Promise<PageAccess> {
  return withReadTransaction((tx) => accessOf(tx, ctx, pageId))
}

/**
 * `afterSeq` 뒤에 쌓인 update 를 seq 순서로 — 권한을 보지 않는다.
 *
 * 협업 서버가 메모리 문서를 로그에 맞출 때 읽는다. 그 문서의 연결은 이미 권한 검사를 거쳤다.
 *
 * @param throughSeq 여기까지만 읽는다. 커밋 신호가 알린 seq 를 넘겨 읽으면 아직 도착하지 않은 권한 신호를 앞지른다
 *   (`collab-server.ts` 머리말).
 */
export async function readDocUpdatesAfter(
  pageId: string,
  afterSeq: string,
  throughSeq?: string,
): Promise<readonly { readonly seq: string; readonly payload: Uint8Array }[]> {
  return throughSeq === undefined
    ? query<{ seq: string; payload: Buffer }>(
        `SELECT seq, payload FROM doc_update WHERE page_id = $1 AND seq > $2 ORDER BY seq`,
        [pageId, afterSeq],
      )
    : query<{ seq: string; payload: Buffer }>(
        `SELECT seq, payload FROM doc_update WHERE page_id = $1 AND seq > $2 AND seq <= $3 ORDER BY seq`,
        [pageId, afterSeq, throughSeq],
      )
}

// ── 쓰기 ──────────────────────────────────────────────────────────────

/**
 * 한 페이지의 본문을 잠그고 연다. **권한을 보지 않는다** — 호출자가 이미 검사했다(머리말).
 *
 * 이 페이지의 쓰기 · 압축이 여기서 한 줄로 선다. 잠근 뒤에 읽으므로 잠그기 전에 커밋된 쓰기까지 전부 보인다.
 */
export async function openBodyDoc(
  tx: Tx,
  ctx: SessionContext,
  pageId: string,
  options: { readonly versionIntent?: VersionIntent } = {},
): Promise<BodyDocSession> {
  let locked = await lockSnapshot(tx, pageId)
  if (locked === null) {
    await bootstrap(tx, ctx, pageId)
    locked = await lockSnapshot(tx, pageId)
  }
  if (locked === null) throw new Error(`옮긴 직후의 스냅샷이 없다: ${pageId}`)

  const read = await readStateParts(tx, pageId)
  if (read === null) throw new Error(`잠근 스냅샷을 읽지 못했다: ${pageId}`)
  const { state, parts: baseParts } = read
  // 버전 기록(8d-1) — 이번 변경을 적용하기 **전에**, 아직 버전이 담지 않은 편집이 있고 남길 때가 되었으면 지금 상태를 남긴다. 판정이
  // 이 잠금 안이라 쓰기가 몇 프로세스에서 오든 버전이 둘 생기지 않는다(`history/record.ts` 머리말).
  await recordVersionIfDue(tx, { workspaceId: ctx.workspaceId, pageId, ydoc: state.ydoc, seq: state.seq, intent: options.versionIntent ?? 'write' })
  return sessionOf(tx, ctx, pageId, { state, baseParts, mergedSeq: locked.merged_seq, projectedSeq: locked.projected_seq, first: null })
}

/**
 * **이 트랜잭션이 방금 만들었고 본문을 아직 열지 않은** 페이지의 본문을 연다 — 여러 페이지를 한 번에 쓰는 길(PS-5 · `block/fresh-pages.ts`).
 *
 * `openBodyDoc` 이 이런 페이지에서 하는 일의 답을 이미 안다: 스냅샷 행이 없으니 잠글 것이 없고(커밋 전이라 남은 이 페이지를 볼 수 없다),
 * 옮길 본문은 비었고, 버전은 남지 않는다(빈 옮기기는 버전이 아니다 — `history/record.ts`). 그래서 **질의 없이** 연다. 남는 것은 같다 — 옮기기
 * (seq 1 · `import` · 빈 본문)와 이 세션의 변경(seq 2)이 저마다 한 줄이고, 쌓을 때 스냅샷과 함께 한 문장으로 넣는다. 이미 연 페이지면 스냅샷의
 * PK 가 막아 던진다.
 *
 * 쌓기는 투영한 뒤에만 부른다 — `projected_seq` 를 그 seq 로 넣는다(`markProjected` 를 따로 부르지 않는다).
 *
 * @param children 이 페이지 밑에 만든 하위 페이지 — 만들 때마다 참조가 섰으므로 "바뀐 블록"의 앞에 선다(웹훅 `updated_blocks`)
 */
export function openFreshBodyDoc(tx: Tx, ctx: SessionContext, pageId: string, children: readonly string[]): BodyDocSession {
  const initial = createBodyYDoc({ blocks: [] })
  const first = { state: Y.encodeStateAsUpdate(initial), vector: Y.encodeStateVector(initial), children }
  initial.destroy()
  const ydoc = new Y.Doc()
  Y.applyUpdate(ydoc, first.state)
  return sessionOf(tx, ctx, pageId, { state: { ydoc, seq: '1' }, baseParts: [first.state], mergedSeq: '1', projectedSeq: '1', first })
}

/** 아직 저장하지 않은 옮기기(seq 1) — 방금 만든 페이지만(`openFreshBodyDoc`). */
type FirstBody = { readonly state: Uint8Array; readonly vector: Uint8Array; readonly children: readonly string[] }

type OpenedBody = {
  readonly state: DocState
  /** 문서를 만든 바이트 — 스냅샷 · 그 뒤의 update. */
  readonly baseParts: readonly Uint8Array[]
  readonly mergedSeq: string
  readonly projectedSeq: string
  readonly first: FirstBody | null
}

function sessionOf(tx: Tx, ctx: SessionContext, pageId: string, opened: OpenedBody): BodyDocSession {
  const { state, baseParts, first } = opened
  const { ydoc } = state
  // 크기 상한(DS-1) — 연 순간의 state vector 로 "새 구조체를 넣었는가"를 가른다(지우기만 했으면 같다)
  const openedVector = Y.encodeStateVector(ydoc)
  const changes: Uint8Array[] = []
  const collect = (change: Uint8Array): void => void changes.push(change)
  ydoc.on('update', collect)
  // 웹훅(API-9) — 이 세션이 바꾼 블록. 쌓으면 `page.content_updated` 로 낸다(모든 출처가 여기를 지난다 · 구독이 없으면 조회 하나).
  const touchedBlocks = new Set<string>(first?.children)
  const trackBlocks = (transaction: Y.Transaction): void => collectChangedBlocks(transaction, touchedBlocks)
  ydoc.on('afterTransaction', trackBlocks)
  let status: 'open' | 'broken' | 'committed' = 'open'
  let touchedPageRefs = false
  let touchedMentions = false
  const assertOpen = (): void => {
    if (status === 'committed') throw new Error(`이미 쌓은 본문 세션이다: ${pageId}`)
  }
  let sizeVerdict: { readonly changes: number; readonly verdict: DocSizeVerdict } | null = null
  const estimate = (): number => estimateDocBytes(baseParts[0], [...baseParts.slice(1), ...changes])
  const checkDocSize = (): DocSizeVerdict => {
    if (sizeVerdict?.changes === changes.length) return sizeVerdict.verdict
    const verdict = judgeDocSize({ ydoc, changed: changes.length > 0, estimate: estimate(), openedVector, baseParts })
    sizeVerdict = { changes: changes.length, verdict }
    return verdict
  }

  return {
    pageId,
    ydoc,
    seq: state.seq,
    projectedSeq: opened.projectedSeq,
    get changed() {
      return changes.length > 0
    },
    get touchedPageRefs() {
      return touchedPageRefs
    },
    get touchedMentions() {
      return touchedMentions
    },
    read: (options) => readBodyYDoc(ydoc, pageId, options),
    docSizeEstimate: estimate,
    checkDocSize,
    change(change) {
      assertOpen()
      writeEditorChange(ydoc, change, SERVER_COMMAND_ORIGIN)
    },
    applyUpdate(update) {
      assertOpen()
      const watch = (transaction: Y.Transaction): void => {
        // 인라인 데이터베이스 참조(I-1)도 같다 — 지움이 미뤄지면 거부할 수 없다
        if (touchesElement(ydoc, transaction, PAGE_REF_NODE) || touchesElement(ydoc, transaction, DATABASE_REF_NODE)) touchedPageRefs = true
        // 멘션 요소를 넣거나 지웠거나 **그 attr 을 바꿨다** — 칩의 리마인더(RM-2)를 걸고 · 바꾸고 · 푸는 것은 y-prosemirror 가 요소를
        // 지우고 다시 넣지 않고 제자리에서 `setAttribute` 한다. 받는 사람은 그 update 를 쓴 사람이라 미뤄 다른 사람의 세션으로 가면 안 된다.
        if (touchesElement(ydoc, transaction, MENTION_NODE) || changesElementAttrs(transaction, MENTION_NODE)) touchedMentions = true
      }
      ydoc.on('afterTransaction', watch)
      try {
        Y.applyUpdate(ydoc, update)
      } catch {
        status = 'broken'
        return 'invalid_update'
      } finally {
        ydoc.off('afterTransaction', watch)
      }
      if (ydoc.store.pendingStructs !== null || ydoc.store.pendingDs !== null) {
        status = 'broken'
        return 'missing_dependencies'
      }
      return 'applied'
    },
    async commit(options) {
      assertOpen()
      if (status === 'broken') throw new Error(`적용하지 못한 update 가 있는 세션은 쌓을 수 없다: ${pageId}`)
      // 크기 상한(DS-1) — 모든 쓰기가 지나는 문. 호출자가 먼저 `checkDocSize` 로 거르지만(투영 전에) 거르지 않은 길도 여기서 막힌다.
      // 던지면 호출자의 트랜잭션이 통째로 되돌아가고 이 세션의 Y.Doc 은 버려진다(세션은 트랜잭션마다 새로 읽는다).
      const size = checkDocSize()
      if (!size.ok) throw new DocTooLargeError(size.limit, size.bytes)
      status = 'committed'
      ydoc.off('update', collect)
      const unchanged = async () => {
        if (first !== null) await insertFirstBody(tx, pageId, first, null)
        return { appended: false, seq: state.seq } as const
      }
      if (changes.length === 0 && options.repairWithoutChanges !== true) return unchanged()

      // 합친 결과가 구조를 어기면 같은 줄 안에서 고친다 — 수선을 쓰는 곳은 여기 하나다(머리말 · `repair.ts`).
      const repaired = repairBodyYDoc(ydoc, pageId, { pageRefDepth: options.pageRefDepth, pageRefs: options.pageRefs, takenIds: options.takenIds })
      // 올리거나 뺀 참조를 쓰지 못하면 행(투영은 고친 문서를 읽었다)과 Y.Doc 이 다르다. 호출자가 먼저 거른다
      // (`block/body-write.ts` — 모르는 노드가 있으면 거부) — 여기 닿으면 그 거르기가 빠진 것이다. 검사로 강제하지 못한
      // 방어다: 앞의 거르기가 있는 한 닿는 입력이 없어, 이 줄을 빼는 반사실(올리기 #82 · 빼기 #83)에서 검사가 전부 통과했다
      // (HANDOFF §3.3-110 · §3.3-113).
      if (repaired.kind === 'skipped' && repaired.fixes.some((fix) => fix === 'page_ref_lifted' || fix === 'page_ref_dropped')) {
        throw new Error(`고친 하위 페이지 참조를 Y.Doc 에 쓰지 못했다(${repaired.reason}): ${pageId}`)
      }
      const repair = repaired.kind === 'repaired' ? repaired.update : null
      ydoc.off('afterTransaction', trackBlocks)
      if (repair !== null) changes.push(repair)
      if (changes.length === 0) return unchanged()

      const seq = String(BigInt(state.seq) + BigInt(1))
      const update = { seq, payload: Buffer.from(changes.length === 1 ? changes[0] : Y.mergeUpdates(changes)), actorId: options.actorId, origin: options.origin }
      if (first !== null) {
        await insertFirstBody(tx, pageId, first, update)
      } else {
        await tx.query(
          `INSERT INTO doc_update (page_id, seq, payload, actor_id, origin, created_at)
           VALUES ($1, $2, $3, $4, $5, now())`,
          [pageId, update.seq, update.payload, update.actorId, update.origin],
        )
      }
      // 웹훅 — 본문이 바뀌었다(API-9 · 정본 ⑬). 행위자는 쌓은 사람(자동화의 위임이면 만든 사람)
      await emitBodyChangedIn(tx, { workspaceId: ctx.workspaceId, userId: options.actorId }, pageId, touchedBlocks)

      const compactEvery = options.compactEvery ?? COMPACT_EVERY
      if (BigInt(seq) - BigInt(opened.mergedSeq) >= BigInt(compactEvery)) {
        // 지금 들고 있는 Y.Doc 이 곧 seq 까지의 상태다 — 다시 읽을 필요가 없다.
        await writeSnapshot(tx, pageId, ydoc, seq)
      }
      return { appended: true, seq, repair }
    },
  }
}

/**
 * 행 투영이 `seq` 까지 반영했다고 적는다(머리말 "투영이 어디까지 따라왔는가"). 호출자가 이 페이지의 스냅샷을 잠갔다. 뒤로 가지 않는다.
 */
export async function markProjected(tx: Tx, pageId: string, seq: string): Promise<void> {
  await tx.query(`UPDATE doc_snapshot SET projected_seq = GREATEST(projected_seq, $2) WHERE page_id = $1`, [pageId, seq])
}

/** 행 투영이 로그를 따라잡았는가 — 잠그지 않고 본다. 밀린 투영을 돌릴지 고르는 데만 쓴다(잠근 뒤 세션이 다시 본다). */
export async function projectionLag(pageId: string): Promise<{ readonly projectedSeq: string; readonly lastSeq: string } | null> {
  const rows = await query<{ projected_seq: string; last_seq: string | null }>(
    `SELECT s.projected_seq, (SELECT max(u.seq) FROM doc_update u WHERE u.page_id = s.page_id) AS last_seq
       FROM doc_snapshot s WHERE s.page_id = $1`,
    [pageId],
  )
  if (rows.length === 0) return null
  return { projectedSeq: rows[0].projected_seq, lastSeq: rows[0].last_seq ?? rows[0].projected_seq }
}

// ── 내부 ──────────────────────────────────────────────────────────────

/**
 * 이 Y 트랜잭션이 이름이 `nodeName` 인 요소를 넣거나 지웠는가 — 하위 페이지 참조(`touchedPageRefs`) · 멘션(`touchedMentions`).
 * 둘 다 "미루지 않는 update" 의 근거다: 참조는 행(휴지통 · 자리)이, 멘션은 알림의 행위자가 그 update 에 매여 있다.
 */
function touchesElement(ydoc: Y.Doc, transaction: Y.Transaction, nodeName: string): boolean {
  const isPageRef = (struct: unknown): boolean =>
    struct instanceof Y.Item &&
    struct.content instanceof Y.ContentType &&
    struct.content.type instanceof Y.XmlElement &&
    struct.content.type.nodeName === nodeName
  let found = false
  Y.iterateDeletedStructs(transaction, transaction.deleteSet, (struct) => {
    if (isPageRef(struct)) found = true
  })
  if (found) return true
  for (const [client, after] of transaction.afterState) {
    const before = transaction.beforeState.get(client) ?? 0
    if (after <= before) continue
    const structs = ydoc.store.clients.get(client) ?? []
    // 구조체는 clock 순서다 — 이 트랜잭션이 넣은 것은 뒤쪽에 있다.
    for (let i = structs.length - 1; i >= 0 && structs[i].id.clock + structs[i].length > before; i -= 1) {
      if (structs[i].id.clock < after && isPageRef(structs[i])) return true
    }
  }
  return false
}

/**
 * 이 Y 트랜잭션이 이름이 `nodeName` 인 요소의 **attr 을 바꿨는가**(넣기 · 고치기 · 지우기) — `transaction.changed` 의 키가 이름 있는 것(null 은
 * 자식 목록의 변경이다 — 요소를 넣고 지우는 것은 `touchesElement` 가 본다). 멘션 칩의 날짜 · 리마인더 · 서식 거울이 이 길이다.
 */
export function changesElementAttrs(transaction: Y.Transaction, nodeName: string): boolean {
  for (const [type, keys] of transaction.changed) {
    if (!(type instanceof Y.XmlElement) || type.nodeName !== nodeName) continue
    for (const key of keys) if (key !== null) return true
  }
  return false
}

async function accessOf(tx: Tx, ctx: SessionContext, pageId: string): Promise<PageAccess> {
  if (!isUuid(pageId)) return 'none'
  const page = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
    [pageId, ctx.workspaceId],
  )
  if (page === null) return 'none'
  const caps = await effectiveCaps(tx, ctx, pageId)
  if (!can(caps, 'view')) return 'none'
  if (!can(caps, 'edit_content') && !can(caps, 'comment')) return 'view'
  if (await isLocked(tx, pageId)) return 'view'
  return can(caps, 'edit_content') ? 'edit' : 'suggest'
}

/**
 * 잠그지 않고 읽는 본문 상태 — **권한을 보지 않는다**(호출자가 봤다). 아직 Y.Doc 으로 옮기지 않은 페이지면 null 이다.
 *
 * 본문의 정본은 Y.Doc 이다(X-1). "이 블록이 이 본문에 있는가"를 `block` 행에 물으면 두 번 틀린다 — 방금 친 블록의 행은
 * 아직 없고(투영 디바운스), 남이 지운 블록의 행은 이미 없다. 코멘트의 자리가 그것을 묻는다(`comment/discussion.ts`).
 */
export async function readBodyState(tx: Tx, pageId: string): Promise<DocState | null> {
  return readState(tx, pageId)
}

/**
 * `readBodyState` 의 여러 페이지 판(EX-6) — 질의 두 번으로 본문 바이트(스냅샷 + 그 뒤 update)만 읽는다. Y.Doc 은 부르는 쪽이 페이지마다
 * `bodyStateOf` 로 만든다(한꺼번에 펼쳐 두지 않게). **권한을 보지 않는다.** 옮기지 않은 페이지는 지도에 없다.
 */
export async function readBodyParts(tx: Tx, pageIds: readonly string[]): Promise<ReadonlyMap<string, readonly Uint8Array[]>> {
  const snapshots = await tx.query<{ page_id: string; state: Buffer }>(`SELECT page_id, state FROM doc_snapshot WHERE page_id = ANY($1::uuid[])`, [pageIds])
  const parts = new Map<string, Uint8Array[]>(snapshots.map((row) => [row.page_id, [row.state]]))
  const updates = await tx.query<{ page_id: string; payload: Buffer }>(
    `SELECT u.page_id, u.payload FROM doc_update u JOIN doc_snapshot s ON s.page_id = u.page_id
      WHERE u.page_id = ANY($1::uuid[]) AND u.seq > s.merged_seq ORDER BY u.page_id, u.seq`,
    [pageIds],
  )
  for (const row of updates) parts.get(row.page_id)?.push(row.payload)
  return parts
}

/** `readBodyParts` 의 한 페이지 바이트로 만든 Y.Doc. */
export function bodyStateOf(parts: readonly Uint8Array[]): Y.Doc {
  const ydoc = new Y.Doc()
  for (const part of parts) Y.applyUpdate(ydoc, part)
  return ydoc
}

/** 스냅샷 + 그 뒤의 update. 옮기지 않은 페이지면 null. */
async function readState(tx: Tx, pageId: string): Promise<DocState | null> {
  return (await readStateParts(tx, pageId))?.state ?? null
}

/** `readState` 와 같되 문서를 만든 바이트(스냅샷 + 그 뒤 update)도 돌려준다 — 크기 어림(DS-1)이 쓴다. */
async function readStateParts(tx: Tx, pageId: string): Promise<{ readonly state: DocState; readonly parts: readonly Uint8Array[] } | null> {
  const snapshot = await tx.queryMaybe<{ state: Buffer; merged_seq: string }>(
    `SELECT state, merged_seq FROM doc_snapshot WHERE page_id = $1`,
    [pageId],
  )
  if (snapshot === null) return null
  const updates = await tx.query<{ seq: string; payload: Buffer }>(
    `SELECT seq, payload FROM doc_update WHERE page_id = $1 AND seq > $2 ORDER BY seq`,
    [pageId, snapshot.merged_seq],
  )
  const parts = [snapshot.state, ...updates.map((row) => row.payload)]
  return { state: { ydoc: bodyStateOf(parts), seq: updates.at(-1)?.seq ?? snapshot.merged_seq }, parts }
}

async function lockSnapshot(tx: Tx, pageId: string): Promise<{ merged_seq: string; projected_seq: string } | null> {
  return tx.queryMaybe<{ merged_seq: string; projected_seq: string }>(
    `SELECT merged_seq, projected_seq FROM doc_snapshot WHERE page_id = $1 FOR UPDATE`,
    [pageId],
  )
}

/** 행의 본문으로 seq 1 을 만든다. 누가 먼저 만들었으면 아무것도 하지 않는다(머리말). */
async function bootstrap(tx: Tx, ctx: SessionContext, pageId: string): Promise<void> {
  const initial = createBodyYDoc(await readLiveBody(tx, ctx, pageId))
  const bytes = Buffer.from(Y.encodeStateAsUpdate(initial))
  const claimed = await tx.queryMaybe<{ page_id: string }>(
    `INSERT INTO doc_snapshot (page_id, state, state_vector, merged_seq, projected_seq, updated_at)
     VALUES ($1, $2, $3, 1, 1, now())
     ON CONFLICT (page_id) DO NOTHING
     RETURNING page_id`,
    [pageId, bytes, Buffer.from(Y.encodeStateVector(initial))],
  )
  initial.destroy()
  if (claimed === null) return
  await tx.query(
    `INSERT INTO doc_update (page_id, seq, payload, actor_id, origin, created_at)
     VALUES ($1, 1, $2, NULL, 'import', now())`,
    [pageId, bytes],
  )
}

/**
 * 방금 만든 페이지의 본문 로그를 한 문장으로 — 옮기기(seq 1 · `bootstrap` 이 넣는 것과 같은 줄)와, 있으면 첫 변경. 스냅샷은 옮긴 상태이고 투영은 이미
 * 여기까지 반영했다. 아무도 이 페이지를 볼 수 없으므로 부딪힘을 넘기지 않는다 — PK 를 어기면 "방금 만든 페이지"가 아니었다.
 */
async function insertFirstBody(
  tx: Tx,
  pageId: string,
  first: FirstBody,
  update: { readonly seq: string; readonly payload: Buffer; readonly actorId: string | null; readonly origin: DocOrigin } | null,
): Promise<void> {
  await tx.query(
    `WITH snapshot AS (
       INSERT INTO doc_snapshot (page_id, state, state_vector, merged_seq, projected_seq, updated_at)
       VALUES ($1, $2, $3, 1, coalesce($4::bigint, 1), now())
     )
     INSERT INTO doc_update (page_id, seq, payload, actor_id, origin, created_at)
     SELECT $1, 1, $2::bytea, NULL, 'import', now()
      UNION ALL
     SELECT $1, $4::bigint, $5::bytea, $6::uuid, $7::text, now() WHERE $4::bigint IS NOT NULL`,
    [pageId, Buffer.from(first.state), Buffer.from(first.vector), update?.seq ?? null, update?.payload ?? null, update?.actorId ?? null, update?.origin ?? null],
  )
}

async function bootstrapThenRead(tx: Tx, ctx: SessionContext, pageId: string): Promise<DocState> {
  await bootstrap(tx, ctx, pageId)
  const state = await readState(tx, pageId)
  if (state === null) throw new Error(`옮긴 직후의 본문을 읽지 못했다: ${pageId}`)
  return state
}

async function writeSnapshot(tx: Tx, pageId: string, ydoc: Y.Doc, seq: string): Promise<void> {
  await tx.query(
    `UPDATE doc_snapshot
        SET state = $2, state_vector = $3, merged_seq = $4, updated_at = now()
      WHERE page_id = $1`,
    [pageId, Buffer.from(Y.encodeStateAsUpdate(ydoc)), Buffer.from(Y.encodeStateVector(ydoc)), seq],
  )
}
