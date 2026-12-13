/**
 * 두 본문의 차이 수 — 되돌리기 전에 묻는 상자가 "블록 N개가 바뀝니다"를 말하는 재료 (80번 트랙 VH-1 · F-11-02 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.7 [보강 VH-1] ②
 *
 * 블록 id 로 맞춘다 — 같은 id 가 한쪽에만 있으면 더해짐 · 지워짐, 양쪽에 있는데 내용(타입 · 제목 · 속성 · 서식)이 다르거나 부모가 다르면
 * 고쳐짐, 부모와 내용이 같고 형제 사이 자리만 다르면(가장 긴 공통 순서 밖의 것) 그것도 고쳐짐이다. **하위 페이지 · 인라인 데이터베이스 참조는
 * 셈에서 뺀다**(되돌려도 안 바뀐다 — 정본 [보강] 복원 ③). 블록이 `DIFF_BLOCK_CAP` 을 넘는 본문은 세지 않고 `many` 로 말한다(같은지만 본다).
 * DB 를 부르는 것을 가져오지 않는다 — 브라우저(기록 창)도 이 말을 쓴다.
 */

import { isRefType } from '../block/types.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'

/** 한쪽이라도 이보다 많은 블록을 가졌으면 세지 않는다. */
export const DIFF_BLOCK_CAP = 2000

export type BodyDiff = {
  readonly added: number
  readonly removed: number
  /** 내용 · 부모 · 자리가 바뀐 블록. */
  readonly changed: number
  /** 상한을 넘어 세지 않았다 — 수는 0 이다. */
  readonly many: boolean
  /** 차이가 없다(서버 no-op 과 같은 뜻). */
  readonly same: boolean
}

type Flat = {
  /** 본문 순서(깊이 우선)의 id. */
  readonly ids: string[]
  readonly sig: Map<string, string>
  readonly parent: Map<string, string | null>
  /** 부모별 형제 순서(부모 없음 = null). */
  readonly siblings: Map<string | null, string[]>
}

/** 키 순서와 `undefined` 에 흔들리지 않는 문자열. */
function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`
}

function flatten(doc: EditorDoc): Flat {
  const out: Flat = { ids: [], sig: new Map(), parent: new Map(), siblings: new Map() }
  const walk = (blocks: readonly EditorBlock[], parentId: string | null): void => {
    for (const block of blocks) {
      if (isRefType(block.type)) continue
      out.ids.push(block.id)
      out.sig.set(block.id, stable({ type: block.type, title: block.title, properties: block.properties ?? {}, format: block.format ?? {} }))
      out.parent.set(block.id, parentId)
      const list = out.siblings.get(parentId)
      if (list === undefined) out.siblings.set(parentId, [block.id])
      else list.push(block.id)
      walk(block.children ?? [], block.id)
    }
  }
  walk(doc.blocks, null)
  return out
}

/** `a` 의 원소 가운데 가장 긴 공통 부분 순서에 드는 것. */
function lcsKept(a: readonly string[], b: readonly string[]): Set<string> {
  const w = b.length + 1
  const table = new Uint16Array((a.length + 1) * w)
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      table[i * w + j] = a[i - 1] === b[j - 1] ? table[(i - 1) * w + j - 1]! + 1 : Math.max(table[(i - 1) * w + j]!, table[i * w + j - 1]!)
    }
  }
  const kept = new Set<string>()
  let i = a.length
  let j = b.length
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      kept.add(a[i - 1]!)
      i -= 1
      j -= 1
    } else if (table[(i - 1) * w + j]! >= table[i * w + j - 1]!) i -= 1
    else j -= 1
  }
  return kept
}

type Comparison = {
  /** `to` 쪽 id. */
  readonly added: string[]
  /** 양쪽에 있는데 내용 · 부모 · 자리가 바뀐 블록의 id(같은 id 다). */
  readonly changed: string[]
  readonly removed: number
  readonly many: boolean
  readonly same: boolean
}

/** 셈의 한 군데 — `diffBodies`(수)와 `markBodyChanges`(id)가 이것을 나눠 쓴다. */
function compare(from: EditorDoc, to: EditorDoc): Comparison {
  const a = flatten(from)
  const b = flatten(to)

  if (a.ids.length > DIFF_BLOCK_CAP || b.ids.length > DIFF_BLOCK_CAP) {
    const print = (f: Flat): string => f.ids.map((id) => `${id}|${f.parent.get(id) ?? ''}|${f.sig.get(id)}`).join('\n')
    return { added: [], changed: [], removed: 0, many: true, same: print(a) === print(b) }
  }

  const added: string[] = []
  const changed: string[] = []
  let removed = 0
  for (const id of b.ids) if (!a.sig.has(id)) added.push(id)
  for (const id of a.ids) {
    if (!b.sig.has(id)) removed += 1
    else if (a.sig.get(id) !== b.sig.get(id) || a.parent.get(id) !== b.parent.get(id)) changed.push(id)
  }

  // 부모와 내용이 같은 것끼리 형제 사이의 자리를 본다 — 가장 긴 공통 순서 밖의 것이 옮겨진 것이다.
  const steady = (id: string): boolean => a.sig.get(id) === b.sig.get(id) && a.parent.get(id) === b.parent.get(id)
  for (const [parentId, list] of a.siblings) {
    const before = list.filter((id) => b.sig.has(id) && steady(id))
    const after = (b.siblings.get(parentId) ?? []).filter((id) => a.sig.has(id) && steady(id))
    const kept = lcsKept(before, after)
    for (const id of before) if (!kept.has(id)) changed.push(id)
  }

  return { added, changed, removed, many: false, same: added.length + removed + changed.length === 0 }
}

/** `from`(지금 본문)에서 `to`(되돌릴 본문)가 되려면 무엇이 바뀌는가. */
export function diffBodies(from: EditorDoc, to: EditorDoc): BodyDiff {
  const c = compare(from, to)
  return { added: c.added.length, removed: c.removed, changed: c.changed.length, many: c.many, same: c.same }
}

export type BodyChanges = {
  /** `to` 에서 더해진 블록의 id. */
  readonly added: readonly string[]
  /** `to` 에서 고쳐진 블록의 id(내용 · 부모 · 형제 자리). */
  readonly changed: readonly string[]
  /** `from` 에 있고 `to` 에 없는 블록 수 — 그릴 곳이 없으니 수만. */
  readonly removed: number
  /** 상한을 넘어 세지 않았다 — id 는 비어 있다. */
  readonly many: boolean
  readonly same: boolean
}

/** `from`(앞 버전)에서 `to`(이 버전)가 되기까지 `to` 의 어느 블록이 바뀌었는가 — 셈은 `diffBodies` 와 같다(VH-2). */
export function markBodyChanges(from: EditorDoc, to: EditorDoc): BodyChanges {
  return compare(from, to)
}

/** 묻는 상자의 한 줄 — 서버가 준 차이 수를 말로. */
export function formatBodyDiff(diff: BodyDiff): string {
  if (diff.same) return '지금과 같습니다 — 되돌려도 바뀌지 않습니다.'
  if (diff.many) return '많은 블록이 바뀝니다.'
  return `블록 ${diff.added + diff.removed + diff.changed}개가 바뀝니다(더해짐 ${diff.added} · 지워짐 ${diff.removed} · 고쳐짐 ${diff.changed}).`
}
