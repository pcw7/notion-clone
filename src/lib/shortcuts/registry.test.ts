// 단축키 레지스트리 — 표시 · 키맵과의 일치 · 범위 안 중복 · 전역 키의 소스 표시 · 여는 키 (KS-1 · F-12-01 · 정본 §3.1 [보강 KS-1]).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { COMMAND_ACTIONS } from '../nav/command-actions.ts'
import { createEditorKeymap } from '../editor/keymap.ts'
import { FORMAT_BUTTONS } from '../editor/format-toolbar.ts'
import { GLOBAL_KEYS } from './match.ts'
import { isOpenShortcutsEvent } from './open-key.ts'
import {
  SHORTCUTS,
  SHORTCUT_GROUPS,
  filterShortcuts,
  formatShortcut,
  formatShortcutKeys,
  normalizeKeys,
  shortcutById,
  shortcutDisplay,
  shortcutSections,
  splitKeys,
  type ShortcutId,
} from './registry.ts'

/** 키맵이 묶는 키 전부 — 선택적 의존을 모두 넘겨 조건부 바인딩까지 켠다. */
function keymapKeys(): string[] {
  const noop = () => undefined
  const keymap = createEditorKeymap({
    isCollapsed: () => false,
    promptLink: noop,
    openLinkEdit: () => true,
    openBlockMenu: noop,
    openComment: () => true,
    openEquation: noop,
    openInlineEquation: noop,
    openAi: () => true,
    openAiEdit: () => true,
  })
  return Object.keys(keymap)
}

describe('표시', () => {
  test('★ 맥은 ⌘⇧L(붙여 쓴다) · 그 밖은 Ctrl+Shift+L — 팔레트가 쓰던 모양 그대로', () => {
    assert.equal(formatShortcut('toggle-theme', true), '⌘⇧L')
    assert.equal(formatShortcut('toggle-theme', false), 'Ctrl+Shift+L')
    assert.equal(formatShortcut('toggle-sidebar', false), 'Ctrl+\\')
    assert.equal(formatShortcut('copy-link', true), '⌘L')
    assert.equal(formatShortcut('open-shortcuts', true), '⌘⇧/')
    assert.equal(formatShortcut('open-shortcuts', false), 'Ctrl+Shift+/')
    assert.equal(formatShortcut('suggestion-mode', true), '⌘⌥⇧S')
    assert.equal(formatShortcut('suggestion-mode', false), 'Ctrl+Alt+Shift+S')
  })

  test('줄여 쓴 표시 · 이름 있는 키', () => {
    assert.equal(formatShortcutKeys('Mod-Alt-숫자', true), '⌘⌥숫자')
    assert.equal(formatShortcutKeys('Mod-Shift-1~9', false), 'Ctrl+Shift+1~9')
    assert.equal(formatShortcutKeys('Escape', false), 'Esc')
    assert.equal(formatShortcutKeys('Shift-ArrowUp', true), '⇧↑')
  })

  test('★ 블록 메뉴 · 서식 툴바가 쓰던 글이 그대로다(표시 정의를 한 곳으로 옮겼을 뿐)', () => {
    assert.equal(shortcutDisplay('turn-into'), 'Mod-Alt-숫자')
    assert.equal(shortcutDisplay('duplicate'), 'Mod-D')
    assert.equal(shortcutDisplay('selection-delete'), 'Del')
    assert.deepEqual(FORMAT_BUTTONS.map((b) => b.shortcut), ['Mod-B', 'Mod-I', 'Mod-U', 'Mod-Shift-S', 'Mod-E'])
  })

  test('splitKeys · normalizeKeys', () => {
    assert.deepEqual(splitKeys('Mod-Shift-/'), { mod: true, shift: true, alt: false, key: '/' })
    assert.equal(normalizeKeys('Mod-Shift-L'), normalizeKeys('Mod-Shift-l'))
    assert.equal(normalizeKeys('Mod-Shift-Alt-S'), normalizeKeys('Mod-Alt-Shift-s'), '수식어 차례는 같은 키다')
    assert.equal(normalizeKeys('Mod-ArrowUp'), 'Mod-ArrowUp', '이름 있는 키는 대소문자를 건드리지 않는다')
  })
})

