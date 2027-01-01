import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DEFAULT_SECTION_PREFS,
  SECTION_KEYS,
  moveSection,
  readSectionPrefs,
  sectionNeighbor,
  sectionPrefsValue,
  setSectionFlag,
  sidebarSectionsCookie,
  type SectionKey,
  type SectionPrefs,
} from './sidebar-sections.ts'

const all = new Set<SectionKey>(SECTION_KEYS)

describe('구역 쿠키 읽기 · 쓰기 (SS-1)', () => {
  test('없거나 빈 값 · 터무니없이 긴 값은 기본', () => {
    for (const raw of [undefined, null, '', 'f'.repeat(65)]) assert.deepEqual(readSectionPrefs(raw), DEFAULT_SECTION_PREFS)
  })

  test('★ 차례 · 접힘 · 숨김을 읽고 다시 적으면 같은 값', () => {
    const prefs = readSectionPrefs('wfchtspr')
    assert.deepEqual(prefs.order, ['workspace', 'favorites', 'teamspaces', 'shared', 'private', 'recent'])
    assert.deepEqual(prefs.collapsed, ['favorites'])
    assert.deepEqual(prefs.hidden, ['favorites'])
    assert.equal(sectionPrefsValue(prefs), 'wfchtspr')
  })

  test('★ 모르는 이름표(와 그 표시) · 두 번 나온 구역은 버린다', () => {
    const prefs = readSectionPrefs('fzchtfhspwr')
    assert.deepEqual(prefs.order, [...SECTION_KEYS])
    assert.deepEqual(prefs.collapsed, [])
    assert.deepEqual(prefs.hidden, [])
    assert.deepEqual(readSectionPrefs('!!<>;').order, [...SECTION_KEYS])
    assert.deepEqual(readSectionPrefs('ch').hidden, [])
  })

  test('★ 빠진 구역은 기본 자리에 — 앞선 것 바로 뒤 · 없으면 맨 앞', () => {
    assert.deepEqual(readSectionPrefs('wrf').order, ['workspace', 'recent', 'favorites', 'teamspaces', 'shared', 'private'])
    assert.deepEqual(readSectionPrefs('t').order, [...SECTION_KEYS])
    assert.deepEqual(readSectionPrefs('rtspw').order, ['favorites', 'recent', 'teamspaces', 'shared', 'private', 'workspace'])
  })

  test('★ 기본과 같으면 쿠키를 지운다', () => {
    assert.equal(sectionPrefsValue(DEFAULT_SECTION_PREFS), null)
    assert.equal(sectionPrefsValue(readSectionPrefs('ftspwr')), null)
    assert.equal(sidebarSectionsCookie(DEFAULT_SECTION_PREFS), 'nc_sbs=; path=/; max-age=0; SameSite=Lax')
    const folded = setSectionFlag(DEFAULT_SECTION_PREFS, 'collapsed', 'private', true)
    assert.equal(sidebarSectionsCookie(folded), `nc_sbs=ftspcwr; path=/; max-age=${60 * 60 * 24 * 365}; SameSite=Lax`)
    assert.equal(sectionPrefsValue(setSectionFlag(folded, 'collapsed', 'private', false)), null)
  })

  test('★ 마지막 수정순 `e`(SS-2) — 옛 값은 그대로 · 표시의 순서는 섞여도 · `recent` 의 `e` 는 버린다', () => {
    assert.deepEqual(readSectionPrefs('wfchtspr').edited, [])
    const prefs = readSectionPrefs('wefehcteswpre')
    assert.deepEqual(prefs.edited, ['favorites', 'teamspaces', 'workspace'])
    assert.deepEqual(prefs.collapsed, ['favorites'])
    assert.deepEqual(prefs.hidden, ['favorites'])
    assert.equal(sectionPrefsValue(prefs), 'wefchetespr')
    assert.deepEqual(readSectionPrefs('e').edited, [], '구역 앞의 표시는 버린다')
    assert.equal(sectionPrefsValue(readSectionPrefs('ftspwre')), null)
    const on = setSectionFlag(DEFAULT_SECTION_PREFS, 'edited', 'private', true)
    assert.equal(sectionPrefsValue(on), 'ftspewr')
    assert.equal(sectionPrefsValue(setSectionFlag(on, 'edited', 'private', false)), null)
    assert.equal(setSectionFlag(DEFAULT_SECTION_PREFS, 'edited', 'recent', true), DEFAULT_SECTION_PREFS)
  })

  test('표시를 그대로 두는 고치기는 같은 객체', () => {
    assert.equal(setSectionFlag(DEFAULT_SECTION_PREFS, 'hidden', 'recent', false), DEFAULT_SECTION_PREFS)
  })
})

describe('구역 옮기기 (SS-1)', () => {
  const order = (prefs: SectionPrefs) => prefs.order.join()

  test('★ 맨 위 · 맨 아래에서는 그대로', () => {
    assert.equal(moveSection(DEFAULT_SECTION_PREFS, 'favorites', -1, all), DEFAULT_SECTION_PREFS)
    assert.equal(moveSection(DEFAULT_SECTION_PREFS, 'recent', 1, all), DEFAULT_SECTION_PREFS)
  })

  test('이웃과 자리를 바꾼다', () => {
    assert.equal(order(moveSection(DEFAULT_SECTION_PREFS, 'private', -1, all)), 'favorites,teamspaces,private,shared,workspace,recent')
  })

  test('★ 그려지지 않는 구역 · 숨긴 구역은 건너뛰고 보이는 이웃과 바꾼다', () => {
    const drawn = new Set<SectionKey>(['teamspaces', 'private', 'workspace', 'recent'])
    assert.equal(order(moveSection(DEFAULT_SECTION_PREFS, 'private', -1, drawn)), 'favorites,private,shared,teamspaces,workspace,recent')
    assert.equal(sectionNeighbor(DEFAULT_SECTION_PREFS, 'teamspaces', -1, drawn), null)
    const hidden = setSectionFlag(DEFAULT_SECTION_PREFS, 'hidden', 'private', true)
    assert.equal(sectionNeighbor(hidden, 'shared', 1, all), 'workspace')
  })
})
