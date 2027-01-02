/**
 * 페이지 본문 문서 계약 — F-01-01 / F-01-22 / 판결 X-1
 *
 * 정본: 00-canonical-data-model.md §3.4 (B6·B7), 판결 X-1
 *       01-block-editor.md F-01-01 "블록 트리 데이터 모델"
 *
 * ──────────────────────────────────────────────────────────────────────
 * 이것이 "저장 포맷"이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 마스터 문서 §5.1 이 Phase 0 의 CRDT 를 자르면서 단 조건:
 *   "1인용으로 6주를 번다. **단 저장 포맷을 나중에 바꾸면 재작성.**"
 *
 * 그래서 여기서 정의하는 `EditorDoc` 은 임시 자료구조가 아니라 계약이다.
 * Phase 1 에서 Y.Doc 이 들어와도 **이 모양이 Y.Doc 의 내용이 된다.**
 *
 * ──────────────────────────────────────────────────────────────────────
 * 판결 X-1 이 이 파일에서 의미하는 것
 * ──────────────────────────────────────────────────────────────────────
 *
 * X-1: *"본문 순서의 정본은 Y.Doc, `block.order_key` 는 파생"* 이고
 * `block.order_key` 주석은 *"프로젝터가 유일한 쓰기자"* 라고 못박는다.
 *
 * Phase 0 에는 Y.Doc 이 없다. 그러면 파생의 상류가 무엇인가 — **이 문서다.**
 * 즉 `EditorDoc` → `block` 행 변환이 **프로젝터**이고, Phase 0 에서는
 * 페이지 저장 요청이 그 프로젝터를 돌린다. Phase 1 에서는 같은 함수의 상류가
 * Y.Doc 으로 바뀔 뿐 하류(이 파일의 `projectDocument`)는 그대로다.
 *
 * 그래서 `order_key` 를 **문서 위치의 순수 함수**로 만들었다
 * (`siblingKeys()`). 같은 문서를 두 번 저장하면 같은 키가 나오고, 따라서
 * 아무것도 바뀌지 않은 저장은 **쓰기가 0건**이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 문서에 없는 것
 * ──────────────────────────────────────────────────────────────────────
 *
 * **접힘 상태(`collapsed`)를 저장하지 않는다.** F-01-13 의 판단:
 *   "문서 데이터로 저장하면 상대 화면이 멋대로 접힘 → **로컬 저장 권장**"
 * 접힘은 분할·병합 규칙의 입력이지만(`block-rules.ts`) 뷰어별 상태이므로
 * 에디터가 로컬에 들고 규칙 함수에 따로 넣는다. 문서 포맷에는 자리가 없다.
 *
 * **캐럿 위치도 저장하지 않는다** (F-01-19 "캐럿 위치 자체는 저장하지 않는다").
 */

import {
  acceptsChildren,
  isKnownBlockType,
  normalizeFormat,
  specOf,
  wrapUnsupported,
  MAX_TREE_DEPTH,
  MIN_COLUMNS,
  PAGE_TYPE,
  isRefType,
  UNSUPPORTED_TYPE,
  type BlockFormat,
  type BlockType,
} from '../block/types.ts'
import { IMAGE_TYPE, validateImageFormat, validateImageProperties } from '../block/image.ts'
import { FILE_TYPE, validateFileProperties } from '../block/file-block.ts'
import { AUDIO_TYPE, validateAudioProperties } from '../block/audio-block.ts'
import { PDF_TYPE, validatePdfProperties } from '../block/pdf-block.ts'
import { VIDEO_TYPE, validateVideoProperties } from '../block/video-block.ts'
import { LINK_TO_PAGE_TYPE, validateLinkToPageProperties } from '../block/link-to-page-block.ts'
import { BOOKMARK_TYPE, validateBookmarkProperties } from '../block/bookmark-block.ts'
import { EMBED_TYPE, validateEmbedProperties } from '../block/embed-block.ts'
import { CALLOUT_TYPE, validateCalloutProperties } from '../block/callout.ts'
import { AI_BLOCK_TYPE, validateAiBlockProperties } from '../block/ai-block.ts'
import { SYNCED_BLOCK_TYPE, validateSyncedBlock } from '../block/synced-block.ts'
import { CODE_TYPE, validateCodeProperties } from '../block/code.ts'
import { TABLE_CELLS_KEY, TABLE_ROW_TYPE, validateTableRow, validateTableWidths } from '../block/table.ts'
import { isUuid } from '../ids.ts'
import { orderKeysBetween } from '../block/order-key.ts'
import { validateRichText, type RichTextRun } from '../contracts/rich-text.ts'
import { exceedsJsonDepth, MAX_JSON_DEPTH } from '../contracts/json-safe.ts'
import { canonicalizeRuns } from './rich-text-ops.ts'