describe('도움말의 절 · 거르기', () => {
  test('모든 항목이 알려진 절에 있고 절은 정해진 차례로 나온다', () => {
    const groups = new Set<string>(SHORTCUT_GROUPS.map((g) => g.id))
    for (const s of SHORTCUTS) assert.ok(groups.has(s.group), `${s.id} 의 절 ${s.group} 이 없다`)
    const sections = shortcutSections()
    assert.deepEqual(sections.map((s) => s.group.id), SHORTCUT_GROUPS.map((g) => g.id), '빈 절이 없다')
    assert.equal(sections.reduce((n, s) => n + s.items.length, 0), SHORTCUTS.length)
  })

  test('id 는 겹치지 않는다 · 설명이 있다', () => {
    assert.equal(new Set(SHORTCUTS.map((s) => s.id)).size, SHORTCUTS.length)
    for (const s of SHORTCUTS) assert.ok(s.label.trim() !== '' && s.keys.length > 0, s.id)
  })

  test('★ 검색 칸 — 설명 · 키 글로 거른다(공백 · 대소문자 없이 · 맥 글자로도 Ctrl 글자로도)', () => {
    const all = [...SHORTCUTS]
    const ids = (q: string, mac = false) => filterShortcuts(all, q, mac).map((s) => s.id)
    assert.deepEqual(ids('취소 선'), ['strikethrough'])
    assert.ok(ids('THEME'.toLowerCase()).length === 0, '영어 낱말은 설명에 없다')
    assert.ok(ids('밝게').includes('toggle-theme'))
    assert.ok(ids('ctrl+shift+l').includes('toggle-theme'))
    assert.ok(ids('⌘⇧l', false).includes('toggle-theme'))
    assert.equal(ids('').length, all.length)
    assert.deepEqual(ids('없는단축키zzz'), [])
  })
})

describe('키맵과의 일치(F-12-01 — 선언된 키가 실제로 묶여 있다)', () => {
  test('★ 키맵이 묶는 키가 모두 레지스트리(keymap)에 있다', () => {
    const registered = new Set(SHORTCUTS.filter((s) => s.source === 'keymap').flatMap((s) => s.keys.map(normalizeKeys)))
    const missing = keymapKeys().filter((k) => !registered.has(normalizeKeys(k)))
    assert.deepEqual(missing, [], '키맵에는 있고 도움말(레지스트리)에는 없는 키 — 레지스트리에 더한다')
  })

  test('★ 레지스트리의 keymap 키가 모두 키맵에 있다(없는 키를 알려 주지 않는다)', () => {
    const bound = new Set(keymapKeys().map(normalizeKeys))
    const extra = SHORTCUTS.filter((s) => s.source === 'keymap').flatMap((s) => s.keys.filter((k) => !bound.has(normalizeKeys(k))))
    assert.deepEqual(extra, [], '레지스트리에는 있는데 키맵에 없는 키')
  })
})

describe('범위 안 중복', () => {
  test('★ 같은 범위에서 같은 키가 둘이면 실패 — 범위가 다르면 같은 키여도 된다', () => {
    const seen = new Map<string, string>()
    const dup: string[] = []
    for (const s of SHORTCUTS) {
      for (const k of s.keys) {
        const slot = `${s.scope}:${normalizeKeys(k)}`
        const owner = seen.get(slot)
        if (owner !== undefined) dup.push(`${slot} — ${owner} · ${s.id}`)
        else seen.set(slot, s.id)
      }
    }
    assert.deepEqual(dup, [])
  })
})

