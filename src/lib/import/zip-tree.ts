/**
 * ZIP 의 폴더 → 페이지 · 데이터베이스 나무 — 잔여 묶음 8m-2a · ZC-1 (F-09-12 · 순수)
 *
 * 정본: 09-api-integrations.md F-09-12 *"ZIP 안의 폴더 계층을 페이지 트리로 복원할 때, 같은 이름의 `foo.md` 와 `foo/` 디렉터리가 공존하는 노션식
 *       export 구조를 정확히 이해해야 한다(폴더가 그 md 페이지의 자식들). 이 규칙을 놓치면 계층이 평평해진다"* · §3.4 [보강] 가져오기 ⑦ · [보강 ZC-1]
 *
 * 우리 내보내기(`export/names.ts` — `이름.md` + 폴더 `이름`)와 노션 내보내기(`이름 <32hex>.md` + 폴더 `이름 <32hex>`)가 같은 규칙이다.
 *
 *   · 페이지가 되는 파일(`.md` · `.markdown` · `.txt` · `.html` · `.htm` · `.docx`) 하나가 페이지 하나 — 열쇠는 확장자를 뗀 경로(`회의록/하위`)
 *   · `.csv` · `.tsv` 하나가 **데이터베이스 하나**(ZC-1) — 열쇠는 확장자를 뗀 경로. 노션의 `이름 <32hex>_all.csv` 는 `이름 <32hex>` 의 것이고,
 *     둘 다 있으면 `_all` 을 쓰고 다른 하나는 `duplicate` 다(`<32hex>_all` 꼴일 때만 짝이다 — 사람이 지은 `주소_all.csv` 는 그냥 다른 파일)
 *   · 폴더 `X` 의 주인은 같은 자리의 `X.md` — 있으면 그 페이지가 폴더 안 페이지들의 부모다. `X.md` 가 없고 `X.csv` 가 있으면 그 데이터베이스가
 *     주인이다(폴더 바로 밑의 페이지는 행의 본문 — 부르는 쪽이 행에 맞춘다). `X.md` 와 `X.csv` 가 함께 있으면 폴더는 페이지의 것이고 데이터베이스는
 *     폴더 없이 그 옆에 선다. **둘 다 없으면 폴더만의 페이지**(제목은 폴더 이름)를 만들어 계층을 지킨다(평평해지지 않게)
 *   · 이름은 대소문자 · 정규화(NFC)를 무시하고 맞춘다 — 풀리는 파일 시스템이 그렇게 보고, 내보내기의 겹침 규칙(`collisionKey`)과 같다
 *   · 같은 열쇠의 둘째 파일(`a.md` 와 `a.txt`)은 건너뛰고 적는다(`duplicate`)
 *   · 페이지 · 표가 아닌 파일(이미지 · PDF …)은 **자산**(`assets`)으로 모은다 — 본문이 이미지로 쓰면 올리고, 아니면 부르는 쪽이 건너뛴 것으로
 *     적는다(8m-2b)
 *   · 순서는 ZIP 에 처음 나온 순서(내보내기는 본문의 순서로 쓴다)
 *
 * 읽을 수 없는 CSV 는 부르는 쪽이 항목에서 뺀다 — 그러면 그 폴더는 전처럼 폴더만의 페이지가 된다.
 */

import { collisionKey } from '../export/zip.ts'
import { importKindOf, type ImportKind } from './kinds.ts'
import type { ZipEntry } from './zip-read.ts'

export type TreeNode = {
  /** 확장자를 뗀 경로 — `회의록/하위`(CSV 의 `_all` 도 뗀다). */
  readonly key: string
  /** 마지막 조각(확장자 없음) — 폴더만의 페이지 · 제목 없는 파일 · 데이터베이스의 이름. */
  readonly name: string
  /** 페이지가 될 파일 — 없으면 폴더만의 페이지(또는 `csv` 가 있으면 데이터베이스). */
  file: ZipEntry | null
  /** 데이터베이스가 될 CSV — 있으면 `file` 은 늘 null 이다. */
  csv: ZipEntry | null
  readonly children: TreeNode[]
}