// ── 계약 ──────────────────────────────────────────────────────────────

export type EditorBlock = {
  /** uuid v4. **클라이언트가 만든다** (정본 §3.4 `block.id` 주석). */
  readonly id: string
  readonly type: BlockType
  /** `properties.title`. 텍스트를 담지 않는 타입이면 빈 배열. */
  readonly title: readonly RichTextRun[]
  /** title 을 제외한 properties (`checked`, `url`, unsupported 원본 등). */
  readonly properties?: Readonly<Record<string, unknown>>
  readonly format?: BlockFormat
  readonly children?: readonly EditorBlock[]
}

export type EditorDoc = {
  readonly blocks: readonly EditorBlock[]
}

// ── 검증 ──────────────────────────────────────────────────────────────

export type DocIssue = { readonly path: string; readonly message: string }

const NO_EXCLUSION: ReadonlySet<string> = new Set()

/**
 * 클라이언트가 보낸 문서를 검증한다.
 *
 * **관대하게 고치는 것과 거부하는 것을 구분한다.** 모르는 블록 타입은
 * `unsupported` 로 감싸 보존하고(F-01-02: 버리면 구버전 클라이언트가 페이지를
 * 열었다 닫는 것만으로 데이터가 사라진다), 구조가 성립하지 않는 것은 거부한다.
 *
 * 거부 대상:
 *   - id 가 uuid 가 아니거나 중복
 *   - `properties.title` 이 RichText[] 계약 위반
 *   - 자식을 가질 수 없는 타입에 자식이 붙어 있음
 *   - `type='page'` 노드에 자식이 붙어 있음 — 자식 페이지의 본문은 **그 페이지의
 *     문서**에 속한다. 여기서 받아주면 두 문서가 같은 블록을 소유하게 된다
 *   - 깊이가 `MAX_TREE_DEPTH` 초과
 *   - 컬럼의 구조(Phase 2 1c) — 컬럼 목록의 자식은 컬럼뿐 · 둘 이상, 컬럼은 컬럼 목록 안에만 · 블록이 하나 이상, 컬럼 바로 안의 컬럼
 *     목록(레지스트리 `childTypes` · `parentTypes` · `excludedChildTypes`). 협업 경로는 정규화가 고친다(`collab/normalize.ts` ④)
 *   - 표의 구조(Phase 2 1d) — 표의 자식은 행뿐 · 하나 이상 · 행마다 셀 수가 같고 하나 이상 · 셀은 RichText 계약, 행은 표 안에만
 *     (`block/table.ts`). 협업 경로는 정규화가 고친다(⑤)
 *   - 동기화 블록(SB-1 · 정본 [보강 SB-0] ⑥) — 안(어느 깊이든)의 동기화 블록 · 하위 페이지 · 인라인 데이터베이스(레지스트리
 *     `excludedDescendantTypes`) · 자식 없는 원본 · 자식 있는 사본 · 모양이 틀린 `synced_from` · 다른 키. 협업 경로는 정규화가 고친다(⑥)
 */
