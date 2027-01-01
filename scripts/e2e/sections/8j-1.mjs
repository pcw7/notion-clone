import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, click, clickSelector, createUser, evaluate, joinAs, json, key, MOD, openUntil, sectionIf, sectionThrew, send,
    session, SHIFT, textOf, waitFor, workspaceId,
  } = e2e

  if (sectionIf('워크스페이스 스위처 (8j-1 · F-14-09)')) { try {
    // 사이드바 머리의 이름 → 스위처(이 계정의 이메일 · 워크스페이스(만든 순서) · 지금 것에 ✓ · 역할) → 고르면 그리로 · Ctrl/Cmd + Shift + 숫자 ·
    // Esc · 사이드바의 "홈". 브라우저 세션을 새 멤버로 바꿔 진행하고 끝에 소유자로 되돌린다. 그 멤버가 둘째 워크스페이스를 만든다(소유자).
    // 자기 데이터를 스스로 만든다.
    const stamp = Date.now()
    const mate = await joinAs(workspaceId, await createUser(`스위처의 사람 ${stamp}`), 'member')
    const SECOND = `둘째 ${stamp}`
    const created = await (await fetch(`${BASE}/api/workspaces`, {
      method: 'POST', headers: { ...json, cookie: `nc_session=${mate.token}` }, body: JSON.stringify({ name: SECOND }),
    })).json().catch(() => null)
    const second = created?.workspaceId ?? 'missing'
    const SWITCHER = '[data-testid="sidebar-workspace-switcher"]'
    const MENU = '[data-testid="workspace-switcher-menu"]'
    const menuRows = () => evaluate(`[...document.querySelectorAll('[data-testid="switcher-workspace"]')]
        .map((a) => a.dataset.workspaceId + (a.getAttribute('aria-current') === 'true' ? '*' : ''))`)
    const DIGIT_KEYS = ['', '!', '@', '#', '$', '%']
    const digit = async (n) => {
      const base = { key: DIGIT_KEYS[n], code: `Digit${n}`, windowsVirtualKeyCode: 48 + n, nativeVirtualKeyCode: 48 + n, modifiers: MOD | SHIFT }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const nameNow = () => textOf('[data-testid="sidebar-workspace-name"]')

    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitFor(`!!document.querySelector(${JSON.stringify(SWITCHER)})`, 15000)
      const firstName = await nameNow()
      check('★ 머리의 이름을 누르면 스위처가 열린다 — 이 계정의 이메일 · 워크스페이스 둘(만든 순서) · 지금 것에 ✓',
        (await openUntil(SWITCHER, MENU)) && (await textOf('[data-testid="switcher-email"]')) === mate.email
          && JSON.stringify(await menuRows()) === JSON.stringify([`${workspaceId}*`, second]),
        JSON.stringify([await textOf('[data-testid="switcher-email"]'), await menuRows()]))
      // 줄의 칸 — 아이콘(WI-1) · 이름 · 역할
      const roles = await evaluate(`[...document.querySelectorAll('[data-testid="switcher-workspace"]')].map((a) => a.children[2]?.textContent ?? null)`)
      check('역할을 적는다 — 들어온 곳은 멤버 · 만든 곳은 소유자', JSON.stringify(roles) === JSON.stringify(['멤버', '소유자']), JSON.stringify(roles))

      await clickSelector(`[data-testid="switcher-workspace"][data-workspace-id="${second}"]`)
      check('★ 고르면 그 워크스페이스로 — 주소 · 머리의 이름 · 메뉴는 닫힌다',
        await waitFor(`location.pathname === ${JSON.stringify(`/w/${second}`)}
            && document.querySelector('[data-testid="sidebar-workspace-name"]')?.textContent === ${JSON.stringify(SECOND)}
            && !document.querySelector(${JSON.stringify(MENU)})`, 15000),
        JSON.stringify([await evaluate('location.pathname'), await nameNow()]))
      // 다른 워크스페이스로 가면 레이아웃이 새로 그려져 메뉴는 어차피 닫힌다 — "고르면 닫는다"가 일하는 것은 지금 것을 고를 때다(반사실이 살아남아 더했다)
      await openUntil(SWITCHER, MENU)
      await clickSelector(`[data-testid="switcher-workspace"][data-workspace-id="${second}"]`)
      check('지금 것을 고르면 닫히고 그 자리에 머문다',
        (await waitFor(`!document.querySelector(${JSON.stringify(MENU)})`, 3000)) && (await evaluate('location.pathname')) === `/w/${second}`,
        String(await evaluate('location.pathname')))

      // 단축키 — 하이드레이션 전의 키는 아무 일이 없다 · 갈 때까지 다시 누른다
      let back = false
      for (let i = 0; i < 6 && !back; i += 1) {
        await digit(1)
        back = await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}`)}`, 2000)
      }
      check('★ Ctrl/Cmd + Shift + 1 — 목록의 첫째로', back && (await waitFor(`document.querySelector('[data-testid="sidebar-workspace-name"]')?.textContent === ${JSON.stringify(firstName)}`, 10000)),
        JSON.stringify([await evaluate('location.pathname'), await nameNow()]))
      // 누르기 전 자리와 비교한다 — 앞 검사(단축키)가 떨어져도 이 검사가 따로 판정되게
      const beforeFive = await evaluate('location.pathname')
      await digit(5)
      await sleep(1000)
      check('없는 자리(5)는 아무 일도 없다', (await evaluate('location.pathname')) === beforeFive, String(await evaluate('location.pathname')))

      await openUntil(SWITCHER, MENU)
      await key('Escape')
      check('Esc 로 닫히고 초점은 이름 버튼으로',
        await waitFor(`!document.querySelector(${JSON.stringify(MENU)}) && document.activeElement?.dataset?.testid === 'sidebar-workspace-switcher'`, 3000))
      // 밖 — 본문 쪽 오른쪽 아래. 사이드바의 항목은 열린 메뉴 밑에 깔려 있어 누르면 메뉴의 항목이 눌린다(첫 판이 그랬다).
      await openUntil(SWITCHER, MENU)
      const corner = await evaluate(`({ x: window.innerWidth - 40, y: window.innerHeight - 40 })`)
      const beforeOutside = await evaluate('location.pathname')
      await click(corner.x, corner.y)
      check('밖을 누르면 닫히고 그 자리에 머문다',
        (await waitFor(`!document.querySelector(${JSON.stringify(MENU)})`, 3000)) && (await evaluate('location.pathname')) === beforeOutside,
        String(await evaluate('location.pathname')))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings` })
      await waitFor(`location.pathname.endsWith('/settings') && !!document.querySelector('[data-testid="sidebar-home"]')`, 15000)
      await clickSelector('[data-testid="sidebar-home"]')
      check('홈 — 사이드바의 "홈"이 이 워크스페이스의 첫 화면으로(이름은 이제 스위처를 연다)',
        await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}`)}`, 15000), String(await evaluate('location.pathname')))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
