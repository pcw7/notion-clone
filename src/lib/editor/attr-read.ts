/**
 * 노드 · 마크의 attr 을 읽는 안전한 길 — 남이 보낸 적대적 attr (AT-1 · F-05-01 · 정본 [보강 AT-1])
 *
 * 협업 참여자는 Y 요소의 attr 에 JSON 으로 나타낼 수 있는 무엇이든 쓴다(객체 · 배열 · 수 · null · 10만 자 글 ·
 * `{"toString": 1}`). 서버의 정규화 · 수선(8a-2)이 고쳐 쓰지만 **수선 update 가 닿기 전** 참여자의 화면은 그 값을 그대로 받는다.
 * 노드 뷰의 생성자 · `update` · `toDOM` · 플러그인의 장식 계산이 던지면 y-prosemirror 의 원격 적용이 도중에 끊겨 그 참여자의
 * 에디터는 새로고침 전까지 서버와 갈라진다(편집 권한자 한 명이 다른 모두의 화면을 죽이는 길).
 *
 * ⚠ `String(value)` 는 던진다 — `{"toString": 1}` 은 "Cannot convert object to primitive value". `value ?? ''` 도 객체를 거르지
 * 못한다. 타입을 보고 기본값을 준다. 템플릿 리터럴(`${value}`)도 같다.
 *
 * ⚠ `attrs` 에 `validate` 를 거는 것은 해법이 아니다 — y-prosemirror 는 원격 노드를 만들다 던지면 **그 Y 요소를 공유 문서에서 지운다**
 *   (받는 쪽마다 블록을 지우는 쓰기를 하게 된다). 읽는 쪽이 안전해야 한다.
 *
 * 이 파일은 DOM 도 ProseMirror 도 모른다 — 값만 본다(단위 시험이 DOM 없이 돈다).
 */

import { isPlainRecord } from '../contracts/json-safe.ts'

/** attr 을 가진 것 — 노드 · 마크. */
export type AttrSource = { readonly attrs: Readonly<Record<string, unknown>> }

/** 글 — 문자열일 때만. 아니면 `fallback`(수 · 불리언 · 객체 · 배열 · null 모두). */
export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

/** 유한한 수 — `NaN` · `Infinity` · 문자열은 `fallback`. */
export function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

/** 참 · 거짓 — 불리언일 때만(`"false"` 같은 글 · 1 은 `fallback`). */
export function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/** 배열 — 아니면 빈 배열(또는 `fallback`). 항목은 걸러지지 않는다(읽는 쪽이 항목마다 본다). */
export function asArray(value: unknown, fallback: readonly unknown[] = []): readonly unknown[] {
  return Array.isArray(value) ? value : fallback
}

/** 순수 객체 — 배열 · null · 수 · 글은 빈 객체. */
export function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return isPlainRecord(value) ? value : EMPTY
}

const EMPTY: Readonly<Record<string, unknown>> = Object.freeze({})

/** 노드(또는 마크)의 attr 하나를 글로. */
export function attrString(source: AttrSource, key: string, fallback = ''): string {
  return asString(source.attrs[key], fallback)
}

export function attrNumber(source: AttrSource, key: string, fallback = 0): number {
  return asNumber(source.attrs[key], fallback)
}

export function attrBoolean(source: AttrSource, key: string, fallback = false): boolean {
  return asBoolean(source.attrs[key], fallback)
}

export function attrArray(source: AttrSource, key: string, fallback: readonly unknown[] = []): readonly unknown[] {
  return asArray(source.attrs[key], fallback)
}

/** attr 하나를 순수 객체로 — `props` · `format` 처럼 객체여야 하는 칸. */
export function attrRecord(source: AttrSource, key: string): Readonly<Record<string, unknown>> {
  return asRecord(source.attrs[key])
}

/** 블록 컨테이너의 id — 글이 아니면 빈 문자열(빈 센티널 — 찍기 플러그인이 새 id 를 준다). */
export function blockIdOf(source: AttrSource): string {
  return attrString(source, 'blockId')
}
