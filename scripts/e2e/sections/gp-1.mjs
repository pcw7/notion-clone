import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, check, clickSelector, createBareWorkspace, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session, waitFor,
    waitHydrated,
  } = e2e

  if (sectionIf('접근하는 페이지가 없는 게스트 (GP-1 · F-06-09)')) { try {
    // 게스트 둘 — 하나는 페이지를 받았고, 하나는 초대 뒤 부여를 거둬 멤버십만 남았다. 소유자의 설정 사람 절 게스트 패널에 없는 쪽의 줄에 "접근하는 페이지 없음" ·
    // 목록 위에 "접근하는 페이지가 없는 게스트 1명 · 모두 내보내기"(두 번 누른다) → "1명을 내보냈습니다" → 없는 쪽만 빠지고 있는 쪽은 남는다. 이 판의 워크스페이스는
    // 모든 절이 함께 쓰므로 다른 절이 남긴 게스트까지 내보내지 않게 따로 만든 워크스페이스를 쓴다. 끝에 만든 사람을 치운다.
    const stamp = Date.now() % 100000
    const workspaceId = await createBareWorkspace(`화면 게스트 ${stamp}`)
    const owner = await joinAs(workspaceId, await createUser(`게스트 소유자 ${stamp}`), 'owner')
    const asOwner = { ...json, cookie: `nc_session=${owner.token}` }
    const pagesUrl = `${BASE}/api/workspaces/${workspaceId}/pages`
    const makeDoc = async (title) => (await (await fetch(pagesUrl, { method: 'POST', headers: asOwner, body: JSON.stringify({ title }) })).json()).page.id
    const keepName = `받은 손님 ${stamp}`
    const dropName = `빈 손님 ${stamp}`
    const keep = await createUser(keepName)
    const drop = await createUser(dropName)
    const keepDoc = await makeDoc(`손님이 받은 문서 ${stamp}`)
    const dropDoc = await makeDoc(`부여를 거둘 문서 ${stamp}`)
    const invited = await Promise.all([[keep, keepDoc], [drop, dropDoc]].map(([who, doc]) =>
      fetch(`${pagesUrl}/${doc}/guests`, { method: 'POST', headers: asOwner, body: JSON.stringify({ email: who.email, level: 'view' }) })))
    const revoked = await fetch(`${pagesUrl}/${dropDoc}/access`, {
      method: 'POST', headers: asOwner, body: JSON.stringify({ action: 'revoke', principal: { type: 'user', id: drop.userId } }),
    })
    check('전제 — 게스트 둘을 들였고 한 사람의 부여를 거뒀다', invited.every((r) => r.ok) && revoked.ok, `${invited.map((r) => r.status)} · ${revoked.status}`)

    const row = (id) => `[data-testid="guest-row"][data-user-id="${id}"]`
    const COUNT = '[data-testid="guest-no-access-count"]'
    const text = (selector) => evaluate(`(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '').trim()`)
    try {
      await send('Network.setCookie', { name: 'nc_session', value: owner.token, domain: 'localhost', path: '/', httpOnly: true })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=workspace.people` })
      check('★ 접근하는 페이지가 없는 쪽의 줄에만 "접근하는 페이지 없음" · 목록 위에 "접근하는 페이지가 없는 게스트 1명"',
        (await waitFor(`!!document.querySelector('${row(drop.userId)}') && !!document.querySelector('${row(keep.userId)}')`, 15000))
          && (await text(`${row(drop.userId)} [data-testid="guest-row-no-access"]`)) === '접근하는 페이지 없음'
          && !(await evaluate(`!!document.querySelector('${row(keep.userId)} [data-testid="guest-row-no-access"]')`))
          && (await text(COUNT)) === '접근하는 페이지가 없는 게스트 1명',
        await evaluate(`document.querySelector('[data-testid="guest-panel"]')?.textContent ?? '(패널 없음)'`))

      await waitHydrated('[data-testid="guest-no-access-remove"]', 15000)
      let asked = false
      for (let i = 0; i < 10 && !asked; i += 1) {
        await clickSelector('[data-testid="guest-no-access-remove"]')
        asked = await waitFor(`!!document.querySelector('[data-testid="guest-no-access-confirm"]')`, 500)
      }
      check('모두 내보내기는 한 번 더 묻는다 — 다시 초대받아야 들어온다고 말한다',
        asked && (await text('[data-testid="guest-no-access"]')).includes('다시 초대받아야'))
      await clickSelector('[data-testid="guest-no-access-confirm"]')
      check('★ 확인하면 없는 쪽만 빠지고 · 있는 쪽은 남고 · "1명을 내보냈습니다" · 안내 줄은 사라진다',
        await waitFor(`!document.querySelector('${row(drop.userId)}') && !!document.querySelector('${row(keep.userId)}')
            && (document.querySelector('[data-testid="guest-notice"]')?.textContent ?? '').includes('1명을 내보냈습니다')
            && !document.querySelector('[data-testid="guest-no-access"]')`, 15000),
        await evaluate(`document.querySelector('[data-testid="guest-error"]')?.textContent ?? ''`))
      const members = await fetch(`${BASE}/api/workspaces/${workspaceId}/guests`, { headers: asOwner })
      check('서버 목록에도 받은 손님만 남는다',
        members.ok && (await members.json()).guests.map((g) => g.userId).join() === keep.userId)
    } finally {
      // 만든 사람을 치운다 — 뒤 절의 개수를 깨지 않는다(워크스페이스는 따로지만 브라우저 세션은 소유자로 되돌린다)
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
      await fetch(`${BASE}/api/workspaces/${workspaceId}/guests/${keep.userId}`, { method: 'DELETE', headers: asOwner }).catch(() => {})
    }
    // 내보내기의 refresh 가 끝나기 전에 다음 절이 화면을 옮기지 않게 한다(§6).
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
