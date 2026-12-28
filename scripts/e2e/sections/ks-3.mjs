import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { BASE, check, createPage, evaluate, MOD, sectionIf, sectionThrew, send, SHIFT, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('단축키 — 한글 조합 중 전역 키 무시 (KS-3 · F-12-01)')) { try {
    // 정본 §3.1 [보강 KS-3]. 전역 키의 판정이 `matchesShortcut` 하나가 되면서 조합 검사가 없던 이동 키(`nav-shortcut`)도 막힌다 — 조합 중(keyCode
    // 229)의 Ctrl/Cmd+[ 는 뒤로 가지 않고 · 조합이 끝난 뒤의 같은 키는 간다 · 테마 키(Ctrl/Cmd+Shift+L)도 조합 중에는 테마를 바꾸지 않는다.
    // 스스로 데이터를 만든다.
    const stamp = Date.now()
    const pageA = await createPage({ title: `조합 부모 ${stamp}` })
    const pageB = await createPage({ title: `조합 자식 ${stamp}`, parentPageId: pageA })
    const urlA = `/w/${workspaceId}/${pageA}`
    const urlB = `/w/${workspaceId}/${pageB}`
    const at = (path) => waitFor(`location.pathname === ${JSON.stringify(path)}`, 10000)
    const composing = async (k, code, modifiers) => {
      const base = { key: k, code, windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229, modifiers }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const plain = async (k, code, vk, modifiers) => {
      const base = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const ready = () => waitHydrated('[data-testid="page-topbar"] nav[aria-label="상위 경로"]', 15000)

    // B → (경로의 링크) A — 이 탭에 뒤로 갈 앱 항목을 만든다
    await send('Page.navigate', { url: `${BASE}${urlB}` })
    await ready()
    if (await evaluate(`!!document.querySelector('button[aria-label="사이드바 열기"]')`)) {
      await evaluate(`document.querySelector('button[aria-label="사이드바 열기"]').click()`)
    }
    await evaluate(`document.querySelector('[data-testid="page-topbar"] nav[aria-label="상위 경로"] a[href=${JSON.stringify(urlA)}]')?.click()`)
    const movedToA = await at(urlA)
    await ready()
    await evaluate(`document.querySelector('.ProseMirror')?.focus()`)

    await composing('[', 'BracketLeft', MOD)
    await sleep(800)
    check('★ 한글 조합 중(229)의 Ctrl/Cmd+[ 는 뒤로 가지 않는다', movedToA && (await evaluate('location.pathname')) === urlA, await evaluate('location.href'))

    const themeBefore = await evaluate(`document.documentElement.dataset.theme ?? ''`)
    await composing('L', 'KeyL', MOD | SHIFT)
    await sleep(800)
    check('★ 한글 조합 중의 Ctrl/Cmd+Shift+L 은 테마를 바꾸지 않는다', (await evaluate(`document.documentElement.dataset.theme ?? ''`)) === themeBefore, themeBefore)

    await plain('[', 'BracketLeft', 219, MOD)
    check('조합이 끝난 뒤의 같은 키는 뒤로 간다', await at(urlB), await evaluate('location.href'))
  } catch (thrown) { await sectionThrew(thrown) } }
}