describe('전역 키 — 판정은 레지스트리에서 읽는 한 길(KS-3)', () => {
  function sources(dir: string): { file: string; text: string }[] {
    return readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.ts$/.test(f))
      .map((f) => ({ file: f, text: readFileSync(join(dir, f), 'utf8') }))
  }
  const all = (): { file: string; text: string }[] => [...sources(join(import.meta.dirname, '..', '..', 'app')), ...sources(join(import.meta.dirname, '..'))]
  /** 소스에서 `matchesShortcut(e, '<id>')` · `matchedShortcutKey(e, '<id>')` 로 판정을 묻는 id 들(정의가 있는 match.ts 는 인자가 형식이라 걸리지 않는다). */
  const asked = (): Map<string, string[]> => {
    const found = new Map<string, string[]>()
    for (const { file, text } of all()) {
      for (const m of text.matchAll(/(?:matchesShortcut|matchedShortcutKey)\(\s*[\w.]+\s*,\s*'([a-z][a-z0-9-]*)'/g)) found.set(m[1]!, [...(found.get(m[1]!) ?? []), file])
    }
    return found
  }
  const globalEntries = () => SHORTCUTS.filter((s) => s.source === 'global')

  test('★ 전역 항목(source: global)마다 matchesShortcut(e, <id>) 를 부르는 곳이 소스에 있다', () => {
    const found = asked()
    const missing = globalEntries().filter((s) => !found.has(s.id)).map((s) => s.id)
    assert.deepEqual(missing, [], '레지스트리에는 있는데 그 키를 판정하는 곳이 없다')
  })

  test('★ 판정에 넘기는 id 는 모두 레지스트리의 전역 항목이다(옛 · 없는 id 가 남지 않는다)', () => {
    const globals = new Set(globalEntries().map((s) => s.id as string))
    const stale = [...asked().keys()].filter((id) => !globals.has(id))
    assert.deepEqual(stale, [])
  })

  test('★ 첫 JS 의 작은 표(GLOBAL_KEYS)가 레지스트리의 전역 항목과 id · 키까지 같다', () => {
    const fromRegistry = Object.fromEntries(globalEntries().map((s) => [s.id, [...s.keys]]))
    const fromSmallTable = Object.fromEntries(Object.entries(GLOBAL_KEYS).map(([id, keys]) => [id, [...keys]]))
    assert.deepEqual(fromSmallTable, fromRegistry)
  })

  /**
   * `keydown` 을 듣는 파일이 Mod 키를 직접 비교(`(e.metaKey || e.ctrlKey)`)하면 실패한다 — 전역 키는 `matchesShortcut` 으로 묻는다(조합 검사가 한 곳이다).
   * 예외는 이유와 함께 — 레지스트리에 아직 없는 키뿐이다.
   */
  const DIRECT_MOD_ALLOWED: Readonly<Record<string, string>> = {
    'use-find-in-page.ts': 'Mod+F(페이지 안 찾기 — 레지스트리에 아직 없는 키 · 에디터 화면 전용). 레지스트리에 올릴 때 걷는다',
    'image-viewer.tsx': '단축키가 아니라 막기 — 열린 창 뒤로 Mod 조합을 넘기지 않고(브라우저의 되돌리기 Z · Y) Mod 가 낀 키에는 아무것도 하지 않는다',
  }

  test('★ keydown 을 듣는 파일이 Mod 키를 직접 비교하지 않는다(예외는 이유와 함께)', () => {
    const direct = /\w+\.(?:metaKey\s*\|\|\s*\w+\.ctrlKey|ctrlKey\s*\|\|\s*\w+\.metaKey)\s*\)/
    const offenders = all()
      .filter(({ text }) => /addEventListener\(\s*'keydown'/.test(text) && direct.test(text))
      .map(({ file }) => file.split(/[\\/]/).pop()!)
      .filter((name) => !(name in DIRECT_MOD_ALLOWED))
    assert.deepEqual(offenders, [], 'Mod 키는 matchesShortcut(e, <id>) 로 — 레지스트리에 키가 없으면 먼저 더한다')
    for (const reason of Object.values(DIRECT_MOD_ALLOWED)) assert.ok(reason.length > 10)
  })
})

describe('팔레트 · 여는 키', () => {
  test('★ 팔레트의 단축키 줄은 레지스트리의 전역 항목을 가리킨다', () => {
    for (const a of COMMAND_ACTIONS) {
      if (a.shortcut === null) continue
      assert.equal(shortcutById(a.shortcut as ShortcutId).scope, 'global', a.id)
    }
    assert.equal(COMMAND_ACTIONS.find((a) => a.id === 'open-shortcuts')?.label, '키보드 단축키')
  })

  const ev = (over: Partial<Parameters<typeof isOpenShortcutsEvent>[0]> = {}) => ({
    ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, key: '?', code: 'Slash', ...over,
  })

  test('★ 여는 키 = 레지스트리의 open-shortcuts(Mod-Shift-/) — Ctrl · ⌘ 둘 다 · Alt 가 끼면 아니다', () => {
    const k = splitKeys(shortcutDisplay('open-shortcuts'))
    assert.deepEqual([k.mod, k.shift, k.alt, k.key], [true, true, false, '/'])
    assert.equal(isOpenShortcutsEvent(ev()), true)
    assert.equal(isOpenShortcutsEvent(ev({ ctrlKey: false, metaKey: true })), true)
    assert.equal(isOpenShortcutsEvent(ev({ key: '/', code: '' })), true, '배열이 달라 code 를 못 믿어도 key 로')
    assert.equal(isOpenShortcutsEvent(ev({ shiftKey: false, key: '/' })), false, 'Mod-/ 는 블록 메뉴다')
    assert.equal(isOpenShortcutsEvent(ev({ altKey: true })), false)
    assert.equal(isOpenShortcutsEvent(ev({ ctrlKey: false })), false)
    assert.equal(isOpenShortcutsEvent(ev({ key: 'a', code: 'KeyA' })), false)
  })

  test('★ 한글 조합 중(isComposing · keyCode 229)에는 듣지 않는다', () => {
    assert.equal(isOpenShortcutsEvent(ev({ isComposing: true })), false)
    assert.equal(isOpenShortcutsEvent(ev({ keyCode: 229 })), false)
    assert.equal(isOpenShortcutsEvent(ev({ defaultPrevented: true })), false)
  })
})