export function validateDoc(doc: EditorDoc): DocIssue[] {
  const issues: DocIssue[] = []
  const seen = new Set<string>()

  // `excluded` — 조상들의 `excludedDescendantTypes`(깊이에 상관없이 · 동기화 블록 SB-1). 비었으면 없다.
  const walk = (blocks: readonly EditorBlock[], path: string, depth: number, parent: BlockType | null, excluded: ReadonlySet<string> = NO_EXCLUSION): void => {
    if (depth > MAX_TREE_DEPTH) {
      issues.push({ path, message: `깊이가 상한(${MAX_TREE_DEPTH})을 넘습니다` })
      return
    }

    blocks.forEach((block, i) => {
      const p = `${path}[${i}]`

      if (typeof block?.id !== 'string' || !isUuid(block.id)) {
        issues.push({ path: `${p}.id`, message: 'uuid 여야 합니다' })
      } else if (seen.has(block.id)) {
        issues.push({ path: `${p}.id`, message: `문서에 두 번 나타납니다: ${block.id}` })
      } else {
        seen.add(block.id)
      }

      if (typeof block?.type !== 'string') {
        issues.push({ path: `${p}.type`, message: '문자열이어야 합니다' })
        return
      }

      // 모르는 타입은 오류가 아니다 — unsupported 로 감싸 보존한다.
      const known = isKnownBlockType(block.type)

      // 컬럼의 구조(Phase 2 1c).
      if (known) {
        const parents = specOf(block.type).parentTypes
        if (parents !== undefined && (parent === null || !parents.includes(parent))) {
          issues.push({ path: `${p}.type`, message: `${block.type} 은 ${parents.join(' · ')} 안에만 설 수 있습니다` })
        }
        if (parent !== null && specOf(parent).excludedChildTypes?.includes(block.type)) {
          issues.push({ path: `${p}.type`, message: `${parent} 바로 안에는 ${block.type} 을 둘 수 없습니다` })
        }
        // 동기화 블록 안(어느 깊이든)의 동기화 블록 · 하위 페이지 · 인라인 데이터베이스(SY5 · 정규화 ⑥ⓒⓓ 가 고치는 모양)
        if (excluded.has(block.type)) {
          issues.push({ path: `${p}.type`, message: `동기화 블록 안에는 ${block.type} 을 둘 수 없습니다` })
        }
        // 동기화 블록의 모양(SY2 · SY4 — 정규화 ⑥ⓐⓑⓔ 가 고치는 모양)
        if (block.type === SYNCED_BLOCK_TYPE) issues.push(...validateSyncedBlock(block, p))
        const allowed = specOf(block.type).childTypes
        const kids = block.children ?? []
        if (allowed !== undefined) {
          kids.forEach((child, k) => {
            if (!allowed.includes(child?.type as BlockType)) {
              issues.push({ path: `${p}.children[${k}].type`, message: `${block.type} 의 자식은 ${allowed.join(' · ')} 이어야 합니다` })
            }
          })
          if (allowed.includes('column') && kids.length < MIN_COLUMNS) {
            issues.push({ path: `${p}.children`, message: `컬럼이 ${MIN_COLUMNS}개 이상이어야 합니다` })
          }
        }
        if (specOf(block.type).parentTypes?.includes('column_list') && kids.length === 0) {
          issues.push({ path: `${p}.children`, message: `${block.type} 에는 블록이 하나 이상 있어야 합니다` })
        }
        // 표(Phase 2 1d) — 행 하나 이상 · 같은 셀 수. 행의 셀은 행이 본다.
        if (specOf(block.type).childrenInContent) issues.push(...validateTableWidths(kids, `${p}.children`))
        if (block.type === TABLE_ROW_TYPE) issues.push(...validateTableRow(block.properties, `${p}.properties`))
      }

      if (block.title !== undefined) {
        const titleIssues = validateRichText(block.title, `${p}.title`)
        issues.push(...titleIssues)
      }

      // 이미지의 `source` 는 화면에서 `<img src>` 와 "원본 열기" 링크에 그대로
      // 들어간다. 화면에서만 막으면 API 로 직접 저장하는 경로가 열려 있다.
      if (block.type === IMAGE_TYPE) {
        issues.push(...validateImageProperties(block.properties, `${p}.properties`))
        // 대체 텍스트(10d-1a · F-12-13) — 같은 까닭
        issues.push(...validateImageFormat(block.format, `${p}.format`))
      }
      // 파일 블록(F-1a) — 출처는 내려받기 링크에 그대로 들어간다(이미지와 같은 까닭 · 정본 §3.4 [보강 F-1] ⑦)
      if (block.type === FILE_TYPE) {
        issues.push(...validateFileProperties(block.properties, `${p}.properties`))
      }
      // 비디오(F-2) — 출처는 `<video src>` 에 · 폭 · 정렬은 이미지의 검사 그대로(정본 §3.4 [보강 F-2] ①)
      if (block.type === VIDEO_TYPE) {
        issues.push(...validateVideoProperties(block.properties, `${p}.properties`))
        issues.push(...validateImageFormat(block.format, `${p}.format`))
      }
      // 오디오(AU-1) — 출처는 `<audio src>` 에(정본 §3.4 [보강 AU-1] ①)
      if (block.type === AUDIO_TYPE) {
        issues.push(...validateAudioProperties(block.properties, `${p}.properties`))
      }
      // PDF(PD-1) — 출처는 `<iframe src>` · 링크에 · 높이는 임베드와 같은 범위(정본 §3.4 [보강 PD-1] ③)
      if (block.type === PDF_TYPE) {
        issues.push(...validatePdfProperties(block.properties, `${p}.properties`))
      }
      // 페이지 링크(LB-1) — 대상은 uuid(정본 §3.4 [보강 LB-1])
      if (block.type === LINK_TO_PAGE_TYPE) {
        issues.push(...validateLinkToPageProperties(block.properties, `${p}.properties`))
      }
      // 북마크(F-3) — 주소는 화면의 `<a href>` 에 그대로 들어간다(정본 §3.4 [보강 F-3] ④)
      if (block.type === BOOKMARK_TYPE) {
        issues.push(...validateBookmarkProperties(block.properties, `${p}.properties`))
      }
      // 임베드(EM-1) — 주소는 iframe 주소를 만드는 입력이다(정본 §3.4 [보강 EM-1] ①)
      if (block.type === EMBED_TYPE) {
        issues.push(...validateEmbedProperties(block.properties, `${p}.properties`))
      }
      // 코드 블록의 언어 · 캡션(8a-1) — 같은 까닭(API 로 직접 저장하는 경로).
      if (block.type === CALLOUT_TYPE) {
        issues.push(...validateCalloutProperties(block.properties, `${p}.properties`))
      }
      if (block.type === CODE_TYPE) {
        issues.push(...validateCodeProperties(block.properties, `${p}.properties`))
      }
      // AI 블록(AI-5) — 종류 · 지시 · 해시의 모양(`block/ai-block.ts`)
      if (block.type === AI_BLOCK_TYPE) {
        issues.push(...validateAiBlockProperties(block.properties, `${p}.properties`))
      }
      // 속성은 행(jsonb)에 쓰려고 JSON 으로 옮긴다 — 읽기(정규화)가 잘라 낼 만큼 깊은 값은 받지 않는다(8a-2 · `json-safe.ts`).
      for (const [key, value] of [['properties', block.properties], ['format', block.format]] as const) {
        if (exceedsJsonDepth(value)) issues.push({ path: `${p}.${key}`, message: `${MAX_JSON_DEPTH}단계보다 깊습니다` })
      }

      const children = block.children ?? []
      if (children.length > 0) {
        if (isRefType(block.type)) {
          issues.push({
            path: `${p}.children`,
            message:
              block.type === PAGE_TYPE
                ? '자식 페이지의 본문은 그 페이지의 문서에 속합니다. 여기에 넣으면 두 문서가 같은 블록을 소유합니다.'
                : '인라인 데이터베이스의 내용은 그 데이터베이스의 것입니다. 본문에서는 자식을 가질 수 없습니다.',
          })
          return
        }
        // 제목은 토글 제목(`is_toggleable`)일 때만 자식을 갖는다(TH-1)
        if (known && !acceptsChildren(block.type, block.properties)) {
          issues.push({
            path: `${p}.children`,
            message: `${block.type} 은 자식 블록을 가질 수 없습니다`,
          })
          return
        }
        const own = known ? specOf(block.type).excludedDescendantTypes : undefined
        walk(children, `${p}.children`, depth + 1, known ? block.type : null, own === undefined ? excluded : new Set([...excluded, ...own]))
      }
    })
  }

  if (!Array.isArray(doc?.blocks)) {
    return [{ path: 'blocks', message: '배열이어야 합니다' }]
  }
  walk(doc.blocks, 'blocks', 1, null)
  return issues
}

