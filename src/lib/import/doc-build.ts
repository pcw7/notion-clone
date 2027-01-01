/**
 * 가져온 글 → 우리 블록 — 변환기들이 함께 쓰는 조각 (F-09-12 · [보강 HI-1] · 순수 · DOM · DB 없음)
 *
 * 마크다운(`markdown.ts`)과 HTML(`html.ts`)이 같은 규칙으로 블록을 짓는다 — 돌려주는 꼴 · 잃은 것 세기 · 글 조각의 합치기와 상한 ·
 * 안전한 주소 · 코드 언어 이름 · 하위 페이지의 참조 · 이미지 블록. 브라우저(붙여넣기 · AI 답)도 마크다운 쪽으로 이것을 받는다 — 서버 전용
 * 의존성을 들이지 않는다.
 */

import { CODE_LANGUAGES, PLAIN_TEXT_LANGUAGE } from '../block/code.ts'
import { isSafeImageUrl } from '../block/image.ts'
import {
  DEFAULT_ANNOTATIONS,
  MAX_RICH_TEXT_RUNS,
  sameAnnotations,
  splitText,
  type Annotations,
  type RichTextRun,
} from '../contracts/rich-text.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'

export type ImportLosses = {
  /** 마크다운 안의 HTML 가운데 블록으로 옮길 수 없는 것(토글 · 콜아웃의 꼴이 아닌 것). */
  html: number
  /** HTML 파일의 끼워 넣은 화면 · 입력칸 — 하나도 없으면 칸이 없다([보강 HI-1]). */
  embeds?: number
  /** Word 문서의 주석 · 변경 내역 · 머리글과 바닥글 · 글상자 · 도형 · 수식([보강 WD-1]) — 없으면 칸이 없다. */
  comments?: number
  revisions?: number
  headers?: number
  textboxes?: number
  shapes?: number
  equations?: number
  /** 이미지 — 로컬 경로 · 글자 안의 이미지(외부 주소만 블록이 된다). */
  images: number
  /** 링크 — http · https · mailto 가 아닌 주소는 글자만 남겼다. */
  links: number
  /** 꾸밈 — 한 줄의 조각이 상한을 넘어 뒤쪽을 평문으로 합쳤다. */
  formatting: number
}

export const emptyImportLosses = (): ImportLosses => ({ html: 0, images: 0, links: 0, formatting: 0 })

export type ImportedDoc = {
  /** 글이 정한 제목 — 없으면 null(부르는 쪽이 파일 이름을 쓴다). */
  readonly title: string | null
  readonly doc: EditorDoc
  readonly losses: ImportLosses
  /** 본문에 참조 블록으로 세운 하위 페이지(문서 순서) — 부르는 쪽이 나머지 하위를 끝에 단다. */
  readonly pageRefs: readonly string[]
}

/** 상대 주소가 가리키는 페이지 — `child` 면 이 페이지의 직속 하위다. */
export type PageTarget = { readonly id: string; readonly child: boolean; readonly database?: true }

/**
 * 상대 주소를 푸는 쪽 — ZIP 가져오기(8m-2b)만 준다. 낱 파일 가져오기에는 상대 주소가 가리킬 것이 없다(잃은 링크 · 이미지로 센다).
 * http · https · mailto 는 묻지 않는다.
 */
export type ImportLinks = {
  /** 링크 → 페이지. `child` 면 한 줄짜리 링크 문단이 그 참조 블록이 된다. 모르면 null. */
  readonly page: (href: string) => PageTarget | null
  /** 이미지 → 올릴 파일의 id. 모르는 · 받지 않는 파일이면 null. */
  readonly image: (href: string) => string | null
}

export const SAFE_LINK = /^(https?:|mailto:)/i

/** 글자 하나의 덩이 → 글 조각들(2000자마다 쪼갠다). */
export function textRuns(content: string, marks: Partial<Annotations>, href: string | null): RichTextRun[] {
  const annotations: Annotations = { ...DEFAULT_ANNOTATIONS, ...marks }
  return splitText(content).map(
    (piece) => ({ type: 'text', annotations, plain_text: piece, href, text: { content: piece, link: href === null ? null : { url: href } } }) as RichTextRun,
  )
}

