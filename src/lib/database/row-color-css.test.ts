/**
 * 조건부 색의 칠 — CSS 를 읽어 잰다 (RC-1 · 정본 §3.6 [보강 RC-1])
 *
 *   ① `globals.css` 의 `--paint` 9색(밝게 · 어둡게)은 블록 배경 9색(`editor.css`)과 같은 값이다 — 새 색을 만들지 않는다
 *   ② 색 위의 흐린 글(neutral 400 · 500 을 바꿔 끼운 값)은 9색 모두에서 4.5:1 이상 · 기본 글자도
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { ROW_COLOR_VALUES } from './row-color-rules.ts'

const css = (file: string) => readFileSync(new URL(`../../app/${file}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const globals = css('globals.css')
const editor = css('editor.css')

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((v) => v / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

const paint = (color: string) => {
  const found = new RegExp(
    `\\[data-row-color='${color}'\\], \\[data-cell-color='${color}'\\] \\{ --paint: (#[0-9a-f]{6}); @variant dark \\{ --paint: (#[0-9a-f]{6}); \\} \\}`,
  ).exec(globals)
  assert.ok(found, `${color} 의 --paint`)
  return { light: found[1], dark: found[2] }
}

/** editor.css 의 `[data-color='…'] { background: … }` — 밝은 것이 앞 · 어두운 것이 뒤. */
const blockBackgrounds = (color: string) =>
  [...editor.matchAll(new RegExp(`\\[data-color='${color}'\\]\\s*\\{ background: (#[0-9a-f]{6}); \\}`, 'g'))].map((m) => m[1])

test('칠하는 색은 블록 배경 9색과 같다', () => {
  for (const color of ROW_COLOR_VALUES) {
    const { light, dark } = paint(color)
    assert.deepEqual(blockBackgrounds(color), [light, dark], color)
  }
})

test('색 위의 흐린 글 · 본문 글은 4.5:1 이상', () => {
  const muted = /\[data-row-color\], td\[data-cell-color\] \{\s*--color-neutral-400: (#[0-9a-f]{6});\s*--color-neutral-500: (#[0-9a-f]{6});\s*@variant dark \{\s*--color-neutral-400: (#[0-9a-f]{6});\s*--color-neutral-500: (#[0-9a-f]{6});/.exec(
    globals,
  )
  assert.ok(muted)
  const [, l4, l5, d4, d5] = muted
  for (const color of ROW_COLOR_VALUES) {
    const { light, dark } = paint(color)
    for (const [text, bg] of [[l4, light], [l5, light], [d4, dark], [d5, dark], ['#373530', light], ['#f0efed', dark]]) {
      assert.ok(contrast(text, bg) >= 4.5, `${color} ${text} on ${bg}: ${contrast(text, bg).toFixed(2)}`)
    }
  }
})

test('카드 · 막대의 배지 글(neutral 600 · 어두운 화면 300)도 9색 위에서 4.5:1 이상 (RC-2)', () => {
  // 덮어쓰지 않는 값 — 팔레트의 것(맨 앞 선언이 기본 테마)
  const palette = (step: number) => {
    const found = new RegExp(`--color-neutral-${step}: (#[0-9a-f]{6});`).exec(globals)
    assert.ok(found, `neutral-${step}`)
    return found[1]
  }
  for (const color of ROW_COLOR_VALUES) {
    const { light, dark } = paint(color)
    for (const [text, bg] of [[palette(600), light], [palette(300), dark]]) {
      assert.ok(contrast(text, bg) >= 4.5, `${color} ${text} on ${bg}: ${contrast(text, bg).toFixed(2)}`)
    }
  }
})