export type TreeIgnoreReason = 'duplicate'
export type ZipTree = {
  readonly roots: readonly TreeNode[]
  /** 페이지가 아닌 파일 — ZIP 에 나온 순서. */
  readonly assets: readonly ZipEntry[]
  readonly ignored: readonly { path: string; reason: TreeIgnoreReason }[]
}

/** 노션의 "모든 행" 사본 — `이름 <32hex>_all`. */
const NOTION_ALL = /(\s[0-9a-f]{32})_all$/i

/** CSV 경로의 열쇠 — 확장자와 `<32hex>_all` 의 `_all` 을 뗀다(링크를 풀 때도 같은 열쇠다). */
export const csvKeyOf = (path: string): string => path.replace(/\.[^./]+$/, '').replace(NOTION_ALL, '$1')

const stemOf = (path: string): string => path.replace(/\.[^./]+$/, '')

/** 페이지가 되는 파일 — 마크다운 · 평문 · HTML([보강 HI-1]) · Word([보강 WD-1]). */
export const isPageKind = (kind: ImportKind | null): boolean => kind === 'markdown' || kind === 'text' || kind === 'html' || kind === 'docx'

export function buildZipTree(entries: readonly ZipEntry[]): ZipTree {
  const roots: TreeNode[] = []
  const byKey = new Map<string, TreeNode>()
  const assets: ZipEntry[] = []
  const ignored: { path: string; reason: TreeIgnoreReason }[] = []

  // CSV 는 열쇠마다 하나만 — `_all` 이 있으면 그것, 아니면 처음 것
  const csvOf = new Map<string, ZipEntry>()
  const pageKeys = new Set<string>()
  for (const entry of entries) {
    const kind = importKindOf(entry.path)
    if (isPageKind(kind)) pageKeys.add(collisionKey(stemOf(entry.path)))
    if (kind !== 'csv') continue
    const key = collisionKey(csvKeyOf(entry.path))
    const found = csvOf.get(key)
    if (found === undefined || (NOTION_ALL.test(stemOf(entry.path)) && !NOTION_ALL.test(stemOf(found.path)))) csvOf.set(key, entry)
  }

  const attach = (node: TreeNode): void => {
    const cut = node.key.lastIndexOf('/')
    if (cut === -1) roots.push(node)
    else ensure(node.key.slice(0, cut)).children.push(node)
  }
  const nodeAt = (key: string): TreeNode => ({ key, name: key.slice(key.lastIndexOf('/') + 1), file: null, csv: null, children: [] })
  /** 이 열쇠의 마디 — 없으면 만들고(조상까지) 부모에 단다. */
  const ensure = (key: string): TreeNode => {
    const found = byKey.get(collisionKey(key))
    if (found !== undefined) return found
    const node = nodeAt(key)
    byKey.set(collisionKey(key), node)
    attach(node)
    return node
  }

  for (const entry of entries) {
    const kind = importKindOf(entry.path)
    if (kind === 'csv') {
      const key = csvKeyOf(entry.path)
      if (csvOf.get(collisionKey(key)) !== entry) ignored.push({ path: entry.path, reason: 'duplicate' })
      else if (pageKeys.has(collisionKey(key))) attach({ ...nodeAt(key), csv: entry })
      else ensure(key).csv = entry
      continue
    }
    if (!isPageKind(kind)) {
      assets.push(entry)
      continue
    }
    const node = ensure(stemOf(entry.path))
    if (node.file !== null) {
      ignored.push({ path: entry.path, reason: 'duplicate' })
      continue
    }
    node.file = entry
  }
  return { roots, assets, ignored }
}

/** 나무의 마디 수. */
export function countNodes(nodes: readonly TreeNode[]): number {
  return nodes.reduce((sum, n) => sum + 1 + countNodes(n.children), 0)
}
