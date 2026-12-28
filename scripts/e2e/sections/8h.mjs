import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { authed, BASE, check, email, evaluate, joinAs, pageId, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('테마 (8h · F-12-03)')) { try {
    // 설정 → 환경설정의 "테마"(시스템 · 밝게 · 어둡게)는 계정의 값이다 — 서버가 첫 HTML 의 `<html data-theme>` 에 싣고(다른 세션에도),
    // CSS 의 dark 변형이 그 속성을 본다(system 이면 OS). Ctrl/Cmd + Shift + L 은 지금 보이는 것의 반대. OS 의 밝기는 CDP 로 정한다.
    // 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다. 끝에 테마 · 에뮬레이션을 되돌린다.
    // 페이지가 바뀌는 순간에는 documentElement · body 가 비어 있을 수 있다 — waitFor 는 예외를 삼키지 않으므로 식을 null 에 안전하게 쓴다
    // (전체 판에서 그 순간에 걸려 판이 멈췄다).
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const THEME = '[data-testid="setting-row"][data-setting-key="account.theme"] [data-testid="setting-control"]'
    const themeApi = `${BASE}/api/workspaces/${workspaceId}/settings/account.theme`
    const os = (scheme) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
    const htmlTheme = () => evaluate(`document.documentElement?.dataset.theme ?? null`)
    const bodyBg = () => evaluate(`(document.body ? getComputedStyle(document.body).backgroundColor : null)`)
    const LIGHT_BG = 'rgb(255, 255, 255)'
    const DARK_BG = 'rgb(25, 25, 25)' // 디자인-7a — 노션의 어두운 바탕 #191919
    const choose = (value) => evaluate(`(() => {
        const s = document.querySelector(${JSON.stringify(THEME)})
        if (!s) return false
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)})
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
    // 하이드레이션 전의 선택은 저장되지 않는다 — 서버의 값이 바뀔 때까지 다시 고른다.
    const stored = async () => (await dbQuery(
      `SELECT sv.value FROM setting_value sv JOIN user_email e ON e.user_id = sv.user_id WHERE e.email = $1 AND sv.key = 'account.theme'`, [email]))[0]?.value ?? null
    const chooseUntil = async (value) => {
      for (let i = 0; i < 8; i += 1) {
        await choose(value)
        for (let j = 0; j < 6; j += 1) { if ((await stored()) === value) return true; await sleep(250) }
      }
      return false
    }
    const serverTheme = async (cookie) => (/<html[^>]*data-theme="([a-z]+)"/.exec(await (await fetch(`${BASE}/w/${workspaceId}`, { headers: { cookie } })).text()) ?? [])[1] ?? null

    try {
      await os('light')
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=account.preferences` })
      await waitFor(`!!document.querySelector(${JSON.stringify(THEME)})`, 15000)
      check('처음에는 "시스템 설정 따르기" — html 은 system 이고 OS 가 밝으니 밝다',
        (await htmlTheme()) === 'system' && (await evaluate(`document.querySelector(${JSON.stringify(THEME)})?.value`)) === 'system' && (await bodyBg()) === LIGHT_BG,
        JSON.stringify([await htmlTheme(), await bodyBg()]))

      const saved = await chooseUntil('dark')
      check('★ "어둡게"를 고르면 저장되고 화면이 곧바로 어두워진다',
        saved && (await waitFor(`document.documentElement?.dataset.theme === 'dark' && (document.body ? getComputedStyle(document.body).backgroundColor : null) === ${JSON.stringify(DARK_BG)}`, 8000)),
        JSON.stringify([await stored(), await htmlTheme(), await bodyBg()]))
      check('★ 서버가 첫 HTML 에 싣는다 — 새로 열어도 · 다른 세션(같은 계정)에서도 dark',
        (await serverTheme(authed.cookie)) === 'dark'
          && (await serverTheme(`nc_session=${(await joinAs(workspaceId, { userId: (await dbQuery(`SELECT user_id FROM user_email WHERE email = $1`, [email]))[0]?.user_id }, 'owner')).token}`)) === 'dark',
        String(await serverTheme(authed.cookie)))
      check('로그인 전의 화면은 system 이다', /<html[^>]*data-theme="system"/.test(await (await fetch(`${BASE}/login`)).text()))

      // 편집기의 색도 따른다 — editor.css 의 다크 덩어리(코드 강조 팔레트)가 미디어 쿼리가 아니라 테마를 본다. 서버와 무관하게 CSS 만
      // 보려고 html 의 속성을 화면에서 바꿔 읽는다(서버가 싣는 것은 위 검사가 본다).
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      await waitFor(`!!document.querySelector('.blk-editor')`, 15000)
      const keywordAs = (theme) => evaluate(`(() => {
          const root = document.documentElement
          const before = root.dataset.theme
          root.dataset.theme = ${JSON.stringify(theme)}
          const value = getComputedStyle(document.querySelector('.blk-editor')).getPropertyValue('--code-keyword').trim()
          root.dataset.theme = before
          return value
        })()`)
      const darkKeyword = await keywordAs('dark')
      const lightKeyword = await keywordAs('light')
      check('★ 편집기의 색(코드 강조 팔레트)도 테마를 따른다 — OS 는 밝은 채로',
        darkKeyword !== '' && lightKeyword === '#cf222e' && darkKeyword !== lightKeyword, JSON.stringify([darkKeyword, lightKeyword]))

      // system — OS 를 따른다
      await fetch(themeApi, { method: 'PUT', headers: authed, body: JSON.stringify({ value: 'system' }) })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitFor(`document.documentElement?.dataset.theme === 'system'`, 15000)
      await os('dark')
      const followsDark = await waitFor(`(document.body ? getComputedStyle(document.body).backgroundColor : null) === ${JSON.stringify(DARK_BG)}`, 5000)
      await os('light')
      check('★ system 은 OS 를 따른다 — OS 가 어두우면 어둡고 밝으면 밝다(새로고침 없이)',
        followsDark && (await waitFor(`(document.body ? getComputedStyle(document.body).backgroundColor : null) === ${JSON.stringify(LIGHT_BG)}`, 5000)),
        JSON.stringify([followsDark, await bodyBg()]))

      // 단축키 — 지금 보이는 것(OS 밝음 → 밝게)의 반대
      const shortcut = async () => {
        await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'L', code: 'KeyL', windowsVirtualKeyCode: 76, modifiers: 2 | 8 })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'L', code: 'KeyL', windowsVirtualKeyCode: 76, modifiers: 2 | 8 })
      }
      let toggled = false
      for (let i = 0; i < 6 && !toggled; i += 1) {
        await shortcut()
        toggled = await waitFor(`document.documentElement?.dataset.theme === 'dark'`, 1500)
      }
      let dark = null
      for (let i = 0; i < 20 && dark !== 'dark'; i += 1) { await sleep(250); dark = await stored() }
      check('★ Ctrl + Shift + L — system(밝게 보임)에서 어둡게 · 같은 설정으로 저장된다',
        toggled && dark === 'dark' && (await bodyBg()) === DARK_BG, JSON.stringify([await htmlTheme(), dark]))
      await shortcut()
      let light = null
      for (let i = 0; i < 20 && light !== 'light'; i += 1) { await sleep(250); light = await stored() }
      check('한 번 더 누르면 밝게', (await htmlTheme()) === 'light' && light === 'light', JSON.stringify([await htmlTheme(), light]))
    } finally {
      await fetch(themeApi, { method: 'PUT', headers: authed, body: JSON.stringify({ value: 'system' }) })
      await send('Emulation.setEmulatedMedia', { features: [] })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
