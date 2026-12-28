import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickReady, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, shownNoAccess, teamspacesUrl,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('데이터베이스를 teamspace 에 (7c-4 · F-04-14 · F-06-04)')) { try {
    // 사이드바의 teamspace 줄에 "▦"(새 데이터베이스), teamspace 화면에 "+ 새 데이터베이스". 멤버만 보는지는 멤버가 아닌 동료의
    // 세션으로 표 화면을 받아 본다.
    const dbMate = await joinAs(workspaceId, await createUser('표 동료'), 'member')
    const dbTeamName = `표팀 ${Date.now()}`
    const dbTeam = (await (await fetch(teamspacesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ name: dbTeamName }) })).json()).teamspace.id
    const tsRow = `[data-testid="sidebar-teamspace"][data-teamspace-id="${dbTeam}"]`
    const dbPageAs = (actor, id) => fetch(`${BASE}/w/${workspaceId}/db/${id}`, { headers: { cookie: `nc_session=${actor.token}` } })
    const clickOnSel = clickReady // 도구-9 — 공용 도우미(맨 위 요소 · 자리 멈춤을 본다)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
    await waitFor(`!!document.querySelector('${tsRow} [data-testid="sidebar-teamspace-add-database"]')`, 15000)
    await clickOnSel(`${tsRow} [data-testid="sidebar-teamspace-add-database"]`)
    check('★ 사이드바의 teamspace ▦ 로 새 데이터베이스 — 표가 열리고 그 teamspace 아래에 선다',
      await waitFor(`location.pathname.includes('/db/') && !!document.querySelector('${tsRow} a[href="' + location.pathname + '"]')`, 15000),
      await evaluate('location.pathname'))
    const firstDb = await evaluate(`location.pathname.split('/db/')[1]?.split('/')[0] ?? ''`)
    check('★ 멤버가 아닌 동료는 그 표를 못 연다 (접근 요청 화면 — RQ-2) — 만든 사람은 연다',
      (await shownNoAccess(await dbPageAs(dbMate, firstDb))) && (await fetch(`${BASE}/w/${workspaceId}/db/${firstDb}`, { headers: authed })).status === 200)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/teamspaces/${dbTeam}` })
    await waitFor(`!!document.querySelector('[data-testid="new-database"]')`, 15000)
    check('teamspace 화면의 데이터베이스 목록에 선다',
      await evaluate(`!!document.querySelector('[data-testid="teamspace-databases"] a[href$="/db/${firstDb}"]')`))
    await clickOnSel('[data-testid="new-database"]')
    check('teamspace 화면의 "+ 새 데이터베이스" 로도 만든다 — 그 teamspace 아래에 선다',
      await waitFor(`location.pathname.includes('/db/') && !location.pathname.includes(${JSON.stringify(firstDb)})
          && !!document.querySelector('${tsRow} a[href="' + location.pathname + '"]')`, 15000),
      await evaluate('location.pathname'))

    const denied = await fetch(`${BASE}/api/workspaces/${workspaceId}/databases`, {
      method: 'POST', headers: { ...json, cookie: `nc_session=${dbMate.token}` }, body: JSON.stringify({ teamspaceId: dbTeam }),
    })
    check('멤버가 아니면 그 teamspace 에 표를 못 둔다 (404)', denied.status === 404, String(denied.status))
    // 마지막 만들기의 refresh 가 끝나기 전에 다음 절이 화면을 옮기지 않게 한다(§6).
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
