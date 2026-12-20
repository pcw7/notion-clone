/**
 * 열린 편집기 안 참조(하위 페이지 블록 · 멘션 칩)의 이름 · 아이콘 맵을, 서버가 다시 읽어 준 값과 합친다(ST-2 · F-07-16).
 *
 * - 새 값이 이긴다 — 서버가 권한으로 거른 값이라, 볼 수 없게 된 것도 서버가 주는 모양(null) 그대로 받는다.
 * - 서버가 말하지 않은 id 는 건드리지 않는다(편집 중 새로 단 참조는 이 읽기 뒤에 생겼을 수 있다).
 * - 아이콘 맵에는 "아이콘이 있는 것만" 오므로, 서버가 물은 id(제목 · 이름 맵의 열쇠)는 먼저 지우고 온 것만 넣는다.
 * - 바뀐 것이 없으면 `false` — 호출한 쪽이 노드 뷰를 다시 그리지 않는다.
 *
 * 순수 함수다(DOM · React 없음) — 시험이 맵만으로 한다.
 */

import type { PageIcon } from '../block/page-icon.ts'
import type { EmojiLabel } from './mention-label.ts'

export type RefLabelMaps = {
  readonly titles: Map<string, string | null>
  readonly users: Map<string, string | null>
  readonly groups: Map<string, string | null>
  readonly pages: Map<string, string | null>
  readonly emoji: Map<string, EmojiLabel | null>
  readonly icons: Map<string, PageIcon>
  readonly verified: Set<string>
  /** 페이지 멘션이 가리키는 id 중 데이터베이스인 것(DM-1). */
  readonly databases: Set<string>
  /**
   * 본문 안의 데이터베이스 참조의 모양(TI-1) — true 펼친 표 · false 링크 한 줄. **열쇠가 없으면 모른다**(화면은 표를 펴지 않고 이름 줄만 그린다 — 표가 잠깐
   * 펼쳐졌다 접히지 않게). 서버가 권한으로 거른 맵이라 볼 수 없는 데이터베이스는 열쇠가 없다.
   */
  readonly inline: Map<string, boolean>
}

export type RefLabelIncoming = {
  readonly titles: Readonly<Record<string, string | null>>
  readonly users?: Readonly<Record<string, string | null>>
  readonly groups?: Readonly<Record<string, string | null>>
  readonly pages: Readonly<Record<string, string | null>>
  readonly emoji?: Readonly<Record<string, EmojiLabel | null>>
  readonly icons: Readonly<Record<string, PageIcon>>
  readonly verified?: Readonly<Record<string, true>>
  readonly databases?: Readonly<Record<string, true>>
  /** 데이터베이스 참조의 모양(TI-1) — 서버가 물은 `titles` 의 id 중 볼 수 있는 데이터베이스만. 없으면(이 읽기가 모양을 말하지 않는다) 건드리지 않는다. */
  readonly inline?: Readonly<Record<string, boolean>>
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

function mergeInto<V>(map: Map<string, V>, incoming: Readonly<Record<string, V>> | undefined): boolean {
  let changed = false
  for (const [id, value] of Object.entries(incoming ?? {})) {
    if (map.has(id) && same(map.get(id), value)) continue
    map.set(id, value)
    changed = true
  }
  return changed
}

/** 서버가 새로 준 맵을 합친다. 하나라도 바뀌었으면 `true`. */
export function mergeRefLabels(maps: RefLabelMaps, incoming: RefLabelIncoming): boolean {
  let changed = false
  if (mergeInto(maps.titles, incoming.titles)) changed = true
  if (mergeInto(maps.users, incoming.users)) changed = true
  if (mergeInto(maps.groups, incoming.groups)) changed = true
  if (mergeInto(maps.pages, incoming.pages)) changed = true
  if (mergeInto(maps.emoji, incoming.emoji)) changed = true

  // 아이콘 — 물은 id 의 옛 아이콘은 지우고(아이콘을 뗀 것), 온 것만 넣는다.
  const asked = new Set([...Object.keys(incoming.titles), ...Object.keys(incoming.pages)])
  for (const id of asked) {
    if (Object.hasOwn(incoming.icons, id)) continue
    if (maps.icons.delete(id)) changed = true
  }
  if (mergeInto(maps.icons, incoming.icons)) changed = true

  // 데이터베이스 참조의 모양(TI-1) — 물은 id 중 서버가 말하지 않은 것은 "모른다"로 되돌리고(볼 수 없게 됐다 · 사라졌다), 말한 것만 넣는다.
  // 서버가 이 읽기에 모양을 싣지 않았으면(`inline` 없음 — 멘션 읽기 · 옛 응답) 건드리지 않는다
  if (incoming.inline !== undefined) {
    for (const id of Object.keys(incoming.titles)) {
      if (Object.hasOwn(incoming.inline, id)) continue
      if (maps.inline.delete(id)) changed = true
    }
    if (mergeInto(maps.inline, incoming.inline)) changed = true
  }

  // 검증 표시 — 물은 페이지 id 마다 서버가 말한 대로.
  // 데이터베이스인가(DM-1) — 같은 규칙. 볼 수 없게 된 것은 서버가 말하지 않으므로 지워진다(칩은 어차피 "접근 권한 없음").
  for (const id of Object.keys(incoming.pages)) {
    const now = incoming.verified?.[id] === true
    if (now && !maps.verified.has(id)) {
      maps.verified.add(id)
      changed = true
    } else if (!now && maps.verified.delete(id)) changed = true
    const isDatabase = incoming.databases?.[id] === true
    if (isDatabase && !maps.databases.has(id)) {
      maps.databases.add(id)
      changed = true
    } else if (!isDatabase && maps.databases.delete(id)) changed = true
  }
  return changed
}
