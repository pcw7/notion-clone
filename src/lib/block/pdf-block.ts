/**
 * PDF 블록 — F-01-15 P1 (PD-1 · 정본 §3.4 [보강 PD-1])
 *
 * 저장 모양은 **파일 · 비디오 · 오디오와 같다** — `properties.source`(`{type:'file', file_id}` · `{type:'external', url}` http/https) · `caption`. 여기에
 * 임베드와 같은 손잡이의 **높이**(`properties.height` · 정수 px · [보강 EM-3] 와 같은 범위 · 같은 검증)가 하나 더 있다. 폭 · 정렬은 없다. 이름은
 * 블록에 적지 않는다 — 올린 파일은 `file` 행의 것이고 바깥 주소는 주소의 마지막 조각이다(`fileDisplayName`).
 *
 * 순수 모듈이다 — 편집기 · 공개 화면 · 내보내기가 함께 읽는다.
 */

import { isEmbedHeight, MAX_EMBED_HEIGHT, MIN_EMBED_HEIGHT } from './embed-block.ts'
import { readImageSource, validateImageProperties, type ImageSource } from './image.ts'

export const PDF_TYPE = 'pdf' as const

/** PDF 의 출처 — 이미지 · 파일 · 비디오 · 오디오와 같은 모양. 바깥 주소는 **펼치지 않고 카드**로만 선다(정본 [보강 PD-1] ①). */
export type PdfSource = ImageSource

export const readPdfSource: (properties: unknown) => PdfSource | null = readImageSource

/** 틀의 기본 높이(px) — 노션처럼 넉넉히. 화면이 낮으면 화면 높이의 70% 로 줄인다(`pdfFrameHeight`). */
export const DEFAULT_PDF_HEIGHT = 600

/** 높이의 범위 — 임베드(`[보강 EM-3]`)와 같다. */
export const MIN_PDF_HEIGHT = MIN_EMBED_HEIGHT
export const MAX_PDF_HEIGHT = MAX_EMBED_HEIGHT

/** `properties.height` — 정한 값이 없거나 범위 밖이면 null(기본 높이). */
export function readPdfHeight(properties: unknown): number | null {
  const height = (properties as { height?: unknown } | null | undefined)?.height
  return isEmbedHeight(height) ? height : null
}

/** 범위 안의 정수로 맞춘다. */
export function clampPdfHeight(value: number): number {
  return Math.min(MAX_PDF_HEIGHT, Math.max(MIN_PDF_HEIGHT, Math.round(value)))
}

/** 높이를 쓴 properties — 모르는 키는 그대로. */
export function withPdfHeight(properties: Readonly<Record<string, unknown>> | null | undefined, height: number): Record<string, unknown> {
  return { ...(properties ?? {}), height: clampPdfHeight(height) }
}

/** 틀의 높이 — 저장한 값이 있으면 그대로 · 없으면 600px, 단 화면이 낮으면(`viewportHeight`) 그 70%(120px 아래로는 내리지 않는다). */
export function pdfFrameHeight(properties: unknown, viewportHeight: number): number {
  const saved = readPdfHeight(properties)
  if (saved !== null) return saved
  return clampPdfHeight(Math.min(DEFAULT_PDF_HEIGHT, viewportHeight * 0.7))
}

/** Y.Doc 계약의 검증 — source(바깥 주소는 http · https 만) · caption(이미지와 같은 검사) · height(있으면 범위 안의 정수). */
export function validatePdfProperties(properties: unknown, path: string): { path: string; message: string }[] {
  const issues = validateImageProperties(properties, path)
  const raw = (properties as { height?: unknown; caption?: unknown } | null | undefined) ?? {}
  if (raw.height !== undefined && !isEmbedHeight(raw.height)) {
    issues.push({ path: `${path}.height`, message: `${MIN_PDF_HEIGHT} 이상 ${MAX_PDF_HEIGHT} 이하의 정수여야 합니다` })
  }
  return issues
}
