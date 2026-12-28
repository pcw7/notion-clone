import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, createUser, ctx, evaluate, joinAs, readRes, sectionIf, sectionThrew, send, session,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('컬럼 고정 (FZ-1 · F-04-02)')) { try {
    // 정본 [보강 FZ-1]. 폭을 넓힌 글 컬럼 여럿 · 1280px 창 → 둘째 컬럼 메뉴의 "여기까지 고정" → 표 상자를 가로로 굴린다 → 고정 컬럼은 그대로 · 나머지는 움직인다 →
    // 새로고침 뒤에도 → "고정 풀기" → 굴리면 제목 칸도 움직인다 → 375px 창에서는 고정하지 않는다 → 서버 범위 · 보기만 되는 사람.
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now()
    const created = (await readRes(await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `고정${stamp}`, privateTop: true }) }))).body?.database
    const dbId = created?.id
    const ds = created?.dataSourceId
    const viewId = created?.defaultViewId
    const addProp = async (name, type) => (await readRes(await fetch(`${apiUrl}/data-sources/${ds}/properties`, { method: 'POST', headers: authed, body: JSON.stringify({ name, type }) }))).body
    let schema = null
    for (const name of ['글1', '글2', '글3', '글4']) schema = await addProp(name, 'rich_text')
    const props = schema?.schema?.properties ?? []
    const idOf = (name) => props.find((p) => p.name === name)?.id
    const titleId = idOf('이름')
    const text1 = idOf('글1')
    const text2 = idOf('글2')
    const setWidth = (id, width) => fetch(`${apiUrl}/views/${viewId}/columns/${id}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ width }) })
    await setWidth(titleId, 200)
    await setWidth(text1, 200)
    for (const name of ['글2', '글3', '글4']) await setWidth(idOf(name), 400)
    await fetch(`${apiUrl}/views/${viewId}/rows`, {
      method: 'POST', headers: authed,
      body: JSON.stringify({ cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('첫 행')] } }] }),
    })
    const TH = (id) => `th[data-property-id="${id}"]`
    const TD = (id) => `tbody td[data-property-id="${id}"]`
    const SCROLL = '[data-testid="db-table-scroll"]'
    const leftOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect().left ?? null`)
    const frozenCount = () => evaluate(`document.querySelectorAll('thead th[data-frozen="true"]').length`)
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}` })
      await waitFor(`document.querySelectorAll('thead th[data-property-id]').length === 5`, 15000)
      await waitHydrated(`${TH(text1)} [data-testid="db-column-menu"]`)
    }
    const scrollTo = async (x) => {
      await evaluate(`document.querySelector(${JSON.stringify(SCROLL)}).scrollLeft = ${x}`)
      await sleep(150)
      return evaluate(`document.querySelector(${JSON.stringify(SCROLL)}).scrollLeft`)
    }
    // 메뉴를 여는 첫 클릭은 하이드레이션 전이면 버려진다 — 설 때까지 3번까지 다시 누른다
    const openMenu = async (id, testId) => {
      for (let i = 0; i < 3; i += 1) {
        await clickSelector(`${TH(id)} [data-testid="db-column-menu"]`)
        if (await waitFor(`!!document.querySelector('[data-testid="${testId}"]')`, 2000)) return true
      }
      return false
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      await open()
      check('처음에는 고정된 컬럼이 없다', (await frozenCount()) === 0)
      const home = await leftOf(TH(titleId)) // 굴리기 전 제목 머리의 left
      const maxScroll = await scrollTo(600)
      check('표 상자가 가로로 굴러간다(≥ 400px)', maxScroll >= 400, String(maxScroll))
      const unfrozenAt = await leftOf(TH(titleId)) // 고정 전에는 제목 칸도 굴린 만큼 왼쪽으로 간다
      check('고정 전에는 제목 칸도 굴린 만큼 움직인다', home - unfrozenAt >= 400, JSON.stringify([home, unfrozenAt]))
      await scrollTo(0)

      // ① 둘째 컬럼(글1)의 메뉴 — "여기까지 고정"만 있고 "고정 풀기"는 없다
      check('메뉴가 열린다', await openMenu(text1, 'db-column-freeze'))
      check('"고정 풀기"는 아직 없다', await evaluate(`!document.querySelector('[data-testid="db-column-unfreeze"]')`))
      await clickSelector('[data-testid="db-column-freeze"]')
      check('★ "여기까지 고정" — 앞의 두 컬럼(제목 · 글1)이 고정된다(data-frozen)', await waitFor(`document.querySelectorAll('thead th[data-frozen="true"]').length === 2`, 4000), String(await frozenCount()))
      check('고정된 것은 머리 · 칸 · 집계 줄 모두다',
        await evaluate(`document.querySelectorAll('tbody td[data-frozen="true"]').length === 2 && document.querySelectorAll('tfoot td[data-frozen="true"]').length === 2`))
      check('고정된 칸은 sticky 이고 왼쪽 오프셋은 앞 컬럼 폭의 합이다(제목 0 · 글1 = 제목 폭)',
        await evaluate(`(() => { const a = document.querySelector(${JSON.stringify(TH(titleId))}); const b = document.querySelector(${JSON.stringify(TH(text1))});
            return getComputedStyle(a).position === 'sticky' && getComputedStyle(b).position === 'sticky' && a.style.left === '0px'
              && Math.abs(parseFloat(b.style.left) - a.getBoundingClientRect().width) <= 1 })()`))

      // ② 굴려도 고정 컬럼은 그대로 · 나머지는 움직인다
      const t0 = await leftOf(TH(titleId))
      const c0 = await leftOf(TH(text1))
      const td0 = await leftOf(TD(titleId))
      const g0 = await leftOf(TH(text2))
      const shifted = await scrollTo(600)
      const t1 = await leftOf(TH(titleId))
      const c1 = await leftOf(TH(text1))
      const td1 = await leftOf(TD(titleId))
      const g1 = await leftOf(TH(text2))
      check('★ 굴려도 고정 컬럼 머리 · 칸의 left 는 그대로다', Math.abs(t1 - t0) <= 1 && Math.abs(c1 - c0) <= 1 && Math.abs(td1 - td0) <= 1, JSON.stringify([t0, t1, c0, c1, td0, td1]))
      check('★ 고정 안 된 컬럼은 굴린 만큼 왼쪽으로 움직인다', Math.abs(g0 - g1 - shifted) <= 2 && shifted >= 400, JSON.stringify([g0, g1, shifted]))

      // ③ 새로고침 뒤에도
      await sleep(500)
      await open()
      check('★ 새로고침해도 고정이다 — 뷰의 고정 경계(frozen_upto_property_id)에 저장됐다', await waitFor(`document.querySelectorAll('thead th[data-frozen="true"]').length === 2`, 5000), String(await frozenCount()))

      // ③-2 컬럼을 옮기면 고정이 따라간다 — 경계는 속성 id(포인터)다. 글1 을 왼쪽으로 옮기면 글1 이 맨 앞이고 고정은 그 하나뿐이다
      check('옮기기 메뉴가 열린다', await openMenu(text1, 'db-column-move-left'))
      await clickSelector('[data-testid="db-column-move-left"]')
      check('★ 컬럼을 옮기면 고정이 그 컬럼을 따라간다(맨 앞 글1 하나만 고정)',
        await waitFor(`(() => { const f = [...document.querySelectorAll('thead th[data-frozen="true"]')].map((t) => t.dataset.propertyId); return f.length === 1 && f[0] === ${JSON.stringify(text1)}
            && document.querySelector('thead th[data-property-id]').dataset.propertyId === ${JSON.stringify(text1)} })()`, 4000), String(await frozenCount()))
      await sleep(500)
      await open()
      check('옮긴 뒤의 고정도 새로고침 뒤에 남는다', await waitFor(`document.querySelectorAll('thead th[data-frozen="true"]').length === 1`, 5000), String(await frozenCount()))

      // ④ 고정 풀기 — 이 컬럼이 이미 고정 범위 안이라 "여기까지 고정"은 없고 "고정 풀기"만 선다
      check('메뉴가 다시 열린다', await openMenu(text1, 'db-column-unfreeze'))
      check('이 자리까지가 고정이면 "여기까지 고정"은 없다', await evaluate(`!document.querySelector('[data-testid="db-column-freeze"]')`))
      await clickSelector('[data-testid="db-column-unfreeze"]')
      check('★ "고정 풀기" — 고정된 컬럼이 없다', await waitFor(`document.querySelectorAll('thead th[data-frozen="true"]').length === 0`, 4000), String(await frozenCount()))
      const s2 = await scrollTo(600)
      const t2 = await leftOf(TH(text1)) // 옮긴 뒤 맨 앞 컬럼(글1) — 고정을 풀면 이 칸도 굴린 만큼 움직인다
      check('★ 풀고 굴리면 맨 앞 칸도 움직인다', s2 >= 400 && home - t2 >= 400, JSON.stringify([s2, home, t2]))
      await sleep(500)
      await open()
      check('풀기도 새로고침 뒤에 남는다', (await frozenCount()) === 0)

      // ⑤ 서버 범위 — 라우트가 invalid_layout(400)로 거부한다 · 저장값은 그대로
      for (const bad of ['no-such-property', 7]) {
        const res = await readRes(await fetch(`${apiUrl}/views/${viewId}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ frozenUptoPropertyId: bad }) }))
        check(`살아 있는 속성이 아닌 ${JSON.stringify(bad)} 은 400 invalid_layout`, res.status === 400 && res.body?.error === 'invalid_layout', JSON.stringify(res))
      }

      // ⑥ 좁은 화면(375px) — 저장은 되어 있어도 고정하지 않는다
      const ok2 = await readRes(await fetch(`${apiUrl}/views/${viewId}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ frozenUptoPropertyId: titleId }) }))
      check('API 로 제목까지의 고정(앞의 두 컬럼 — 글1 · 제목)을 저장한다', ok2.status === 200 && ok2.body?.view?.frozenUptoPropertyId === titleId, JSON.stringify(ok2).slice(0, 200))
      await open()
      check('1280px 에서는 저장된 고정이 그려진다', await waitFor(`document.querySelectorAll('thead th[data-frozen="true"]').length === 2`, 5000), String(await frozenCount()))
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      await sleep(600)
      check('★ 375px 창에서는 고정하지 않는다(저장값은 그대로)', await waitFor(`document.querySelectorAll('thead th[data-frozen="true"]').length === 0`, 4000), String(await frozenCount()))
      check('좁은 화면에서는 머리가 sticky 가 아니다', await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(TH(titleId))})).position !== 'sticky'`))
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
      check('창을 넓히면 다시 선다', await waitFor(`document.querySelectorAll('thead th[data-frozen="true"]').length === 2`, 5000), String(await frozenCount()))

      // ⑦ 보기만 되는 사람 — 바꾸지 못한다 · 머리 메뉴가 없다
      const reader = await joinAs(workspaceId, await createUser(`고정 독자 ${stamp}`), 'member')
      const shared = await aclMod.grantAccess(ctx, dbId, { type: 'user', id: reader.userId }, 'view')
      const denied = await fetch(`${apiUrl}/views/${viewId}`, { method: 'PATCH', headers: { ...authed, cookie: `nc_session=${reader.token}` }, body: JSON.stringify({ frozenUptoPropertyId: null }) })
      check('★ 보기만 되는 사람의 변경은 거부된다', shared.ok && denied.status >= 400 && denied.status < 500, String(denied.status))
      const readerHtml = await (await fetch(`${BASE}/w/${workspaceId}/db/${dbId}`, { headers: { cookie: `nc_session=${reader.token}` } })).text()
      // HM-1 — 보기만 되는 사람의 머리 메뉴에는 필터 하나만 선다(고정 · 정렬 · 이름 바꾸기 항목이 없다)
      let readerItems = null
      try {
        await send('Network.setCookie', { name: 'nc_session', value: reader.token, domain: 'localhost', path: '/', httpOnly: true })
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}` })
        await waitHydrated(`${TH(titleId)} [data-testid="db-column-menu"]`, 20000)
        await evaluate(`document.querySelector(${JSON.stringify(`${TH(titleId)} [data-testid="db-column-menu"]`)}).click()`)
        await waitFor(`!!document.querySelector('[data-testid="db-column-menu-panel"] [role^="menuitem"]')`, 8000)
        readerItems = await evaluate(`[...document.querySelectorAll('[data-testid="db-column-menu-panel"] [role^="menuitem"]')].map((e) => e.dataset.testid).join(' ')`)
      } finally {
        await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
      }
      check('보기만 되는 사람의 머리 메뉴에는 필터 하나뿐이다(고정 항목이 없다)', readerHtml.includes('data-testid="db-table"') && readerItems === 'db-column-filter', String(readerItems))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