/** 이웃한 같은 꾸밈 · 같은 링크의 조각을 합치고, 상한을 넘으면 뒤쪽을 평문으로 합친다. */
export function compact(runs: readonly RichTextRun[], losses: ImportLosses): RichTextRun[] {
  const merged: RichTextRun[] = []
  for (const run of runs) {
    const last = merged[merged.length - 1]
    const content = run.text?.content ?? ''
    const lastContent = last?.text?.content ?? ''
    // 글자 조각끼리만 합친다 — 멘션(8m-2b)은 글자가 없어 합치면 사라진다.
    if (
      last !== undefined &&
      last.type === 'text' &&
      run.type === 'text' &&
      sameAnnotations(last.annotations, run.annotations) &&
      (last.text?.link?.url ?? null) === (run.text?.link?.url ?? null) &&
      lastContent.length + content.length <= 2000
    ) {
      const joined = lastContent + content
      merged[merged.length - 1] = { ...last, plain_text: joined, text: { content: joined, link: last.text?.link ?? null } } as RichTextRun
    } else {
      merged.push(run)
    }
  }
  if (merged.length <= MAX_RICH_TEXT_RUNS) return merged
  losses.formatting += 1
  // 뒤쪽은 평문으로 — 글이 사라지지 않게, 평문 조각이 들어갈 자리가 날 때까지 앞(꾸밈을 지키는 조각)을 줄인다
  let keep = MAX_RICH_TEXT_RUNS - 1
  for (;;) {
    const tail = textRuns(merged.slice(keep).map((r) => r.text?.content ?? r.plain_text).join(''), {}, null)
    if (keep + tail.length <= MAX_RICH_TEXT_RUNS || keep === 0) return [...merged.slice(0, keep), ...tail.slice(0, MAX_RICH_TEXT_RUNS - keep)]
    keep = Math.max(0, MAX_RICH_TEXT_RUNS - tail.length)
  }
}

export const newBlock = (type: EditorBlock['type'], title: RichTextRun[], extra: Partial<EditorBlock> = {}): EditorBlock => ({
  // 전역 crypto — 서버(가져오기)와 브라우저(AI 답 넣기 · AI-2) 둘 다에서 돈다
  id: globalThis.crypto.randomUUID(),
  type,
  title,
  ...extra,
})

/**
 * 울타리 · `language-…` 의 언어 → 저장하는 이름(`CODE_LANGUAGES` 의 id — 노션 API 의 이름). 정보 문자열 전체 → 첫 낱말 순으로 id · 별칭을 찾는다
 * (`ascii art` 처럼 공백이 든 이름이 있다). 모르는 언어는 평문(null) — 화면의 언어 고르개가 모르는 값을 들고 있지 않게.
 */
export function codeLanguageFromFence(info: string | undefined): string | null {
  const raw = (info ?? '').trim().toLowerCase()
  if (raw === '') return null
  const find = (name: string) => CODE_LANGUAGES.find((l) => l.id === name) ?? CODE_LANGUAGES.find((l) => l.aliases?.includes(name))
  const id = (find(raw) ?? find(raw.split(/\s+/)[0] ?? ''))?.id ?? null
  return id === PLAIN_TEXT_LANGUAGE ? null : id
}

/**
 * 한 줄짜리 링크가 직속 하위 페이지를 가리키면 그 하위의 참조 블록(블록 id 가 곧 하위 페이지의 id) — 하위마다 한 번만(`placed` 에 적는다).
 * 아니면 null(부르는 쪽이 멘션으로 둔다). 직속 하위가 데이터베이스면 데이터베이스 참조 블록이다(ZC-1).
 */
export function pageRefBlock(target: PageTarget, placed: string[]): EditorBlock | null {
  if (!target.child || placed.includes(target.id)) return null
  placed.push(target.id)
  return { id: target.id, type: target.database === true ? 'database' : 'page', title: [] }
}

/** 이미지 블록 — http · https 는 외부 이미지, 그 밖은 부르는 쪽이 올릴 파일의 id 를 줄 때만. 아니면 null(부르는 쪽이 센다). */
export function imageBlock(src: string, caption: RichTextRun[], links: ImportLinks | null): EditorBlock | null {
  const extra = caption.length > 0 ? { caption } : {}
  if (/^https?:\/\//i.test(src) && isSafeImageUrl(src)) return newBlock('image', [], { properties: { source: { type: 'external', url: src }, ...extra } })
  const fileId = links?.image(src) ?? null
  return fileId === null ? null : newBlock('image', [], { properties: { source: { type: 'file', file_id: fileId }, ...extra } })
}
