/**
 * 토글의 접힘 기억 — 보는 사람의 이 기기에만 둔다 (TG-1 · F-01-13)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 TG-1]
 *
 * 접힘은 **문서에 쓰지 않는다** — 한 사람이 접었다고 다른 사람의 화면이 접히지 않는다. 키 하나(`TOGGLE_STORAGE_KEY`)에 `{ [pageId]: [blockId, …] }`
 * 를 둔다. 가장 최근에 바꾼 페이지가 뒤로 간다 · 페이지 `MAX_PAGES` · 페이지마다 블록 `MAX_BLOCKS` 까지(넘치면 오래된 것부터).
 * 손상된 값 · 저장소를 쓸 수 없는 모드 · 용량 초과는 조용히 넘긴다 — 그때는 지금 화면에서만 접힘이 산다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'

import { blockIdOf } from './attr-read.ts'

export const TOGGLE_STORAGE_KEY = 'nc:collapsed-toggles'
export const MAX_PAGES = 200
export const MAX_BLOCKS = 500

export type ToggleMemory = Readonly<Record<string, readonly string[]>>

/** `localStorage` 를 얻는 함수 — 접근 자체가 던지는 모드가 있어 값이 아니라 함수로 받는다. */
export type StorageSource = () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const browserStorage: StorageSource = () => window.localStorage

/** 저장된 글을 읽는다. 모양이 아닌 칸 · 값은 버린다. 차례(오래된 것이 앞)는 지킨다. */
export function parseToggleMemory(raw: string | null): ToggleMemory {
  if (raw === null) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const entries: [string, string[]][] = []
  for (const [pageId, value] of Object.entries(parsed)) {
    if (!Array.isArray(value)) continue
    const ids = value.filter((v): v is string => typeof v === 'string' && v !== '')
    if (ids.length > 0) entries.push([pageId, ids])
  }
  return Object.fromEntries(entries)
}

/** 한 페이지의 칸을 갈아 끼운다 — 다른 페이지의 칸은 그대로. 빈 목록이면 그 칸을 지운다. */
export function withPageCollapsed(memory: ToggleMemory, pageId: string, ids: readonly string[]): ToggleMemory {
  const others = Object.entries(memory).filter(([id]) => id !== pageId)
  if (ids.length > 0) others.push([pageId, ids.slice(-MAX_BLOCKS)])
  return Object.fromEntries(others.slice(-MAX_PAGES))
}

/** 접힘 집합 가운데 **지금 문서에 있는** 블록만 — 차례는 집합에 들어온 차례(오래된 것이 앞). */
export function presentIds(doc: PmNode, collapsed: ReadonlySet<string>): string[] {
  if (collapsed.size === 0) return []
  const present = new Set<string>()
  doc.descendants((node) => {
    const name = node.type.name
    if (name === 'blockGroup') return true
    if (name !== 'blockContainer') return false
    const id = blockIdOf(node)
    if (collapsed.has(id)) present.add(id)
    return true
  })
  return [...collapsed].filter((id) => present.has(id))
}

/** 이 페이지에서 접어 둔 블록들. 읽을 수 없으면 빈 집합(모두 펼친 채). `key` 는 같은 모양을 쓰는 다른 접힘(인박스의 묶음 — IG-1)의 저장 자리. */
export function readCollapsed(pageId: string, storage: StorageSource = browserStorage, key: string = TOGGLE_STORAGE_KEY): Set<string> {
  try {
    return new Set(parseToggleMemory(storage().getItem(key))[pageId] ?? [])
  } catch {
    return new Set()
  }
}

/** 읽고-고쳐-쓴다 — 다른 탭이 적은 다른 페이지의 칸을 지우지 않는다. */
export function writeCollapsed(pageId: string, ids: readonly string[], storage: StorageSource = browserStorage, key: string = TOGGLE_STORAGE_KEY): void {
  try {
    const store = storage()
    const next = withPageCollapsed(parseToggleMemory(store.getItem(key)), pageId, ids)
    if (Object.keys(next).length === 0) store.removeItem(key)
    else store.setItem(key, JSON.stringify(next))
  } catch {
    // 저장 실패가 접기를 막지는 않는다 — 이번 화면에서만 유지된다
  }
}
