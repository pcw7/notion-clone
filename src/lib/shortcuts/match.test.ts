// 전역 단축키 판정 — Mac/Win · Shift/Alt 정확 일치 · code 우선 · 한글 조합 중 거짓 (KS-3 · F-12-01 · 정본 §3.1 [보강 KS-3]).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { matchedShortcutKey, matchesShortcut, type ShortcutKeyEvent } from './match.ts'

const ev = (over: Partial<ShortcutKeyEvent> = {}): ShortcutKeyEvent => ({
  key: 'l', code: 'KeyL', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false, ...over,
})

describe('matchesShortcut', () => {
  test('Mod — 맥은 meta · 그 밖은 ctrl(플랫폼을 알려 주면) · 모르면 둘 중 하나(편집기의 Mod- 와 같다)', () => {
    assert.equal(matchesShortcut(ev(), 'toggle-theme'), true)
    assert.equal(matchesShortcut(ev({ ctrlKey: false, metaKey: true }), 'toggle-theme'), true)
    assert.equal(matchesShortcut(ev(), 'toggle-theme', false), true)
    assert.equal(matchesShortcut(ev({ ctrlKey: false, metaKey: true }), 'toggle-theme', false), false, '윈도에서 Win 키는 Mod 가 아니다')
    assert.equal(matchesShortcut(ev({ ctrlKey: false, metaKey: true }), 'toggle-theme', true), true)
    assert.equal(matchesShortcut(ev(), 'toggle-theme', true), false, '맥에서 Ctrl 은 Mod 가 아니다')
    assert.equal(matchesShortcut(ev({ ctrlKey: false }), 'toggle-theme'), false, 'Mod 가 없으면 아니다')
  })

  test('Shift · Alt 는 정확히 일치 — 표기에 없으면 눌려 있지 않아야 한다', () => {
    assert.equal(matchesShortcut(ev({ shiftKey: false }), 'toggle-theme'), false)
    assert.equal(matchesShortcut(ev({ altKey: true }), 'toggle-theme'), false)
    assert.equal(matchesShortcut(ev({ shiftKey: true }), 'copy-link'), false, 'Mod-L 에 Shift 가 끼면 테마 키다')
    assert.equal(matchesShortcut(ev({ shiftKey: false }), 'copy-link'), true)
    assert.equal(matchesShortcut(ev({ shiftKey: false, altKey: true }), 'copy-link'), false)
    const suggest = ev({ key: 'Í', code: 'KeyS', shiftKey: true, altKey: true })
    assert.equal(matchesShortcut(suggest, 'suggestion-mode'), true)
    assert.equal(matchesShortcut({ ...suggest, altKey: false }, 'suggestion-mode'), false)
  })

  test('글자는 code 먼저 — 한글 배열(key 가 ㅣ) · Alt 로 key 가 바뀌는 맥도 선다', () => {
    assert.equal(matchesShortcut(ev({ key: 'ㅣ', code: 'KeyL' }), 'toggle-theme'), true)
    assert.equal(matchesShortcut(ev({ key: 'l', code: '' }), 'toggle-theme'), true, 'code 가 비어도 key 로')
    assert.equal(matchesShortcut(ev({ key: 'ㅏ', code: 'KeyK', shiftKey: false }), 'open-search'), true)
    assert.equal(matchesShortcut(ev({ key: 'x', code: 'KeyX' }), 'toggle-theme'), false)
  })

  test('기호 · 숫자 — Shift+/ 는 key 가 ? · Shift+1 은 key 가 ! — code 가 받는다', () => {
    assert.equal(matchesShortcut(ev({ key: '?', code: 'Slash' }), 'open-shortcuts'), true)
    assert.equal(matchesShortcut(ev({ key: '/', code: '' }), 'open-shortcuts'), true)
    assert.equal(matchesShortcut(ev({ key: '?', code: '' }), 'open-shortcuts'), true)
    assert.equal(matchesShortcut(ev({ key: '/', code: 'Slash', shiftKey: false }), 'open-shortcuts'), false, 'Mod-/ 는 블록 메뉴')
    assert.equal(matchesShortcut(ev({ key: '[', code: 'BracketLeft', shiftKey: false }), 'nav-back'), true)
    assert.equal(matchesShortcut(ev({ key: ']', code: 'BracketRight', shiftKey: false }), 'nav-forward'), true)
    assert.equal(matchesShortcut(ev({ key: '\\', code: 'Backslash', shiftKey: false }), 'toggle-sidebar'), true)
    assert.equal(matchedShortcutKey(ev({ key: '!', code: 'Digit3' }), 'workspace-switch'), 'Mod-Shift-3')
    assert.equal(matchedShortcutKey(ev({ key: ')', code: 'Digit0' }), 'workspace-switch'), null, '0 은 없다')
  })

  test('한 id 가 여러 키를 덮는다 — 맞은 표기를 돌려 준다(검색 열기 Mod-k · Mod-p)', () => {
    assert.equal(matchedShortcutKey(ev({ key: 'k', code: 'KeyK', shiftKey: false }), 'open-search'), 'Mod-k')
    assert.equal(matchedShortcutKey(ev({ key: 'p', code: 'KeyP', shiftKey: false }), 'open-search'), 'Mod-p')
    assert.equal(matchedShortcutKey(ev({ key: 'j', code: 'KeyJ', shiftKey: false }), 'open-search'), null)
  })

  test('★ 한글 조합 중(isComposing · keyCode 229)이면 어떤 키도 거짓', () => {
    const cases: [ShortcutKeyEvent, Parameters<typeof matchesShortcut>[1]][] = [
      [ev(), 'toggle-theme'],
      [ev({ key: '[', code: 'BracketLeft', shiftKey: false }), 'nav-back'],
      [ev({ key: '?', code: 'Slash' }), 'open-shortcuts'],
      [ev({ key: '!', code: 'Digit1' }), 'workspace-switch'],
      [ev({ key: '\\', code: 'Backslash', shiftKey: false }), 'toggle-sidebar'],
    ]
    for (const [e, id] of cases) {
      assert.equal(matchesShortcut(e, id), true, `${id} 기준선`)
      assert.equal(matchesShortcut({ ...e, isComposing: true }, id), false, `${id} isComposing`)
      assert.equal(matchesShortcut({ ...e, keyCode: 229 }, id), false, `${id} keyCode 229`)
      assert.equal(matchedShortcutKey({ ...e, isComposing: true }, id), null)
    }
  })
})