// ── DB 행 → 문서 ──────────────────────────────────────────────────────

/** 프로젝터가 읽고 쓰는 행의 모양. `block` 테이블의 부분집합이다. */
export type BodyRow = {
  readonly id: string
  readonly type: string
  readonly parent_id: string
  readonly order_key: string
  readonly properties: Record<string, unknown> | null
  readonly format: Record<string, unknown> | null
}

/**
 * 평평한 행 목록을 중첩 문서로 만든다.
 *
 * 정렬은 B7 이 정한 `order_key, id` 다. DB 에서 이미 그 순서로 읽어 오지만
 * 여기서 한 번 더 정렬한다 — 이 함수는 순수 함수여야 테스트할 수 있고,
 * 호출자가 정렬을 빠뜨린 경우를 조용히 넘기면 순서 버그가 여기서 새 나간다.
 *
 * `pageId` 의 직접 자식부터 시작한다. `type='page'` 자식은 **참조 노드**로
 * 문서에 들어가지만 그 자손은 따라가지 않는다(그건 그 페이지의 문서다).
 */
export function rowsToDoc(pageId: string, rows: readonly BodyRow[]): EditorDoc {
  const byParent = new Map<string, BodyRow[]>()
  for (const row of rows) {
    const list = byParent.get(row.parent_id)
    if (list) list.push(row)
    else byParent.set(row.parent_id, [row])
  }
  for (const list of byParent.values()) {
    list.sort((a, b) =>
      a.order_key < b.order_key ? -1
      : a.order_key > b.order_key ? 1
      : a.id < b.id ? -1
      : a.id > b.id ? 1
      : 0,
    )
  }

  const build = (parentId: string): EditorBlock[] =>
    (byParent.get(parentId) ?? []).map((row) => {
      const { title, ...rest } = (row.properties ?? {}) as Record<string, unknown>
      const type = (isKnownBlockType(row.type) ? row.type : UNSUPPORTED_TYPE) as BlockType

      return {
        id: row.id,
        type,
        // 하위 페이지 참조는 제목을 싣지 않는다 — 그 페이지의 제목이고 보려면 그 페이지를 볼 권한이 있어야 한다. 부모 본문을 읽는
        // 사람이 하위 페이지를 볼 수 있다는 보장이 없다(HANDOFF §3.2-22). 화면은 `loadPageBody` 의 `pageRefTitles` 를 쓴다.
        title: !isRefType(type) && Array.isArray(title) ? (title as RichTextRun[]) : [],
        properties: rest,
        // 하위 페이지 참조는 그 페이지 행의 모습(아이콘 · 8c-1)도 싣지 않는다 — 제목과 같은 까닭이다. 본문의 규칙(`normalizeFormat`)으로
        // 거른다(편집기 · Y.Doc 으로 가는 길도 같은 함수가 한 번 더 거른다 — `contentNodeFor`).
        // 인라인 데이터베이스 참조(I-1)도 같다 — 이름 · 아이콘은 그 데이터베이스의 것이다.
        format: (isRefType(type) ? normalizeFormat(type, row.format) : (row.format ?? {})) as BlockFormat,
        // 자식 페이지 · 인라인 데이터베이스의 내용은 따라가지 않는다.
        children: isRefType(type) ? [] : build(row.id),
      }
    })

  return { blocks: build(pageId) }
}

