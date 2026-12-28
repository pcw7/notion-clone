/**
 * e2e 의 원문을 읽는다 — 뼈대(`scripts/e2e-editor.mjs`) 하나와 절 파일(`scripts/e2e/sections/*.mjs`)들.
 *
 * 절마다 파일 하나이고, 도는 차례는 `scripts/e2e/order.json` 이 정한다(파일 이름의 목록). 뼈대 · 영향 기반 고르기 · 지키는 시험이 모두 여기서
 * 읽는다 — 저마다 폴더를 훑으면 차례나 빠진 파일을 다르게 본다.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const E2E_MAIN = 'scripts/e2e-editor.mjs'
export const E2E_ORDER = 'scripts/e2e/order.json'
export const E2E_SECTIONS = 'scripts/e2e/sections'

export interface E2eSource {
  /** 저장소 뿌리에서의 경로(`/` 로 잇는다) */
  readonly path: string
  readonly source: string
}

/** 도는 차례의 절 이름들(확장자 없이). */
export function e2eOrder(root: string): string[] {
  return JSON.parse(readFileSync(join(root, E2E_ORDER), 'utf8')) as string[]
}

/** 절 파일들 — 도는 차례대로. 줄바꿈은 `\n` 으로 편다. */
export function readE2eSections(root: string): E2eSource[] {
  return e2eOrder(root).map((name) => {
    const path = `${E2E_SECTIONS}/${name}.mjs`
    return { path, source: readFileSync(join(root, path), 'utf8').replaceAll('\r\n', '\n') }
  })
}

/** 폴더에 있는 절 파일의 이름들(확장자 없이 · 이름 차례) — 차례표와 견주는 데 쓴다. */
export function e2eSectionFiles(root: string): string[] {
  return readdirSync(join(root, E2E_SECTIONS)).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -'.mjs'.length)).sort()
}
