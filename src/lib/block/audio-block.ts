/**
 * 오디오 블록 — F-01-15 P1 (AU-1 · 정본 §3.4 [보강 AU-1])
 *
 * 저장 모양은 **파일 · 비디오와 같다** — `properties.source`(`{type:'file', file_id}` · `{type:'external', url}` http/https) · `caption`. 폭 · 정렬은
 * 없다(플레이어가 줄 폭을 채운다) · 대체 텍스트도 없다. 이름은 블록에 적지 않는다 — 올린 파일은 `file` 행의 것이고 바깥 주소는 주소의 마지막
 * 조각이다(`fileDisplayName`).
 *
 * 순수 모듈이다 — 편집기 · 공개 화면 · 내보내기가 함께 읽는다.
 */

import { readImageSource, validateImageProperties, type ImageSource } from './image.ts'

export const AUDIO_TYPE = 'audio' as const

/** 오디오의 출처 — 이미지 · 파일 · 비디오와 같은 모양. 바깥 주소는 직접 파일 주소여야 재생된다(스포티파이 같은 것은 임베드다). */
export type AudioSource = ImageSource

export const readAudioSource: (properties: unknown) => AudioSource | null = readImageSource

/** Y.Doc 계약의 검증 — source(바깥 주소는 http · https 만) · caption(이미지와 같은 검사). */
export function validateAudioProperties(properties: unknown, path: string): { path: string; message: string }[] {
  return validateImageProperties(properties, path)
}
