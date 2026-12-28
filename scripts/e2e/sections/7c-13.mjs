import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, createUser, evaluate, joinAs, narrowMovePicker, pagesUrl, sectionIf, sectionThrew, send,
    shownNoAccess, teamspacesUrl, waitFor, workspaceId,
  } = e2e

  if (sectionIf('이동 전 영향 미리보기 (7c-13 · F-06-20)')) { try {
    // 소유자(브라우저 세션)가 teamspace 의 페이지를 개인으로 옮기려 한다 → 미리보기가 누가 못 보게 되는지와, 따로 공유된 하위
    // 페이지가 여전히 열려 있다는 것을 말하고 한 번 더 묻는다. 볼 수 있는 사람이 그대로인 이동은 묻지 않는다. 자기 데이터를
    // 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const mateName = `미리보기 동료 ${stamp}`
    const mate = await joinAs(workspaceId, await createUser(mateName), 'member')
    const outsider = await joinAs(workspaceId, await createUser(`하위 손님 ${stamp}`), 'restricted_member')
    const cookieOf = (actor) => ({ cookie: `nc_session=${actor.token}` })
    const team = (await (await fetch(teamspacesUrl, {
      method: 'POST', headers: authed, body: JSON.stringify({ name: `미리보기팀 ${stamp}`, visibility: 'closed' }),
    })).json()).teamspace.id
    await fetch(`${teamspacesUrl}/${team}/members`, {
      method: 'POST', headers: authed, body: JSON.stringify({ principal: { type: 'user', id: mate.userId }, role: 'member' }),
    })
    const doc = (await (await fetch(pagesUrl, {
      method: 'POST', headers: authed, body: JSON.stringify({ teamspaceId: team, title: '옮길 팀 문서' }),
    })).json()).page.id
    const child = (await (await fetch(pagesUrl, {
      method: 'POST', headers: authed, body: JSON.stringify({ parentPageId: doc, title: '따로 공유한 하위' }),
    })).json()).page.id
    await fetch(`${pagesUrl}/${child}/access`, {
      method: 'POST', headers: authed,
      body: JSON.stringify({ action: 'grant', principal: { type: 'user', id: outsider.userId }, level: 'view' }),
    })
    const openPicker = async () => {
      for (let i = 0; i < 5; i += 1) {
        await clickSelector('[data-testid="move-open"]')
        if (await waitFor(`!!document.querySelector('[data-testid="move-picker"]')`, 3000)) return true
      }
      return false
    }

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${doc}` })
    await waitFor(`!!document.querySelector('[data-testid="move-open"]')`, 15000)
    await openPicker()
    await waitFor(`!!document.querySelector('[data-testid="move-to-private"]')`, 5000)
    await clickSelector('[data-testid="move-to-private"]')
    const loseLine = `document.querySelector('[data-testid="move-preview-lose"]')?.textContent ?? ''`
    check('★ 볼 수 있는 사람이 바뀌면 옮기기 전에 묻는다 — 누가 못 보게 되는지 이름으로',
      await waitFor(`(${loseLine}).includes(${JSON.stringify(mateName)})`, 10000),
      await evaluate(`document.querySelector('[data-testid="move-preview"]')?.textContent ?? document.querySelector('[data-testid="move-error"]')?.textContent ?? '미리보기 없음'`))
    check('★ 따로 공유된 하위 페이지는 옮겨도 여전히 열려 있다고 말한다',
      await evaluate(`(document.querySelector('[data-testid="move-preview-below"]')?.textContent ?? '').includes('하위 페이지 1개')`))
    check('묻는 동안에는 아직 옮기지 않았다 — 동료가 연다',
      (await fetch(`${BASE}/w/${workspaceId}/${doc}`, { headers: cookieOf(mate) })).status === 200)

    await clickSelector('[data-testid="move-preview-cancel"]')
    check('"다른 곳 고르기" 는 목록으로 돌아간다',
      await waitFor(`!document.querySelector('[data-testid="move-preview"]') && !!document.querySelector('[data-testid="move-to-private"]')`, 5000))

    await clickSelector('[data-testid="move-to-private"]')
    await waitFor(`!!document.querySelector('[data-testid="move-preview-confirm"]')`, 10000)
    await clickSelector('[data-testid="move-preview-confirm"]')
    check('★ 확인하면 옮긴다 — 동료는 못 보고 · 하위의 손님은 미리보기가 말한 대로 여전히 본다',
      (await waitFor(`!document.querySelector('[data-testid="move-picker"]')`, 15000))
        && (await shownNoAccess(await fetch(`${BASE}/w/${workspaceId}/${doc}`, { headers: cookieOf(mate) })))
        && (await fetch(`${BASE}/w/${workspaceId}/${child}`, { headers: cookieOf(outsider) })).status === 200)

    // 볼 수 있는 사람이 그대로인 이동은 묻지 않는다 — 워크스페이스 최상위의 한 페이지를 다른 최상위 페이지 밑으로.
    const lone = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `혼자 옮길 문서 ${stamp}` }) })).json()).page.id
    const home = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title: `받을 문서 ${stamp}` }) })).json()).page.id
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${lone}` })
    await waitFor(`!!document.querySelector('[data-testid="move-open"]')`, 15000)
    await openPicker()
    await narrowMovePicker(String(stamp))
    const homeOption = `[data-testid="move-to-page"][data-page-id="${home}"]`
    await waitFor(`!!document.querySelector('${homeOption}')`, 5000)
    await clickSelector(homeOption)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const settled = await waitFor(`!document.querySelector('[data-testid="move-picker"]') || !!document.querySelector('[data-testid="move-preview"]')`, 15000)
    check('볼 수 있는 사람이 그대로인 이동은 묻지 않고 곧바로 옮긴다',
      settled && !(await evaluate(`!!document.querySelector('[data-testid="move-preview"]')`))
        && (await dbQuery(`SELECT parent_id FROM block WHERE id = $1`, [lone]))[0]?.parent_id === home)
    // 옮기기의 refresh 가 끝나기 전에 다음 절이 화면을 옮기지 않게 한다(§6).
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
