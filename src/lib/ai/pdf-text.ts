/**
 * PDF 의 글 층 읽기 — 쪽 차례의 쪽마다 글 (FI-2 · F-10-16 범위 A · **서버 전용**)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] ⑧ ⑨ · [FI-2]
 *
 * 파서는 `unpdf`(MIT · npm 의존성 없음)가 묶어 낸 pdf.js(Apache-2.0 · 6.5.438 — CVE-2024-4367 을 고친 4.2.67 보다 새것 · 함께 묶인 그림
 * 디코더는 BSD)다. **이 모듈만 그것을 부른다.** `next.config.ts` 의 `serverExternalPackages` 로 서버 번들에도 싣지 않고 Node 가 그대로
 * 읽는다(단위 시험과 같은 길) · 화면 JS 에는 닿지 않는다(`client-bundle.test.ts` 가 이 파일을 서버 전용으로 지킨다).
 *
 *   · 보안 — 6.x 의 pdf.js 에는 글꼴을 `eval` 로 만드는 길이 없다(`isEvalSupported` 옵션째 없어졌다 · 시험이 묶인 빌드에 `new Function` ·
 *     `eval(` 이 없는 것과 판 번호를 본다). 워커는 같은 프로세스 안의 것(묶인 빌드의 가짜 워커 — 내려받지 않는다). 글꼴 · CMap · 그림
 *     디코더(wasm)의 주소를 주지 않는다 — 네트워크도 파일도 읽지 않는다(시스템 글꼴 · FontFace · wasm 끔). 그리지 않는다(canvas 없음).
 *     CMap 을 읽지 않으므로 미리 정한 CMap(예: `UniKS-UCS2-H`)에만 기대는 옛 PDF 의 글은 빠질 수 있다 — 그러면 글이 없다고 거부된다.
 *   · 쪽 차례로 `maxPages` 쪽까지 읽는다 · 쪽마다 `onPage` 가 false 를 돌려주면(모은 글이 넘쳤다) 거기서 멈춘다.
 *   · 시간 — 문서 열기부터 `timeoutMs` 를 넘으면 문서를 닫고 `timeout`(쪽 사이에서도 본다 · 0 이면 늘 `timeout`).
 *   · 실패 — 빈 암호로 열리지 않는다(PasswordException) `encrypted` · 그 밖에 읽지 못한다 `corrupt` · 시간 `timeout`. 던지지 않는다.
 */

import { getResolvedPDFJS } from 'unpdf'

export type PdfReadFailure = 'encrypted' | 'corrupt' | 'timeout'

export type PdfRead =
  | {
      readonly ok: true
      /** 문서의 쪽 수. */
      readonly totalPages: number
      /** 읽은 쪽 수(`maxPages` · `onPage` 가 멈추게 한 곳까지). */
      readonly readPages: number
    }
  | { readonly ok: false; readonly reason: PdfReadFailure }

export type PdfReadLimits = {
  readonly maxPages: number
  readonly timeoutMs: number
  /** 쪽 하나의 글(줄 끝은 `\n`) — 더 읽으려면 true. */
  readonly onPage: (text: string, pageNumber: number) => boolean
}

/** pdf.js 문서 열기 옵션 — 아무것도 내려받거나 읽지 않고 그리지 않는다(위 머리말). */
const SAFE_OPTIONS = {
  useSystemFonts: false,
  disableFontFace: true,
  useWasm: false,
  useWorkerFetch: false,
  isOffscreenCanvasSupported: false,
  isImageDecoderSupported: false,
  enableXfa: false,
  stopAtErrors: false,
  // 0 = 오류만(pdf.js 의 VerbosityLevel.ERRORS) — 손상된 파일의 경고를 서버 기록에 쏟지 않는다
  verbosity: 0,
  cMapUrl: undefined,
  standardFontDataUrl: undefined,
  wasmUrl: undefined,
  iccUrl: undefined,
} as const

type TextItemLike = { readonly str?: unknown; readonly hasEOL?: unknown }

/** 쪽의 글 조각 → 글(조각 그대로 잇고 줄 끝에서 줄을 바꾼다). */
const pageTextOf = (items: readonly TextItemLike[]): string =>
  items.map((item) => (typeof item.str === 'string' ? item.str : '') + (item.hasEOL === true ? '\n' : '')).join('')

/**
 * PDF 를 쪽 차례로 읽는다(위 머리말). `bytes` 는 건드리지 않는다 — 새 `Uint8Array` 로 복사해 넘긴다(pdf.js 가 받은 버퍼를 떼어 가고 ·
 * `Buffer` 는 받지 않는다 · `Buffer.slice` 는 복사가 아니다).
 */
export async function readPdfPages(bytes: Uint8Array, limits: PdfReadLimits): Promise<PdfRead> {
  const deadline = Date.now() + Math.max(0, limits.timeoutMs)
  const pdfjs = await getResolvedPDFJS()
  let task: ReturnType<typeof pdfjs.getDocument>
  try {
    task = pdfjs.getDocument({ data: new Uint8Array(bytes), ...SAFE_OPTIONS })
  } catch {
    return { ok: false, reason: 'corrupt' }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), Math.max(0, deadline - Date.now()))
  })
  const run = (async (): Promise<PdfRead | 'timeout'> => {
    const doc = await task.promise
    const total = doc.numPages
    let read = 0
    while (read < Math.min(total, limits.maxPages)) {
      if (Date.now() >= deadline) return 'timeout'
      const page = await doc.getPage(read + 1)
      const content = await page.getTextContent()
      page.cleanup()
      read += 1
      if (!limits.onPage(pageTextOf(content.items as readonly TextItemLike[]), read)) break
    }
    return { ok: true, totalPages: total, readPages: read }
  })()
  // 시간이 먼저 끝나면 읽기는 문서를 닫을 때 실패한다 — 그 실패는 버린다
  run.catch(() => undefined)
  try {
    const result = await Promise.race([run, late])
    return result === 'timeout' ? { ok: false, reason: 'timeout' } : result
  } catch (error) {
    return { ok: false, reason: (error as { name?: unknown } | null)?.name === 'PasswordException' ? 'encrypted' : 'corrupt' }
  } finally {
    clearTimeout(timer)
    await task.destroy().catch(() => undefined)
  }
}
