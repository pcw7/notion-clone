/**
 * Mermaid 그리기의 결과 — 워커 · 차례 · 화면이 함께 쓴다(MM-1 · DOM 없음 · mermaid 를 가져오지 않는다)
 */

export type MermaidTheme = 'default' | 'dark'

/** 코드 블록의 보기 — `format.code_view` 는 `'preview'`(그림만) · `'code'`(코드만)이고 나눠 보기(기본)는 키가 없다. */
export type CodeView = 'split' | 'preview' | 'code'

/** 보기의 이름 — 버튼 줄의 고르기와 블록 메뉴가 함께 쓴다. */
export const CODE_VIEWS: readonly (readonly [CodeView, string])[] = [
  ['split', '나눠 보기'],
  ['preview', '미리보기'],
  ['code', '코드'],
]

/** 저장된 보기 — 키가 없거나 모르는 값이면 나눠 보기. */
export function codeViewOf(format: unknown): CodeView {
  const value = typeof format === 'object' && format !== null ? (format as Record<string, unknown>).code_view : undefined
  return value === 'preview' || value === 'code' ? value : 'split'
}

export type MermaidFailure =
  /** 글을 읽지 못했다 — `line` 은 원문의 몇 번째 줄(1부터 · 모르면 null) · `detail` 은 라이브러리의 영어 전문. */
  | { readonly kind: 'syntax'; readonly line: number | null; readonly detail: string }
  /** 시간 · 크기의 상한을 넘었다. */
  | { readonly kind: 'too-big' }
  /** 그 밖 — 조각을 받지 못했다(오프라인 · 새 배포) · 라이브러리 안의 오류. 다음에 다시 해 본다. */
  | { readonly kind: 'failed' }

export type MermaidResult =
  | { readonly ok: true; readonly svg: string; readonly width: number; readonly height: number }
  | { readonly ok: false; readonly failure: MermaidFailure }

/** 던져진 것(`MermaidError` — `code` · `line`)을 가른다. */
export function failureOf(error: unknown): MermaidFailure {
  const { code, line, message } = (typeof error === 'object' && error !== null ? error : {}) as {
    code?: unknown
    line?: unknown
    message?: unknown
  }
  if (code === 'LIMIT') return { kind: 'too-big' }
  if (code !== 'SYNTAX' && code !== 'SEMANTIC' && code !== 'UNSUPPORTED_DIAGRAM') return { kind: 'failed' }
  return {
    kind: 'syntax',
    line: typeof line === 'number' && Number.isInteger(line) && line > 0 ? line : null,
    detail: typeof message === 'string' ? message : '',
  }
}

/** 화면에 보이는 한 줄. */
export function failureMessage(failure: MermaidFailure): string {
  if (failure.kind === 'too-big') return '도표가 너무 커서 그리지 못했습니다'
  if (failure.kind === 'failed') return '도표를 그리지 못했습니다'
  return failure.line === null ? '도표를 읽지 못했습니다' : `${failure.line}번째 줄에서 읽지 못했습니다`
}

/**
 * 뿌리 `<svg>` 에 원래 크기를 적는다 — 라이브러리는 `width="100%"` 를 주는데, `<img>` 안에서는 그러면 고유 크기가 없어 블록 너비만큼
 * 늘거나 300×150 이 된다. 크기를 적으면 CSS 의 `max-width: 100%` 로 줄기만 하고 늘지 않는다.
 */
export function sizeSvg(svg: string, width: number, height: number): string {
  return svg.replace(/^<svg\b[^>]*>/, (root) => root.replace(/\s(?:width|height)="[^"]*"/g, '').replace(/^<svg/, `<svg width="${width}" height="${height}"`))
}