// ── 문서 → DB 행 ──────────────────────────────────────────────────────

export type ProjectedBlock = {
  readonly id: string
  readonly type: BlockType
  readonly parentId: string
  readonly orderKey: string
  readonly ancestorPath: readonly string[]
  readonly properties: Record<string, unknown>
  readonly format: BlockFormat
  /** 트리 순서상 몇 번째인가. 쓰기 순서를 결정론적으로 만든다. */
  readonly position: number
}

export type Projection = {
  readonly blocks: readonly ProjectedBlock[]
  /** 문서에 나타난 `type='page'` 참조 노드들. 프로젝터는 순서만 건드린다. */
  readonly pageRefIds: readonly string[]
}

/**
 * 모르는 타입의 블록을 `unsupported` 로 감싼다 — 원본 타입과 페이로드를 보존한다(F-01-02).
 *
 * 투영(`projectDocument`)이 행으로 옮길 때 쓰는 **같은 함수**(`wrapUnsupported`)다. CRDT 4b 부터 받은 문서는 ProseMirror 를
 * 거쳐 Y.Doc 에 들어가는데, `docToPm` 은 모르는 타입을 `unsupported` 노드로 만들며 원래 타입 이름을 담을 곳이 없다 —
 * 옮기기 **전에** 감싸야 잃지 않는다(`save-page-body.db.test.ts` 의 모르는 타입 왕복이 잡았다).
 */
