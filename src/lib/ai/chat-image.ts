/**
 * 채팅에 붙인 그림 — 확장자 · 내용 · 움직임 · 크기 가르기 (FI-3 · F-10-16 범위 A · 순수 · 서버 · 새 의존성 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] ① ② ⑨ · [FI-3]
 *
 *   · 그림인지는 **마지막 확장자**로 먼저 가른다(png · jpg · jpeg · jpe · jfif · gif · webp · 받지 않는 svg · svgz) — 아니면 글 파일의 길
 *     (`file-extract.ts`)이다. 형식은 **내용의 머리**로 정한다(`sniffImageMime` — 블록 파일 · 프로필 사진과 같은 함수 · 확장자도 브라우저가 말한
 *     MIME 도 믿지 않는다). 그림 확장자끼리 다른 것(JPEG 를 `.png` 로)은 내용의 형식으로 받는다 — 흔하고 해가 없다.
 *   · SVG 는 받지 않는다(`svg_image`) — 글로 된 그림이라 스크립트 · 외부 참조(XXE)를 품을 수 있고 모델이 받는 래스터가 아니다. 그림 확장자에
 *     SVG 의 글이 들었어도 같은 까닭이다. 그림 확장자에 다른 내용이면 `content_mismatch`.
 *   · **움직이는 그림은 받지 않는다**(`animated_image`) — GIF 의 장면이 둘 이상 · WebP 의 VP8X 움직임 표지 · PNG 의 `acTL`(APNG). 공급자는
 *     움직이지 않는 그림만 받거나(OpenAI 호환 — "non-animated GIF") 첫 장면만 본다 — 모델이 움직임을 본 것처럼 답하지 않게 한다.
 *   · 바이트 상한 `CHAT_IMAGE_MAX_BYTES`(2.5 MiB · `image_too_large`) — 줄이지 않는다(그림을 다루는 의존성이 없다 · 사람이 줄여 다시 올린다).
 *   · 머리는 맞는데 짜임이 끊겼으면(PNG 의 첫 조각이 IHDR 가 아니다 · IDAT 전에 끝난다 · GIF 의 장면이 없다 · WebP 의 조각을 모른다) `corrupt`.
 *   · 던지지 않는다 — 실패는 까닭으로 돌려준다. 그림을 그리거나 풀지 않는다(서버는 바이트를 그대로 둔다 · 보는 것은 브라우저와 공급자다).
 */

import { sniffImageMime, type AllowedMime } from '../file/limits.ts'
import { CHAT_IMAGE_MAX_BYTES, type ChatImageFormat } from './chat-shared.ts'

export type ChatImageFailure = 'svg_image' | 'image_too_large' | 'content_mismatch' | 'animated_image' | 'corrupt'
export type ChatImageCheck = { readonly ok: true; readonly format: ChatImageFormat } | { readonly ok: false; readonly reason: ChatImageFailure }

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'gif', 'webp'])
const SVG_EXTENSIONS: ReadonlySet<string> = new Set(['svg', 'svgz'])

/** 이름의 마지막 확장자가 그림인가 — `image`(받는 넷의 확장자) · `svg`(받지 않는다) · null(그림이 아니다 — 글 파일의 길). */
export function chatImageKindOf(name: string): 'image' | 'svg' | null {
  const dot = name.lastIndexOf('.')
  if (dot === -1) return null
  const ext = name.slice(dot + 1).trim().toLowerCase()
  return IMAGE_EXTENSIONS.has(ext) ? 'image' : SVG_EXTENSIONS.has(ext) ? 'svg' : null
}

const FORMAT_OF: Readonly<Record<AllowedMime, ChatImageFormat>> = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** SVG 의 글인가 — 앞 1,024바이트(BOM · 공백 · XML 선언 · 주석 다음)에 `<svg` 가 있다. 까닭을 고르는 데만 쓴다(받지 않는 것은 같다). */
export function looksLikeSvg(bytes: Uint8Array): boolean {
  const head = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 1024)).replace(/^﻿/, '').trimStart().toLowerCase()
  return head.startsWith('<svg') || ((head.startsWith('<?xml') || head.startsWith('<!--') || head.startsWith('<!doctype')) && head.includes('<svg'))
}

const u32 = (b: Uint8Array, at: number): number => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0
const ascii = (b: Uint8Array, at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n))

