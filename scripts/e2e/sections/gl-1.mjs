export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, createPage, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, setDark, snap,
    waitFor, waitHydrated, waitStill, workspaceId,
  } = e2e

  if (sectionIf('받은 페이지에서 나가기 · 게스트의 워크스페이스 나가기 (GL-1 · F-06-09)')) { try {
    // 정본 §3.3 [보강 GL-1]. 이 판의 워크스페이스는 모든 절이 함께 쓰므로 새로 만든 게스트 · 페이지만 다룬다.
    const stamp = Date.now() % 100000
    const guest = await joinAs(workspaceId, await createUser(`내려놓는 손님 ${stamp}`), 'guest')
    const shared = await createPage({ title: `GL1 받은 페이지 ${stamp}` })
    const nested = await createPage({ title: `GL1 그 아래 ${stamp}`, parentPageId: shared })
    const kept = await createPage({ title: `GL1 남는 페이지 ${stamp}` })
    const database = (await api('POST', '/databases', { name: `GL1 받은 표 ${stamp}` })).body.database
    const grant = (nodeId) => api('POST', `/pages/${nodeId}/access`, { action: 'grant', principal: { type: 'user', id: guest.userId }, level: 'view' })
    for (const id of [shared, nested, kept, database.id]) await grant(id)

    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const statusOf = async () =>
      (await dbQuery(`SELECT status FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, guest.userId]))[0]?.status ?? null
    const statusAs = async (path) => (await fetch(`${BASE}${path}`, { headers: { cookie: `nc_session=${guest.token}` }, redirect: 'manual' })).status
    const link = (id) => `[...document.querySelectorAll('a[href="/w/${workspaceId}/${id}"]')].length`
    const PANEL = '[data-testid="page-leave-panel"]'
    const panelText = () => evaluate(`document.querySelector('${PANEL}')?.textContent ?? ''`)
    // 패널이 화면 안에 다 들어와 있는가
    const inside = () => evaluate(`(() => { const r = document.querySelector('${PANEL}')?.getBoundingClientRect(); return !!r && r.width > 0 && r.left >= 0 && r.right <= innerWidth })()`)
    const open = async (path, ready = '[data-testid="page-leave"]') => {
      await send('Page.navigate', { url: `${BASE}${path}` })
      return waitHydrated(ready)
    }

    try {
      const ownerHtml = await (await fetch(`${BASE}/w/${workspaceId}/${shared}`, { headers: { cookie: `nc_session=${session}` } })).text()
      check('주인의 페이지에는 나가기 단추가 없다', ownerHtml.includes('data-testid="page-menu"') && !ownerHtml.includes('data-testid="page-leave"'))

      await browseAs(guest.token)
      await open(`/w/${workspaceId}/${shared}`)
      check('게스트의 페이지 메뉴에 "이 페이지에서 나가기"가 선다', (await evaluate(`document.querySelector('[data-testid="page-leave"]')?.textContent`)) === '이 페이지에서 나가기')
      await clickSelector('[data-testid="page-leave"]')
      check('한 번 더 묻는다 — 하위 페이지까지 못 본다고 말한다',
        await waitFor(`(document.querySelector('${PANEL}')?.textContent ?? '').includes('이 페이지와 하위 페이지를 더 볼 수 없습니다')`, 5000), await panelText())
      await snap('gl1-ask.png')
      await setDark(true)
      await snap('gl1-ask-dark.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 700, deviceScaleFactor: 1, mobile: false })
      check('375px 에서도 패널이 화면 안이다', await inside())
      await snap('gl1-ask-375.png')
      await send('Emulation.clearDeviceMetricsOverride')
      // 폭이 돌아오면 사이드바가 다시 서며 단추가 밀린다 — 멈춘 뒤에 누른다(옛 자리에는 사이드바의 다른 항목이 있다)
      await waitStill('[data-testid="page-leave-close"]')

      await clickSelector('[data-testid="page-leave-close"]')
      check('취소하면 닫히고 그대로 있다', (await waitFor(`!document.querySelector('${PANEL}')`, 5000)) && (await statusAs(`/w/${workspaceId}/${shared}`)) === 200)

      // 하위 페이지에도 직접 부여가 있다 — 위를 내려놓아도 그 부여로 본다
      await clickSelector('[data-testid="page-leave"]')
      await waitStill('[data-testid="page-leave-confirm"]')
      await clickSelector('[data-testid="page-leave-confirm"]')
      check('★ 나가면 홈으로 간다', await waitFor(`location.pathname === '/w/${workspaceId}'`, 10000), await evaluate('location.pathname'))
      const accessOf = (id) => statusAs(`/api/workspaces/${workspaceId}/pages/${id}/access`)
      check('★ 그 페이지는 더 볼 수 없다 · 직접 받은 다른 페이지는 본다',
        (await accessOf(shared)) === 404 && (await accessOf(kept)) !== 404, JSON.stringify([await accessOf(shared), await accessOf(kept)]))
      check('사이드바 — 나간 페이지의 링크가 없고 남는 페이지의 링크가 있다',
        await waitFor(`${link(shared)} === 0 && ${link(kept)} > 0`, 10000), JSON.stringify([await evaluate(link(shared)), await evaluate(link(kept))]))

      // 다른 권한으로 계속 볼 수 있을 때 — 위의 부여를 둔 채 아래의 직접 부여를 내려놓는다
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
      await grant(shared)
      await browseAs(guest.token)
      await open(`/w/${workspaceId}/${nested}`)
      await clickSelector('[data-testid="page-leave"]')
      await clickSelector('[data-testid="page-leave-confirm"]')
      check('★ 다른 권한으로 계속 볼 수 있으면 그렇다고 말하고 머문다',
        (await waitFor(`(document.querySelector('${PANEL}')?.textContent ?? '').includes('다른 권한으로 계속 볼 수 있습니다')`, 10000))
          && (await evaluate(`location.pathname === '/w/${workspaceId}/${nested}'`)), await panelText())
      await clickSelector('[data-testid="page-leave-close"]')
      check('닫으면 단추가 사라진다(직접 부여가 없다)', await waitFor(`!document.querySelector('[data-testid="page-leave"]')`, 10000))

      // 데이터베이스 — 머리의 단추(페이지 메뉴가 없다)
      await open(`/w/${workspaceId}/db/${database.id}`)
      await clickSelector('[data-testid="page-leave"]')
      await waitFor(`!!document.querySelector('${PANEL}')`, 5000)
      await snap('gl1-database.png')
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 700, deviceScaleFactor: 1, mobile: false })
      check('데이터베이스의 패널도 375px 화면 안이다', await inside(), await evaluate(`JSON.stringify(document.querySelector('${PANEL}')?.getBoundingClientRect())`))
      await snap('gl1-database-375.png')
      await send('Emulation.clearDeviceMetricsOverride')
      await waitStill('[data-testid="page-leave-confirm"]')
      await clickSelector('[data-testid="page-leave-confirm"]')
      check('★ 받은 데이터베이스에서도 나간다',
        (await waitFor(`location.pathname === '/w/${workspaceId}'`, 10000)) && (await statusAs(`/api/workspaces/${workspaceId}/pages/${database.id}/access`)) === 404)

      // 워크스페이스에서 나가기
      await open(`/w/${workspaceId}/settings?s=workspace.general`, '[data-testid="leave-button"]')
      await clickSelector('[data-testid="leave-button"]')
      check('게스트의 설정에도 나가기가 선다 — 돌아오지 않는다고 말한다',
        await waitFor(`(document.querySelector('[data-testid="leave-panel"]')?.textContent ?? '').includes('저절로 돌아오지 않습니다')`, 5000))
      await snap('gl1-workspace-leave.png')
      await clickSelector('[data-testid="leave-confirm"]')
      const grants = async () => (await dbQuery(`SELECT count(*)::int AS n FROM acl_entry WHERE principal_type = 'user' AND principal_id = $1`, [guest.userId]))[0].n
      check('★ 나가면 처음 화면으로 — removed · 받은 부여가 모두 없다',
        (await waitFor(`location.pathname === '/'`, 10000)) && (await statusOf()) === 'removed' && (await grants()) === 0,
        JSON.stringify({ path: await evaluate('location.pathname'), status: await statusOf(), grants: await grants() }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
      await setDark(false)
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
