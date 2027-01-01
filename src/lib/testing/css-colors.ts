/**
 * CSS 파일의 색을 읽어 대비를 재는 시험 도우미 (HC-14)
 *
 * 색은 CSS 에 산다(`app/globals.css` · `editor.css` · `p/public.css`) — 시험이 그 파일을 읽어 잰다.
 */

import { readFileSync } from 'node:fs'

export type Declaration = { readonly path: string; readonly prop: string; readonly value: string }

/** 선언마다 감싼 머리(선택자 · `@variant …`)를 ` > ` 로 이어 붙여 모은다. 주석은 지운다. `file` 은 `src/app/` 밑. */
export function declarations(file: string): Declaration[] {
  const text = readFileSync(new URL(`../../app/${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const out: Declaration[] = []
  const stack: string[] = []
  let buf = ''
  for (const ch of text) {
    if (ch === '{') {
      stack.push(buf.trim().replace(/\s+/g, ' '))
      buf = ''
    } else if (ch === ';' || ch === '}') {
      const m = /^([\w-]+)\s*:\s*([\s\S]+)$/.exec(buf.trim())
      if (m) out.push({ path: stack.join(' > '), prop: m[1]!, value: m[2]!.trim() })
      buf = ''
      if (ch === '}') stack.pop()
    } else {
      buf += ch
    }
  }
  return out
}

/** 색의 세 값(0 ~ 255) — `#rrggbb` · `rgb(r, g, b)`. 모르는 표기는 던진다(조용히 검정으로 치지 않게). */
function channels(color: string): readonly number[] {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  if (hex !== null) return hex.slice(1).map((v) => Number.parseInt(v, 16))
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)
  if (rgb !== null) return rgb.slice(1).map(Number)
  throw new Error(`읽을 수 없는 색: ${color}`)
}

/** WCAG 2 의 상대 휘도. */
function luminance(color: string): number {
  const [r, g, b] = channels(color).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** 두 색의 대비 — 1 ~ 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