/** PNG — 조각을 IDAT 까지 걷는다. `acTL` 이 있으면 움직인다(APNG). 첫 조각이 IHDR 가 아니거나 IDAT 전에 끝나면 손상. */
function pngMotion(b: Uint8Array): 'still' | 'animated' | 'corrupt' {
  let p = 8
  for (let first = true; p + 8 <= b.length; first = false) {
    const length = u32(b, p)
    const type = ascii(b, p + 4, 4)
    if (first && type !== 'IHDR') return 'corrupt'
    if (type === 'acTL') return 'animated'
    if (type === 'IDAT') return 'still'
    if (type === 'IEND') return 'corrupt'
    p += 12 + length
  }
  return 'corrupt'
}

/** GIF 의 하위 블록들을 건넌다 — 끝(0) 다음 자리 · 넘치면 -1. */
function skipGifSubBlocks(b: Uint8Array, at: number): number {
  let p = at
  while (p < b.length) {
    const n = b[p]!
    p += 1
    if (n === 0) return p
    p += n
  }
  return -1
}

/** GIF — 그림 서술자(0x2C)를 센다(둘째에서 멈춘다). 하나도 없으면 손상 · 끝 표지 없이 끝나도 센 데까지(흔하다). */
function gifMotion(b: Uint8Array): 'still' | 'animated' | 'corrupt' {
  if (b.length < 13) return 'corrupt'
  let p = 13
  const screen = b[10]!
  if (screen & 0x80) p += 3 * (1 << ((screen & 0x07) + 1))
  let frames = 0
  while (p < b.length) {
    const block = b[p]!
    if (block === 0x3b) break
    if (block === 0x21) {
      p = skipGifSubBlocks(b, p + 2)
    } else if (block === 0x2c) {
      frames += 1
      if (frames > 1) return 'animated'
      if (p + 10 > b.length) return 'corrupt'
      const local = b[p + 9]!
      p += 10
      if (local & 0x80) p += 3 * (1 << ((local & 0x07) + 1))
      p = skipGifSubBlocks(b, p + 1)
    } else return 'corrupt'
    if (p < 0) break
  }
  return frames === 0 ? 'corrupt' : 'still'
}

/** WebP — 첫 조각이 VP8 · VP8L 이면 멈춘 그림 · VP8X 면 표지의 움직임 비트(0x02). 그 밖은 손상. */
function webpMotion(b: Uint8Array): 'still' | 'animated' | 'corrupt' {
  if (b.length < 16) return 'corrupt'
  const chunk = ascii(b, 12, 4)
  if (chunk === 'VP8 ' || chunk === 'VP8L') return 'still'
  if (chunk === 'VP8X') return b.length < 21 ? 'corrupt' : b[20]! & 0x02 ? 'animated' : 'still'
  return 'corrupt'
}

/**
 * 붙일 그림을 가른다(FI-3) — SVG(이름 · 글) `svg_image` → 2.5 MiB 초과 `image_too_large` → 받는 넷의 머리가 아니다 `content_mismatch` → 움직인다
 * `animated_image` · 짜임이 끊겼다 `corrupt`. 이름이 그림의 확장자가 아니어도 내용이 그림이면 그 형식이다(부르는 쪽이 `chatImageKindOf` 로
 * 먼저 갈랐다 — 글 파일의 길에서는 그림의 머리가 `content_mismatch` 다).
 */
export function checkChatImage(name: string, bytes: Uint8Array): ChatImageCheck {
  if (chatImageKindOf(name) === 'svg') return { ok: false, reason: 'svg_image' }
  if (bytes.byteLength > CHAT_IMAGE_MAX_BYTES) return { ok: false, reason: 'image_too_large' }
  const mime = sniffImageMime(bytes)
  if (mime === null) return { ok: false, reason: looksLikeSvg(bytes) ? 'svg_image' : 'content_mismatch' }
  const format = FORMAT_OF[mime]
  const motion = format === 'png' ? pngMotion(bytes) : format === 'gif' ? gifMotion(bytes) : format === 'webp' ? webpMotion(bytes) : 'still'
  if (motion === 'animated') return { ok: false, reason: 'animated_image' }
  if (motion === 'corrupt') return { ok: false, reason: 'corrupt' }
  return { ok: true, format }
}
