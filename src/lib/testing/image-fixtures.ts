/**
 * 시험용 그림 바이트 — PNG(진짜로 풀린다 · zlib) · APNG · JPEG 머리 · GIF(한 장면 · 여러 장면) · WebP(VP8 · VP8L · VP8X) · SVG (FI-3 · 시험 전용)
 *
 * 바이너리 픽스처 파일을 두지 않는다 — 시험마다 즉석에서 짓는다(`pdf-fixtures.ts` 와 같다). 서버는 그림을 풀지 않으므로 PNG 말고는 머리와
 * 짜임(조각 · 블록)만 맞춘다.
 */

import { crc32, deflateSync } from 'node:zlib'

const u32 = (n: number): Buffer => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n >>> 0)
  return b
}

const pngChunk = (type: string, data: Buffer): Buffer => {
  const head = Buffer.from(type, 'latin1')
  return Buffer.concat([u32(data.length), head, data, u32(crc32(Buffer.concat([head, data])))])
}

/**
 * 진짜 PNG(RGB · 8비트) — `width × height` 의 한 색. `padTo` 를 주면 IDAT 앞에 사사로운 조각(`zzZz` — 읽는 쪽이 건너뛴다)을 넣어 그 바이트에
 * 맞춘다(상한 시험) · `animated` 면 IHDR 다음에 `acTL`(APNG).
 */
export function pngBytes(options: { readonly width?: number; readonly height?: number; readonly rgb?: readonly [number, number, number]; readonly padTo?: number; readonly animated?: boolean } = {}): Uint8Array {
  const width = options.width ?? 2
  const height = options.height ?? 2
  const [r, g, b] = options.rgb ?? [220, 40, 40]
  const ihdr = Buffer.concat([u32(width), u32(height), Buffer.from([8, 2, 0, 0, 0])])
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [r, g, b]).flat())])
  const idat = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr)]
  if (options.animated === true) parts.push(pngChunk('acTL', Buffer.concat([u32(2), u32(0)])))
  const tail = [pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]
  const base = Buffer.concat([...parts, ...tail]).length
  if (options.padTo !== undefined && options.padTo > base + 12) parts.push(pngChunk('zzZz', Buffer.alloc(options.padTo - base - 12)))
  return new Uint8Array(Buffer.concat([...parts, ...tail]))
}

/** JPEG 의 머리(SOI · APP0 JFIF) + 채움 + EOI — 서버는 머리만 본다. */
export function jpegBytes(): Uint8Array {
  return new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0', 'latin1'), Buffer.alloc(32), Buffer.from([0xff, 0xd9])]))
}

/** GIF89a — 장면 `frames` 개(둘 이상이면 NETSCAPE 반복 확장과 장면마다 그래픽 제어 확장 · 0 이면 장면 없이 끝 표지만). */
export function gifBytes(frames = 1): Uint8Array {
  const screen = Buffer.concat([Buffer.from('GIF89a', 'latin1'), Buffer.from([2, 0, 2, 0, 0x80, 0, 0]), Buffer.from([0, 0, 0, 255, 255, 255])])
  const loop = frames > 1 ? Buffer.concat([Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0', 'latin1'), Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00])]) : Buffer.alloc(0)
  const frame = Buffer.concat([
    Buffer.from([0x21, 0xf9, 0x04, 0x00, 0x0a, 0x00, 0x00, 0x00]),
    Buffer.from([0x2c, 0, 0, 0, 0, 2, 0, 2, 0, 0x00]),
    Buffer.from([0x02, 0x02, 0x44, 0x01, 0x00]),
  ])
  return new Uint8Array(Buffer.concat([screen, loop, ...Array.from({ length: frames }, () => frame), Buffer.from([0x3b])]))
}

/** WebP — 첫 조각 `VP8 ` · `VP8L` · `VP8X`(`animated` 면 움직임 비트 0x02). */
export function webpBytes(kind: 'VP8 ' | 'VP8L' | 'VP8X' = 'VP8 ', animated = false): Uint8Array {
  const body = kind === 'VP8X' ? Buffer.concat([Buffer.from([animated ? 0x02 : 0x00, 0, 0, 0]), Buffer.alloc(6)]) : Buffer.alloc(10)
  const chunk = Buffer.concat([Buffer.from(kind, 'latin1'), Buffer.from([body.length, 0, 0, 0]), body])
  return new Uint8Array(Buffer.concat([Buffer.from('RIFF', 'latin1'), Buffer.from([4 + chunk.length, 0, 0, 0]), Buffer.from('WEBP', 'latin1'), chunk]))
}

/** SVG 의 글(스크립트를 품은 것 — 받지 않아야 한다). */
export const SVG_TEXT = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="10" height="10"/></svg>'
