import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickReady, confirmMoveIfAsked, createUser, evaluate, joinAs, readBody, sectionIf, sectionThrew, send,
    shownNoAccess, teamspacesUrl, waitFor, workspaceId,
  } = e2e

  if (sectionIf('데이터베이스의 자리 — 개인 표 · 옮기기 (7c-8 · F-04-14 · F-06-20)')) { try {
    // 사이드바 개인 섹션의 ▦(개인 표) · 표 화면의 "이동"(워크스페이스 ↔ teamspace ↔ 개인). 이 절은 자기 데이터를
    // 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const placeMate = await joinAs(workspaceId, await createUser('표 자리 동료'), 'member')
    const dbPageAs = (actor, id) => fetch(`${BASE}/w/${workspaceId}/db/${id}`, { headers: { cookie: `nc_session=${actor.token}` } })
    const clickOnSel = clickReady // 도구-9 — 공용 도우미(맨 위 요소 · 자리 멈춤을 본다)
    const placeTeam = (await (await fetch(teamspacesUrl, {
      method: 'POST', headers: authed, body: JSON.stringify({ name: `표자리팀 ${Date.now()}` }),
    })).json()).teamspace.id

    // ① 개인 표 — 사이드바 개인 섹션의 ▦
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
    await waitFor(`!!document.querySelector('[data-testid="sidebar-private-add-database"]')`, 15000)
    await clickOnSel('[data-testid="sidebar-private-add-database"]')
    check('★ 개인 섹션의 ▦ 로 새 표 — 표가 열리고 개인 페이지 섹션 아래에 선다',
      await waitFor(`location.pathname.includes('/db/')
          && !!document.querySelector('[data-testid="sidebar-private"] a[href="' + location.pathname + '"]')`, 15000),
      await evaluate('location.pathname'))
    const privateDb = await evaluate(`location.pathname.split('/db/')[1]?.split('/')[0] ?? ''`)
    check('★ 개인 표는 나만 본다 — 동료에게는 접근 요청 화면(제목 없음)이다',
      (await shownNoAccess(await dbPageAs(placeMate, privateDb))) &&
        (await fetch(`${BASE}/w/${workspaceId}/db/${privateDb}`, { headers: authed })).status === 200)

    // ② 표 화면의 "이동" — 개인 → teamspace
    // 전체 판에서는 사이드바가 커서 하이드레이션이 늦다 — 버튼이 붙기 전에 눌리면 피커가 안 열린다(§6). 열릴 때까지 다시 누른다.
    const openPicker = async () => {
      for (let tries = 0; tries < 5; tries += 1) {
        await clickOnSel('[data-testid="move-open"]')
        if (await waitFor(`!!document.querySelector('[data-testid="move-picker"]')`, 3000)) return true
      }
      return false
    }
    await waitFor(`!!document.querySelector('[data-testid="move-open"]')`, 10000)
    check('표의 피커가 열린다', await openPicker())
    check('표의 피커 — 개인 페이지는 현재 위치 · 페이지 대상도 선다(TI-2) · teamspace 가 선다',
      await waitFor(`document.querySelector('[data-testid="move-to-private"]')?.disabled === true
          && !!document.querySelector('[data-testid="move-to-page"]')
          && !!document.querySelector('[data-testid="move-to-teamspace"][data-teamspace-id="${placeTeam}"]')`, 5000))
    await clickOnSel(`[data-testid="move-to-teamspace"][data-teamspace-id="${placeTeam}"]`)
    await confirmMoveIfAsked()
    check('★ teamspace 로 옮기면 사이드바의 그 teamspace 아래로 옮겨 간다',
      await waitFor(`!document.querySelector('[data-testid="sidebar-private"] a[href="/w/${workspaceId}/db/${privateDb}"]')
          && !!document.querySelector('[data-testid="sidebar-teamspace"][data-teamspace-id="${placeTeam}"] a[href="/w/${workspaceId}/db/${privateDb}"]')`, 15000))
    check('멤버가 아닌 동료는 여전히 못 연다 (접근 요청 화면 · 제목 없음)', await shownNoAccess(await dbPageAs(placeMate, privateDb)))

    // ③ 워크스페이스 최상위로 열기 — 이제 모두가 본다
    check('피커를 다시 연다', await openPicker())
    await waitFor(`!!document.querySelector('[data-testid="move-to-workspace"]')`, 5000)
    await clickOnSel('[data-testid="move-to-workspace"]')
    await confirmMoveIfAsked()
    check('★ 워크스페이스 최상위로 열면 동료가 열고 · 워크스페이스 페이지 섹션에 선다',
      await waitFor(`!!document.querySelector('section[aria-label="워크스페이스 페이지"] a[href="/w/${workspaceId}/db/${privateDb}"]')`, 15000) &&
        (await dbPageAs(placeMate, privateDb)).status === 200)

    // ④ 라우트 — 페이지 밑으로도 간다(TI-2 — 전에는 400 invalid_target) · 자기 항목 안으로는 400 cycle
    const hostPage = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
      method: 'POST', headers: authed, body: JSON.stringify({ title: '표를 받을 페이지' }),
    })).json()).page.id
    const intoPage = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${privateDb}/move`, {
      method: 'POST', headers: authed, body: JSON.stringify({ targetParentId: hostPage }),
    })
    const intoBody = await intoPage.json().catch(() => null)
    check('표를 페이지 밑으로 옮긴다 — 그 페이지 본문의 끝에 데이터베이스 참조로 선다',
      intoPage.status === 200 && (await readBody(hostPage)).doc.blocks.at(-1)?.id === privateDb && (await readBody(hostPage)).doc.blocks.at(-1)?.type === 'database',
      JSON.stringify({ status: intoPage.status, body: intoBody }))
    // 이동의 refresh 가 끝나기 전에 다음 절이 화면을 옮기지 않게 한다(§6).
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
