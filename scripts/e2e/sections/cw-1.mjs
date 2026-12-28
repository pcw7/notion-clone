import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, createUser, ctx, evaluate, joinAs, move, press, readRes, rect, release, sectionIf,
    sectionThrew, send, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('표 컬럼 폭 끌기 · 머리 끌어 순서 · 메뉴 옮기기 · 줄바꿈 (CW-1 · F-04-02)')) { try {
    // 정본 [보강 CW-1]. 머리 칸 오른쪽 끝 손잡이로 폭을 끌고 · 이름 자리를 끌어 순서를 바꾸고 · 메뉴로 한 칸씩 옮기고 · 줄바꿈을 켠다 — 모두 새로고침 뒤에도
    // 남는다(뷰의 한 행 UPDATE). 편집 권한이 없는 사람에게는 손잡이가 없다.
    const { textRun } = await import(new URL('../../../src/lib/contracts/rich-text.ts', import.meta.url).href)
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now()
    const created = (await readRes(await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `컬럼폭${stamp}`, privateTop: true }) }))).body?.database
    const dbId = created?.id
    const ds = created?.dataSourceId
    const viewId = created?.defaultViewId
    const addProp = async (name, type) => (await readRes(await fetch(`${apiUrl}/data-sources/${ds}/properties`, { method: 'POST', headers: authed, body: JSON.stringify({ name, type }) }))).body
    await addProp('수량', 'number')
    const schema = await addProp('메모', 'rich_text')
    const props = schema?.schema?.properties ?? []
    const idOf = (name) => props.find((p) => p.name === name)?.id
    const titleId = idOf('이름')
    const qty = idOf('수량')
    const memo = idOf('메모')
    const longText = '가나다라 마바사 아자차카 타파하 '.repeat(14)
    await fetch(`${apiUrl}/views/${viewId}/rows`, {
      method: 'POST', headers: authed,
      body: JSON.stringify({ cells: [
        { propertyId: titleId, value: { type: 'title', title: [textRun('첫 행')] } },
        { propertyId: memo, value: { type: 'rich_text', rich_text: [textRun(longText)] } },
      ] }),
    })
    const TH = (id) => `th[data-property-id="${id}"]`
    const HANDLE = (id) => `[data-testid="db-column-resize"][data-property-id="${id}"]`
    const thWidth = (id) => evaluate(`document.querySelector(${JSON.stringify(TH(id))})?.getBoundingClientRect().width ?? null`)
    const order = () => evaluate(`[...document.querySelectorAll('thead th[data-property-id]')].map((t) => t.dataset.propertyId)`)
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}` })
      await waitFor(`document.querySelectorAll('thead th[data-property-id]').length === 3`, 15000)
      await waitSteady(HANDLE(memo))
    }
    const dragFrom = async (sx, sy, tx, ty, { drop = true } = {}) => {
      await move(sx, sy)
      await press(sx, sy)
      for (let i = 1; i <= 10; i += 1) {
        await move(sx + ((tx - sx) * i) / 10, sy + ((ty - sy) * i) / 10, true)
        await sleep(16)
      }
      if (drop) {
        await release(tx, ty)
        await sleep(200)
      }
    }
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      await open()
      check('★ 구조를 고칠 수 있는 사람의 머리 칸마다 폭 손잡이가 있다 — separator · 세로 · 이름 · 범위(40~2000)',
        await evaluate(`(() => { const h = document.querySelector(${JSON.stringify(HANDLE(memo))}); return !!h && document.querySelectorAll('[data-testid="db-column-resize"]').length === 3
            && h.getAttribute('role') === 'separator' && h.getAttribute('aria-orientation') === 'vertical' && h.getAttribute('aria-label') === '메모 폭'
            && h.getAttribute('aria-valuemin') === '40' && h.getAttribute('aria-valuemax') === '2000' && h.tabIndex === 0 && h.closest('th') !== null })()`))

      // ① 폭 끌기 — 놓을 때 한 번 저장 · 새로고침 뒤에도
      const w0 = await thWidth(memo)
      const hr = await rect(HANDLE(memo))
      await dragFrom(hr.x + hr.w / 2, hr.y + hr.h / 2, hr.x + hr.w / 2 + 80, hr.y + hr.h / 2)
      const w1 = await thWidth(memo)
      check('★ 손잡이를 끌면 그 컬럼의 폭이 늘어난다(+80px ±2)', Math.abs(w1 - (w0 + 80)) <= 2, `${w0} → ${w1}`)
      await sleep(500)
      await open()
      const w2 = await thWidth(memo)
      check('★ 새로고침해도 그 폭이다(±2px) — 서버에 저장됐다', Math.abs(w2 - w1) <= 2, `${w1} → ${w2}`)
      check('손잡이 끌기가 머리 메뉴를 열지 않는다', !(await evaluate(`!!document.querySelector('[data-testid="db-column-menu"][aria-expanded="true"]')`)))
      // 키보드 — →→ 로 32px, 멈춘 뒤 저장
      await evaluate(`document.querySelector(${JSON.stringify(HANDLE(memo))}).focus()`)
      for (let i = 0; i < 2; i += 1) {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 })
      }
      const wk = await thWidth(memo)
      check('→ 키로 16px 씩 넓어진다(두 번 = 32px)', Math.abs(wk - (w2 + 32)) <= 2, `${w2} → ${wk}`)
      await sleep(900)
      await open()
      check('키보드로 바꾼 폭도 멈춘 뒤 저장된다', Math.abs((await thWidth(memo)) - wk) <= 2, `${wk} → ${await thWidth(memo)}`)

      // ② 머리의 이름 자리를 끌어 순서 — 수량을 메모 뒤(맨 끝)로
      const before = await order()
      check('처음 순서는 이름 · 수량 · 메모', same(before, [titleId, qty, memo]), JSON.stringify(before))
      const grab = await rect(`${TH(qty)} [data-testid="db-column-grab"]`)
      const memoTh = await rect(TH(memo))
      await dragFrom(grab.x + grab.w / 2, grab.y + grab.h / 2, memoTh.x + memoTh.w - 12, grab.y + grab.h / 2, { drop: false })
      check('끄는 동안 놓을 자리 표시선이 메모 칸 뒤쪽에 서고 끌던 칸은 흐려진다',
        await evaluate(`document.querySelector(${JSON.stringify(TH(memo))})?.dataset.colDrop === 'after' && document.querySelector(${JSON.stringify(TH(qty))})?.dataset.colDragging === 'true'`))
      await release(memoTh.x + memoTh.w - 12, grab.y + grab.h / 2)
      check('★ 놓으면 순서가 바뀐다 — 이름 · 메모 · 수량(낙관적)', await waitFor(`JSON.stringify([...document.querySelectorAll('thead th[data-property-id]')].map((t) => t.dataset.propertyId)) === ${JSON.stringify(JSON.stringify([titleId, memo, qty]))}`, 3000), JSON.stringify(await order()))
      await sleep(500)
      await open()
      check('★ 새로고침해도 그 순서다 — 뷰의 컬럼 순서(view_property.order_idx)', same(await order(), [titleId, memo, qty]), JSON.stringify(await order()))
      // 제자리에 놓기 — 요청 없이 순서 그대로
      const g2 = await rect(`${TH(memo)} [data-testid="db-column-grab"]`)
      await dragFrom(g2.x + g2.w / 2, g2.y + g2.h / 2, g2.x + g2.w / 2 + 6, g2.y + g2.h / 2)
      check('자기 자리에 놓으면 순서가 그대로다', same(await order(), [titleId, memo, qty]))

      // ③ 메뉴 "오른쪽으로 옮기기" — 메모를 수량 뒤로 · 양 끝에서는 비활성
      const openMenu = async (id) => {
        await waitHydrated(`${TH(id)} [data-testid="db-column-menu"]`)
        await clickSelector(`${TH(id)} [data-testid="db-column-menu"]`)
        return waitFor(`!!document.querySelector('[data-testid="db-column-move-right"]')`, 4000)
      }
      check('메뉴가 열린다', await openMenu(memo))
      await clickSelector('[data-testid="db-column-move-right"]')
      check('★ 메뉴의 "오른쪽으로 옮기기" — 이름 · 수량 · 메모', await waitFor(`JSON.stringify([...document.querySelectorAll('thead th[data-property-id]')].map((t) => t.dataset.propertyId)) === ${JSON.stringify(JSON.stringify([titleId, qty, memo]))}`, 3000), JSON.stringify(await order()))
      await sleep(500)
      await open()
      check('★ 메뉴로 옮긴 순서도 새로고침 뒤에 남는다', same(await order(), [titleId, qty, memo]), JSON.stringify(await order()))
      await openMenu(memo)
      check('맨 오른쪽 컬럼은 "오른쪽으로 옮기기"가 비활성이고 "왼쪽으로"는 활성이다',
        await evaluate(`document.querySelector('[data-testid="db-column-move-right"]')?.disabled === true && document.querySelector('[data-testid="db-column-move-left"]')?.disabled === false`))

      // ④ 줄바꿈 — 같은 메뉴에서 켠다
      const rowH = () => evaluate(`document.querySelector('tbody tr[data-row-id]')?.getBoundingClientRect().height ?? null`)
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await waitFor(`!document.querySelector('[data-testid="db-column-wrap"]')`, 2000)
      const h0 = await rowH()
      check('줄바꿈 전 긴 글 셀은 자르고 행은 낮다(data-wrap 없음)', (await evaluate(`!document.querySelector('td[data-property-id="${memo}"]')?.hasAttribute('data-wrap')`)) && h0 < 60, String(h0))
      await openMenu(memo)
      check('"줄바꿈"은 menuitemcheckbox 이고 꺼져 있다', await evaluate(`(() => { const b = document.querySelector('[data-testid="db-column-wrap"]'); return b?.getAttribute('role') === 'menuitemcheckbox' && b.getAttribute('aria-checked') === 'false' })()`))
      await clickSelector('[data-testid="db-column-wrap"]')
      check('★ 줄바꿈을 켜면 긴 글 셀이 data-wrap="true" 이고 행 높이가 늘어난다',
        await waitFor(`document.querySelector('td[data-property-id="${memo}"]')?.dataset.wrap === 'true'`, 3000) && (await rowH()) > h0 + 20, `${h0} → ${await rowH()}`)
      await sleep(500)
      await open()
      check('★ 새로고침해도 줄바꿈이 켜져 있고 행이 높다', (await evaluate(`document.querySelector('td[data-property-id="${memo}"]')?.dataset.wrap === 'true'`)) && (await rowH()) > h0 + 20, String(await rowH()))
      check('다른 컬럼의 칸에는 data-wrap 이 없다', await evaluate(`!document.querySelector('td[data-property-id="${qty}"]')?.hasAttribute('data-wrap')`))

      // ⑤ 서버 범위 — 라우트가 invalid_width(400)로 거부한다
      const bad = await readRes(await fetch(`${apiUrl}/views/${viewId}/columns/${memo}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ width: 5000 }) }))
      check('범위 밖 폭은 400 invalid_width', bad.status === 400 && bad.body?.error === 'invalid_width', JSON.stringify(bad))

      // ⑥ 편집 권한이 없는 사람 — 손잡이 · 머리 메뉴가 없다(서버가 그린 화면)
      const reader = await joinAs(workspaceId, await createUser(`폭 독자 ${stamp}`), 'member')
      const shared = await aclMod.grantAccess(ctx, dbId, { type: 'user', id: reader.userId }, 'view')
      const readerHtml = await (await fetch(`${BASE}/w/${workspaceId}/db/${dbId}`, { headers: { cookie: `nc_session=${reader.token}` } })).text()
      const ownerHtml = await (await fetch(`${BASE}/w/${workspaceId}/db/${dbId}`, { headers: { cookie: authed.cookie } })).text()
      // 머리 메뉴 단추는 있다(HM-1 — 필터 하나 · 나만의 필터). 메뉴의 항목은 "컬럼 고정" · HM-1 절이 본다
      check('★ 볼 수만 있는 사람에게는 폭 손잡이가 없다(소유자에게는 있다)',
        shared.ok && readerHtml.includes('data-testid="db-table"') && !readerHtml.includes('data-testid="db-column-resize"')
          && ownerHtml.includes('data-testid="db-column-resize"'),
        JSON.stringify([shared.ok, readerHtml.includes('data-testid="db-table"'), readerHtml.includes('data-testid="db-column-resize"'), ownerHtml.includes('data-testid="db-column-resize"')]))
      check('볼 수만 있는 사람에게도 줄바꿈은 보인다(저장된 설정) — data-wrap', readerHtml.includes('data-wrap="true"'))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
