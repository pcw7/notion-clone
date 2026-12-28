import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, evaluate, key, MOD, sectionIf, sectionThrew, send, SHIFT, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('키보드 단축키 — 도움말 (KS-1 · F-12-01)')) { try {
    // 정본 §3.1 [보강 KS-1]. 열기 셋(Ctrl/Cmd+Shift+/ · 팔레트의 작업 줄 · 사이드바의 줄) → 절별 표 · 몇 줄 → 검색으로 거르기 → 포커스 가둠 → Esc 로
    // 닫고 포커스가 편집기로 돌아온다 · 한글 조합 중에는 열리지 않는다. 일치(키맵 · 전역 키 ↔ 레지스트리)는 `registry.test.ts` 가 본다. 스스로 데이터를 만든다.
    const stamp = Date.now()
    const pageId = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `단축키 도움말 ${stamp}` }) })).json()).page.id
    const PANEL = '[data-testid="shortcuts-panel"]'
    const panelOpen = () => evaluate(`!!document.querySelector('${PANEL}')`)
    const rowIds = () => evaluate(`[...document.querySelectorAll('${PANEL} [data-testid="shortcuts-row"]')].map((e) => e.dataset.shortcut)`)
    const mac = await evaluate(`/mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform)`)
    const inEditor = () => evaluate(`!!document.activeElement?.closest('.ProseMirror')`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
    await waitHydrated('.ProseMirror', 20000)
    await waitHydrated('[data-testid="sidebar-shortcuts"]', 10000)
    await evaluate(`document.querySelector('.ProseMirror')?.focus()`)
    check('열기 전 — 편집기에 포커스가 있고 패널은 없다', (await inEditor()) && !(await panelOpen()))

    // ① 단축키로 열기(편집기에 포커스가 있어도 — 블록 메뉴가 열리지 않는다)
    await key('/', MOD | SHIFT)
    check('★ Ctrl/Cmd+Shift+/ 로 열린다 — role="dialog" · aria-modal · 제목',
      await waitFor(`!!document.querySelector('${PANEL}')`, 8000)
        && await evaluate(`(() => { const d = document.querySelector('${PANEL}'); const t = document.getElementById(d.getAttribute('aria-labelledby') || ''); return d.getAttribute('role') === 'dialog' && d.getAttribute('aria-modal') === 'true' && !!t && t.textContent.trim() === '키보드 단축키' })()`))
    check('편집기의 블록 메뉴는 열리지 않았다(Mod-/ 와 겹치지 않는다)', await evaluate(`!document.querySelector('.blk-menu')`))
    check('검색 칸에 포커스가 간다', await waitFor(`document.activeElement === document.querySelector('[data-testid="shortcuts-search"]')`, 3000))

    // ② 묶음 · 몇 줄
    const groups = await evaluate(`[...document.querySelectorAll('${PANEL} [data-testid="shortcuts-section"]')].map((e) => e.dataset.group)`)
    const ids = await rowIds()
    check('★ 절(묶음) 일곱이 차례로 선다 — 일반 · 이동 · 글자 꾸미기 · 블록 · 블록 고르기 · 표·코드 · AI',
      JSON.stringify(groups) === JSON.stringify(['general', 'navigation', 'text', 'blocks', 'selection', 'table', 'ai']), JSON.stringify(groups))
    check('★ 줄이 서른 개 넘게 있다 — 전역 · 편집기 키가 함께', ids.length > 30 && ids.includes('toggle-theme') && ids.includes('bold') && ids.includes('open-shortcuts'), String(ids.length))
    const themeKeys = await evaluate(`document.querySelector('${PANEL} [data-shortcut="toggle-theme"] kbd')?.textContent ?? null`)
    check('★ 키는 기기에 맞게 적힌다(맥 ⌘⇧L · 그 밖 Ctrl+Shift+L)', themeKeys === (mac ? '⌘⇧L' : 'Ctrl+Shift+L'), String(themeKeys))

    // ③ 검색으로 거르기
    await typeText('취소선')
    check('★ 검색 칸 — 설명으로 거른다(취소선 하나 · 절도 하나)',
      await waitFor(`document.querySelectorAll('${PANEL} [data-testid="shortcuts-row"]').length === 1`, 5000)
        && JSON.stringify(await rowIds()) === JSON.stringify(['strikethrough'])
        && (await evaluate(`document.querySelectorAll('${PANEL} [data-testid="shortcuts-section"]').length`)) === 1, JSON.stringify(await rowIds()))
    await evaluate(`(() => { const i = document.querySelector('[data-testid="shortcuts-search"]'); i.focus(); i.select() })()`)
    await typeText('없는단축키zzz')
    check('맞는 것이 없으면 그렇게 말한다',
      await waitFor(`!!document.querySelector('${PANEL} [data-testid="shortcuts-empty"]')`, 5000))
    await evaluate(`document.querySelector('[data-testid="shortcuts-search"]').select()`)
    await typeText(mac ? '⌘⇧l' : 'ctrl+shift+l')
    check('키 글로도 거른다(대소문자 · 맥 글자 · Ctrl 글자 모두)',
      await waitFor(`[...document.querySelectorAll('${PANEL} [data-testid="shortcuts-row"]')].some((e) => e.dataset.shortcut === 'toggle-theme')`, 5000), JSON.stringify(await rowIds()))

    // ④ 포커스 가둠 — Tab 이 패널 안을 돈다
    await evaluate(`document.querySelector('[data-testid="shortcuts-search"]').focus()`)
    await key('Tab')
    await key('Tab')
    await key('Tab')
    check('★ Tab 을 거듭해도 패널 밖으로 나가지 않는다', await evaluate(`!!document.activeElement?.closest('${PANEL}')`), await evaluate(`document.activeElement?.tagName ?? ''`))

    // ⑤ Esc 로 닫기 — 포커스는 열기 전의 자리(편집기)로
    await key('Escape')
    check('★ Esc 로 닫힌다', await waitFor(`!document.querySelector('${PANEL}')`, 5000))
    check('★ 닫으면 포커스가 편집기로 돌아온다', await waitFor(`!!document.activeElement?.closest('.ProseMirror')`, 3000))

    // ⑥ 팔레트의 "키보드 단축키" 로 열기
    await key('k', MOD)
    await waitFor(`!!document.querySelector('[data-testid="search-overlay"]')`, 5000)
    await typeText('단축키')
    const action = '[data-testid="command-action"][data-action="open-shortcuts"]'
    check('★ 팔레트 — 작업 줄 "키보드 단축키" 가 단축키와 함께 선다',
      await waitFor(`!!document.querySelector('${action}')`, 5000)
        && await evaluate(`(() => { const e = document.querySelector('${action}'); return e.textContent.includes('키보드 단축키') && e.querySelector('kbd')?.textContent === ${JSON.stringify(mac ? '⌘⇧/' : 'Ctrl+Shift+/')} })()`),
      await evaluate(`document.querySelector('${action}')?.textContent ?? '(없음)'`))
    await clickSelector(action)
    check('★ 그 줄을 누르면 팔레트가 닫히고 도움말이 열린다',
      await waitFor(`!!document.querySelector('${PANEL}')`, 8000) && await evaluate(`!document.querySelector('[data-testid="search-overlay"]')`))
    await key('Escape')
    await waitFor(`!document.querySelector('${PANEL}')`, 5000)

    // ⑦ 사이드바의 줄
    await clickSelector('[data-testid="sidebar-shortcuts"]')
    check('★ 사이드바의 "키보드 단축키" 줄로도 열린다', await waitFor(`!!document.querySelector('${PANEL}')`, 8000))
    await clickSelector('[data-testid="shortcuts-close"]')
    check('닫기 단추로 닫힌다', await waitFor(`!document.querySelector('${PANEL}')`, 5000))

    // ⑧ 한글 조합 중에는 열리지 않는다 — 조합 중의 키(keyCode 229) · 조합이 열린 편집기의 키
    await evaluate(`document.querySelector('.ProseMirror')?.focus()`)
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: '/', code: 'Slash', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229, modifiers: MOD | SHIFT })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: '/', code: 'Slash', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229, modifiers: MOD | SHIFT })
    await sleep(400)
    check('★ 한글 조합 중의 키(229)에는 열리지 않는다', !(await panelOpen()))
    await send('Input.imeSetComposition', { text: '가', selectionStart: 1, selectionEnd: 1 })
    await key('/', MOD | SHIFT)
    await sleep(400)
    check('★ 조합이 열린 편집기에서도 열리지 않는다', !(await panelOpen()))
    await send('Input.insertText', { text: '가' }) // 조합을 끝낸다
    await sleep(200)
    await key('/', MOD | SHIFT)
    check('조합이 끝나면 다시 열린다', await waitFor(`!!document.querySelector('${PANEL}')`, 8000))
    await key('Escape')
    await waitFor(`!document.querySelector('${PANEL}')`, 5000)
  } catch (thrown) { await sectionThrew(thrown) } }
}
