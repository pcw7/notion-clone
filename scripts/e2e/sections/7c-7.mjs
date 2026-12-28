export default async function run(e2e) {
  const {
    authed, BASE, check, clickReady, confirmMoveIfAsked, createUser, ctx, evaluate, joinAs, json, sectionIf, sectionThrew, send,
    shownNoAccess, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('개인 페이지 · 공유됨 섹션 (7c-7 · F-02-12 · F-07-16)')) { try {
    // 사이드바의 개인 페이지 섹션(+ 로 만들기 · 나만 본다) · 이동 피커의 "개인 페이지" · 공유됨 섹션(따로 공유받은 것).
    const privateMate = await joinAs(workspaceId, await createUser('개인 동료'), 'member')
    const mateHeaders = { ...json, cookie: `nc_session=${privateMate.token}` }
    const pageAs = (actor, path) => fetch(`${BASE}${path}`, { headers: { cookie: `nc_session=${actor.token}` } })
    const clickOnSel = clickReady // 도구-9 — 공용 도우미(맨 위 요소 · 자리 멈춤을 본다)

    // ① 새 개인 페이지 — 사이드바의 +
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
    await waitFor(`!!document.querySelector('[data-testid="sidebar-private-add"]')`, 15000)
    check('사이드바에 개인 페이지 섹션이 있다 — 비어 있다고 말한다',
      await evaluate(`document.querySelector('[data-testid="sidebar-private"]')?.textContent.includes('나만 보는 페이지가 없습니다')
          ?? false`))
    await waitSteady('[data-testid="sidebar-private-add"]')
    await clickOnSel('[data-testid="sidebar-private-add"]')
    check('★ + 로 새 개인 페이지 — 편집기가 열리고 개인 페이지 섹션 아래에 선다',
      await waitFor(`!!document.querySelector('.blk-editor')
          && !!document.querySelector('[data-testid="sidebar-private"] a[href="' + location.pathname + '"]')`, 15000),
      await evaluate('location.pathname'))
    const myPrivate = await evaluate(`location.pathname.split('/').pop()`)
    check('★ 나만 본다 — 동료에게는 그 페이지가 접근 요청 화면이다(7e-1 전에는 404)',
      (await shownNoAccess(await pageAs(privateMate, `/w/${workspaceId}/${myPrivate}`))) &&
        (await fetch(`${BASE}/w/${workspaceId}/${myPrivate}`, { headers: authed })).status === 200)

    // ② 이동 피커 — 개인 → 워크스페이스 최상위 → 개인
    await waitFor(`!!document.querySelector('[data-testid="move-open"]')`, 10000)
    await clickOnSel('[data-testid="move-open"]')
    check('개인 페이지의 피커 — "개인 페이지"는 현재 위치고 "워크스페이스 최상위"가 선다',
      await waitFor(`!!document.querySelector('[data-testid="move-picker"]')
          && document.querySelector('[data-testid="move-to-private"]')?.disabled === true
          && !!document.querySelector('[data-testid="move-to-workspace"]')`, 5000))
    await clickOnSel('[data-testid="move-to-workspace"]')
    await confirmMoveIfAsked()
    check('★ 워크스페이스 최상위로 열면 동료가 보고 · 워크스페이스 페이지 섹션으로 옮겨 간다',
      await waitFor(`!document.querySelector('[data-testid="sidebar-private"] a[href="/w/${workspaceId}/${myPrivate}"]')
          && !!document.querySelector('section[aria-label="워크스페이스 페이지"] a[href="/w/${workspaceId}/${myPrivate}"]')`, 15000) &&
        (await pageAs(privateMate, `/w/${workspaceId}/${myPrivate}`)).status === 200)
    await clickOnSel('[data-testid="move-open"]')
    await waitFor(`!!document.querySelector('[data-testid="move-to-private"]')`, 5000)
    await clickOnSel('[data-testid="move-to-private"]')
    await confirmMoveIfAsked()
    check('★ 다시 개인 페이지로 — 동료는 곧바로 못 보고(접근 요청 화면) 섹션이 돌아온다',
      await waitFor(`!!document.querySelector('[data-testid="sidebar-private"] a[href="/w/${workspaceId}/${myPrivate}"]')`, 15000) &&
        (await shownNoAccess(await pageAs(privateMate, `/w/${workspaceId}/${myPrivate}`))))

    // ③ 공유됨 — 동료의 개인 페이지 하나를 따로 공유받는다
    const matePage = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
      method: 'POST', headers: mateHeaders, body: JSON.stringify({ privateTop: true, title: '동료의 개인 메모' }),
    })).json()).page
    check('전제 — 동료의 개인 페이지는 내 사이드바 어디에도 없다',
      await evaluate(`!document.querySelector('a[href="/w/${workspaceId}/${matePage.id}"]')`))
    const shareRes = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${matePage.id}/access`, {
      method: 'POST', headers: mateHeaders,
      body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: ctx.userId }, level: 'edit' }),
    })
    check('동료가 자기 개인 페이지를 나에게 공유할 수 있다 (201/200)', shareRes.ok, String(shareRes.status))
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
    check('★ 공유받은 남의 개인 페이지는 "공유됨" 섹션에 선다',
      await waitFor(`!!document.querySelector('[data-testid="sidebar-shared"] a[href="/w/${workspaceId}/${matePage.id}"]')`, 15000),
      await evaluate(`document.querySelector('[data-testid="sidebar-shared"]')?.textContent ?? '섹션 없음'`))
    // 게스트에게는 개인 섹션이 없다.
    const guestNoPrivate = await joinAs(workspaceId, await createUser('개인 없는 손님'), 'guest')
    const guestHome = await (await pageAs(guestNoPrivate, `/w/${workspaceId}`)).text()
    check('게스트의 사이드바에는 개인 페이지 섹션이 없다', !guestHome.includes('sidebar-private'))
  } catch (thrown) { await sectionThrew(thrown) } }
}
