/**
 * 이 탭이 쓴 행의 버전 — 늦게 온 옛 서버 화면을 알아본다 (FX-21 · DB 를 모르는 모듈)
 *
 * 정본: 00-canonical-data-model.md 판결 X-5 [보강] "X-5 의 단계" [보강 FX-21]
 *
 * 보드 · 갤러리 · 달력은 행을 서버 렌더에서 받는다. 다시 부른 렌더가 **이 탭의 쓰기보다 먼저** 읽고 나중에 도착하면, 받아들이는 순간 옮긴
 * 카드가 옛 자리로 돌아간다. 쓰기의 답에 실려 온 버전(`block.version` — 셀 쓰기마다 오른다 · X-6)을 적어 두면, 그보다 옛 버전을 든 렌더는
 * 그 쓰기 전에 읽은 것이다.
 *
 * 자리만 바뀐 행은 버전이 오르지 않아 여기서 알아볼 수 없다 — 보내는 동안 온 렌더는 `useAdoptServerValue` 의 `writing` 이 거른다.
 */

type Versioned = { readonly id: string; readonly version: string }

export type WrittenVersions = {
  /** 쓰기의 답으로 온 행 — 더 새 버전만 남긴다. */
  note(row: Versioned): void
  /** 이 행들 가운데 이 탭이 쓴 것보다 옛 버전이 있는가. */
  outdated(rows: Iterable<Versioned>): boolean
}

export function createWrittenVersions(max = 500): WrittenVersions {
  const versions = new Map<string, bigint>()
  return {
    note({ id, version }) {
      const next = BigInt(version)
      const known = versions.get(id)
      if (known !== undefined && known > next) return
      // 방금 쓴 것이 맨 뒤로 — 넘치면 가장 오래된 것부터 잊는다(한 탭이 하루 종일 열려 있어도 자라지 않게)
      versions.delete(id)
      versions.set(id, next)
      if (versions.size > max) versions.delete(versions.keys().next().value!)
    },
    outdated(rows) {
      if (versions.size === 0) return false
      for (const { id, version } of rows) {
        const known = versions.get(id)
        if (known !== undefined && BigInt(version) < known) return true
      }
      return false
    },
  }
}

/**
 * 다시 읽은 창에서 이 화면의 쓰기를 지킨다 — 타임라인(FX-22). 창은 묻는 때마다 통째로 온다. 보내는 중인 행(`writing` — 행 id → 가 있는 쓰기의
 * 수)과 지금 것이 더 새 버전인 행은 지금 것을 남기고, 어느 행이 서는지와 차례는 답을 따른다.
 */
export function keepOwnRows<T extends Versioned>(current: readonly T[], incoming: readonly T[], writing: ReadonlyMap<string, number>): readonly T[] {
  const mine = new Map(current.map((row) => [row.id, row]))
  return incoming.map((row) => {
    const own = mine.get(row.id)
    return own !== undefined && (writing.has(row.id) || BigInt(row.version) < BigInt(own.version)) ? own : row
  })
}

/** 탭마다 하나. */
export const writtenVersions: WrittenVersions = createWrittenVersions()
