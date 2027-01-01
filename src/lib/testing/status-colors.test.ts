// 오류 · 주의 글의 색은 `text-danger` · `text-warning` 한 쌍이다(HC-14) — 자리마다 적으면 어두운 테마의 짝을 빠뜨린다(284 줄 중 절반이 그랬다).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'

import { contrast, declarations } from './css-colors.ts'

const SRC = resolve(import.meta.dirname, '../..')
const LIGHT = ['#ffffff', '#fbfaf9']
/** 어두운 바탕 — 페이지 · 메뉴(팝오버). */
const DARK = ['#191919', '#252525']

test('오류 · 주의 글은 네 세트 모두 바탕과 대비가 선다 — 표준 4.5 : 1 · 고대비는 메뉴 밖에서 6 : 1', () => {
  const globals = declarations('globals.css')
  const sets: readonly [path: string, backgrounds: readonly string[], least: number][] = [
    [':root', LIGHT, 4.5],
    [':root > @variant dark', DARK, 4.5],
    [':root > @variant contrast-high', LIGHT, 6],
    [':root > @variant contrast-high > @variant dark', DARK, 6],
  ]
  for (const [path, backgrounds, least] of sets) {
    for (const prop of ['--danger', '--warning']) {
      const color = globals.find((d) => d.path === path && d.prop === prop)?.value ?? ''
      assert.match(color, /^#[0-9a-f]{6}$/, `${path} 에 ${prop} 이 있다`)
      for (const background of backgrounds) assert.ok(contrast(color, background) >= least, `${path} ${prop} ${color} / ${background} = ${contrast(color, background).toFixed(2)}`)
    }
  }
})

test('제품 코드는 그 색을 자리마다 적지 않는다', () => {
  const found: string[] = []
  for (const entry of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    const path = entry.replaceAll('\\', '/')
    if (!/\.tsx?$/.test(path) || /\.test\.tsx?$/.test(path)) continue
    readFileSync(resolve(SRC, entry), 'utf8')
      .split('\n')
      .forEach((line, index) => {
        if (/\btext-(?:red-600|amber-[67]00)\b/.test(line)) found.push(`src/${path}:${index + 1}`)
      })
  }
  assert.deepEqual(found, [], '`text-danger` · `text-warning` 을 쓴다(값은 `globals.css`)')
})