export function wrapUnknownTypes(doc: EditorDoc): EditorDoc {
  const wrap = (blocks: readonly EditorBlock[]): EditorBlock[] =>
    blocks.map((block) => {
      const children = block.children === undefined ? undefined : wrap(block.children)
      const withChildren = children === undefined ? block : { ...block, children }
      const wrapped = wrapUnsupported(block.type, block.properties, block.format)
      if (wrapped === null) return withChildren
      return { ...withChildren, type: wrapped.type as BlockType, properties: { ...wrapped.properties } }
    })
  return { blocks: wrap(doc.blocks) }
}

/**
 * 형제 n개의 `order_key`.
 *
 * `orderKeysBetween(null, null, n)` 은 **결정론적**이다 — 같은 n 이면 항상
 * 같은 배열(a0, a1, …)이 나온다. 그래서 `order_key` 가 문서 위치의 순수 함수가
 * 되고, 판결 X-1 의 "파생"이 문자 그대로 성립한다.
 *
 * 부수효과 하나가 공짜로 따라온다: **문서가 안 바뀌면 키도 안 바뀌므로
 * 저장이 UPDATE 0건이다.** 매번 전체를 다시 쓰는 프로젝터의 쓰기 증폭
 * (마스터 문서 §9-Q1)이 "실제로 순서가 바뀐 형제 그룹"으로 한정된다.
 */
function siblingKeys(count: number): string[] {
  return orderKeysBetween(null, null, count)
}

/**
 * 문서를 `block` 행으로 투영한다. **프로젝터의 순수 부분.**
 *
 * 모르는 타입은 `wrapUnsupported()` 로 감싼다 — 원본 타입과 페이로드를 통째로
 * 보존해야 라운드트립 손실이 없다(F-01-02).
 *
 * @param pageId 이 문서를 소유한 페이지. 최상위 블록들의 `parent_id`.
 * @param pageAncestorPath 페이지 자신의 `ancestor_path`. 본문 블록의 경로는
 *   여기에 페이지 id 를 이어 시작한다 [X-7].
 */
export function projectDocument(
  pageId: string,
  pageAncestorPath: readonly string[],
  doc: EditorDoc,
): Projection {
  const blocks: ProjectedBlock[] = []
  const pageRefIds: string[] = []
  let position = 0

  const walk = (
    siblings: readonly EditorBlock[],
    parentId: string,
    ancestorPath: readonly string[],
  ): void => {
    const keys = siblingKeys(siblings.length)

    siblings.forEach((block, i) => {
      const wrapped = wrapUnsupported(block.type, block.properties, block.format)
      const type = (wrapped?.type ?? block.type) as BlockType

      const properties: Record<string, unknown> = wrapped
        ? { ...wrapped.properties }
        : { ...(block.properties ?? {}) }

      // title 은 properties 안에 산다(정본 §3.4). 계약 정규형으로 넣는다.
      if (specOf(type).hasRichText) {
        properties.title = canonicalizeRuns(block.title ?? [])
      } else {
        delete properties.title
      }
      // 표의 셀(Phase 2 1d)도 같은 정규형으로 — 셀마다 런 배열이다.
      if (type === TABLE_ROW_TYPE && Array.isArray(properties[TABLE_CELLS_KEY])) {
        properties[TABLE_CELLS_KEY] = (properties[TABLE_CELLS_KEY] as RichTextRun[][]).map((cell) => canonicalizeRuns(cell))
      }

      const projected: ProjectedBlock = {
        id: block.id,
        type,
        parentId,
        orderKey: keys[i],
        ancestorPath,
        properties,
        format: normalizeFormat(type, block.format),
        position: position++,
      }
      blocks.push(projected)

      if (isRefType(type)) {
        if (type === PAGE_TYPE) pageRefIds.push(block.id)
        return // 자식 페이지의 본문 · 인라인 데이터베이스의 내용은 이 문서의 것이 아니다(I-1)
      }

      const children = block.children ?? []
      if (children.length > 0) {
        walk(children, block.id, [...ancestorPath, block.id])
      }
    })
  }

  walk(doc.blocks, pageId, [...pageAncestorPath, pageId])
  return { blocks, pageRefIds }
}
