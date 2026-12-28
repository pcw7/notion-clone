import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickSelector, createUser, evaluate, joinAs, key, move, press, rect, release, sectionIf, sectionThrew, send,
    textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('하위 항목 트리의 행 끌기 (DT-1 · F-04-01)')) { try {
    // 하위 항목을 켠 표(A[a1 · a2] · B · C)에서 손잡이로 ① a2 를 a1 위로 → 서버의 자식 차례 a2 · a1 ② C 를 A 의 가운데로 → C 의 상위 항목이
    // A(서버) · 트리에서 A 밑 ③ a1 을 최상위 B 앞으로 꺼낸다 → 상위 항목 비움 · 차례 ④ A 를 자기 자식 위로 끌면 가이드가 없고 놓아도 그대로
    // ⑤ A 를 끌면 펼친 자식이 함께 끌리고 놓은 뒤에도 A 밑 ⑥ Alt+↑ 는 형제 사이로(첫 형제에서 멈춘다) · 볼 수만 있는 사람 · 정렬이 걸린 뷰는
    // 손잡이가 없다. 정본 §3.6 [보강 DT-1]. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `트리 끌기 ${stamp}`, privateTop: true })).body.database
    try {
      const view = db.defaultViewId
      const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const cell = (t) => ({ propertyId: titleProp, value: { type: 'title', title: [textRun(t)] } })
      const ids = {}
      for (const t of ['A', 'B', 'C']) ids[t] = (await api('POST', `/views/${view}/rows`, { cells: [cell(t)] })).body.row.id
      const parentProp = (await api('POST', `/data-sources/${db.dataSourceId}/sub-items`)).body.parentPropertyId
      for (const t of ['a1', 'a2']) ids[t] = (await api('POST', `/views/${view}/rows`, { cells: [cell(t)], parent: ids.A })).body.row.id
      const names = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]))
      // 서버 — 최상위 · A 의 자식 차례와 행의 상위 항목
      const serverRows = async (parent) => (await api('GET', `/views/${view}/rows${parent ? `?parent=${parent}` : ''}`)).body?.rows ?? []
      const serverOrder = async (parent) => (await serverRows(parent)).map((r) => names[r.id] ?? '?').join(' ')
      const parentOf = (rows, id) => rows.find((r) => r.id === id)?.properties?.[parentProp]?.relation?.[0]?.id ?? null
      const ROWS = `[...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')]`
      const shapeJs = `${ROWS}.map((tr) => (tr.querySelector('[data-testid="db-row-title"]')?.textContent ?? '').trim() + ':' + tr.dataset.depth).join('|')`
      const shape = () => evaluate(shapeJs)
      // 화면의 모양 + 보내기가 끝났다(표의 aria-busy 가 내려갔다)
      const settled = (expected) => waitFor(`${shapeJs} === ${JSON.stringify(expected)} && !document.querySelector('[data-testid="db-table"][aria-busy]')`, 10000)
      const GRIP = (id) => `tbody tr[data-row-id="${id}"] [data-testid="db-row-grip"]`
      const TITLE = (id) => `tbody tr[data-row-id="${id}"] td[data-property-id="${titleProp}"]`
      const LINE = `!!document.querySelector('[data-testid="db-row-drop-line"]')`
      const INSIDE = `!!document.querySelector('[data-testid="db-row-drop-inside"]')`
      const NO_GUIDE = `!${LINE.slice(2)} && !${INSIDE.slice(2)}`
      const rowRect = (id) => rect(`tbody tr[data-row-id="${id}"]`)
      // 손잡이를 잡아 y 까지 끈다(놓지 않는다) — 끌기 규칙은 지연으로 받으므로 표시를 기다리며 1px 씩 흔든다
      const grab = async (id, toY) => {
        const from = await rect(GRIP(id))
        const fx = from.x + from.w / 2
        const fy = from.y + from.h / 2
        await move(fx, fy)
        await press(fx, fy)
        for (let i = 1; i <= 10; i += 1) {
          await move(fx, fy + ((toY - fy) * i) / 10, true)
          await sleep(16)
        }
        return fx
      }
      const guideWhile = async (fx, toY, expr) => {
        for (let i = 0; i < 20; i += 1) {
          await move(fx, toY + (i % 2), true)
          if (await evaluate(expr)) return true
          await sleep(100)
        }
        return false
      }

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      await waitFor(`${shapeJs} === 'A:0|B:0|C:0'`, 15000)
      await waitHydrated(`tr[data-row-id="${ids.A}"] [data-testid="db-subitem-toggle"]`)
      await clickSelector(`tr[data-row-id="${ids.A}"] [data-testid="db-subitem-toggle"]`)
      check('전제 — 트리(A[a1 · a2] · B · C)를 폈다 · 손잡이가 행마다',
        (await settled('A:0|a1:1|a2:1|B:0|C:0')) && (await evaluate(`document.querySelectorAll('[data-testid="db-row-grip"]').length`)) === 5, await shape())

      // ① a2 를 a1 의 위쪽 가장자리로 — 같은 부모 안의 차례
      {
        const to = await rowRect(ids.a1)
        const fx = await grab(ids.a2, to.y + 3)
        const line = await guideWhile(fx, to.y + 3, `${LINE} && document.querySelector('tbody tr[data-row-id="${ids.a2}"]')?.dataset.dragging === 'true'`)
        await release(fx, to.y + 3)
        const ok = await settled('A:0|a2:1|a1:1|B:0|C:0')
        check('★ ① 자식을 형제 위로 — 가로 줄 · 놓으면 a2 · a1 · 서버의 자식 차례도', line && ok && (await serverOrder(ids.A)) === 'a2 a1',
          JSON.stringify({ line, shape: await shape(), server: await serverOrder(ids.A) }))
      }

      // ② C 를 A 의 가운데로 — A 의 마지막 자식(상위 항목이 A)
      {
        const to = await rowRect(ids.A)
        const y = to.y + to.h / 2
        const fx = await grab(ids.C, y)
        const inside = await guideWhile(fx, y, INSIDE)
        await release(fx, y)
        const ok = await settled('A:0|a2:1|a1:1|C:1|B:0')
        const kids = await serverRows(ids.A)
        check('★ ② 행의 가운데에 놓으면 그 밑으로 — 두른 상자 · 트리에서 A 밑 · 서버의 상위 항목이 A',
          inside && ok && kids.map((r) => names[r.id]).join(' ') === 'a2 a1 C' && parentOf(kids, ids.C) === ids.A,
          JSON.stringify({ inside, shape: await shape(), kids: kids.map((r) => names[r.id]).join(' '), parent: names[parentOf(kids, ids.C)] ?? null }))
      }

      // ③ a1 을 최상위 B 의 위쪽 가장자리로 — 최상위로 꺼낸다(상위 항목을 비운다)
      {
        const to = await rowRect(ids.B)
        const fx = await grab(ids.a1, to.y + 3)
        const line = await guideWhile(fx, to.y + 3, LINE)
        await release(fx, to.y + 3)
        const ok = await settled('A:0|a2:1|C:1|a1:0|B:0')
        const top = await serverRows(null)
        check('★ ③ 자식을 최상위로 꺼낸다 — 상위 항목이 비고 B 앞에 선다(서버도)',
          line && ok && top.map((r) => names[r.id]).join(' ') === 'A a1 B' && parentOf(top, ids.a1) === null && (await serverOrder(ids.A)) === 'a2 C',
          JSON.stringify({ line, shape: await shape(), top: top.map((r) => names[r.id]).join(' '), kids: await serverOrder(ids.A) }))
      }

      // ④ A 를 자기 자식(a2)의 가운데로 — 순환이라 가이드가 없고 놓아도 그대로
      {
        const to = await rowRect(ids.a2)
        const y = to.y + to.h / 2
        const fx = await grab(ids.A, y)
        const dragging = await waitFor(`document.querySelector('tbody tr[data-row-id="${ids.A}"]')?.dataset.dragging === 'true'`, 3000)
        let none = true
        for (let i = 0; i < 5; i += 1) {
          await move(fx, y + (i % 2), true)
          await sleep(60)
          if (!(await evaluate(NO_GUIDE))) none = false
        }
        await release(fx, y)
        await sleep(500)
        check('★ ④ 자기 자식 위로는 가이드가 없고 놓아도 바뀌지 않는다',
          dragging && none && (await settled('A:0|a2:1|C:1|a1:0|B:0')) && (await serverOrder(ids.A)) === 'a2 C',
          JSON.stringify({ dragging, none, shape: await shape(), kids: await serverOrder(ids.A) }))
      }

      // ⑤ A 를 B 의 아래쪽 가장자리로 — 펼친 자식(a2 · C)이 함께 끌리고, 놓은 뒤에도 A 밑에 그대로
      {
        const to = await rowRect(ids.B)
        const y = to.y + to.h - 3
        const fx = await grab(ids.A, y)
        const line = await guideWhile(fx, y, LINE)
        const together = await evaluate(`[${JSON.stringify(ids.a2)}, ${JSON.stringify(ids.C)}].every((id) => document.querySelector('tbody tr[data-row-id="' + id + '"]')?.dataset.dragging === 'with')`)
        await release(fx, y)
        const ok = await settled('a1:0|B:0|A:0|a2:1|C:1')
        check('★ ⑤ 부모를 끌면 펼친 자식이 함께 — 놓은 뒤에도 A 밑(서버의 최상위 a1 · B · A · 자식 a2 · C)',
          line && together && ok && (await serverOrder(null)) === 'a1 B A' && (await serverOrder(ids.A)) === 'a2 C',
          JSON.stringify({ line, together, shape: await shape(), top: await serverOrder(null), kids: await serverOrder(ids.A) }))
      }

      // ⑥ 키보드 — C 의 제목 칸을 고르고 Alt+↑(a2 앞) · 한 번 더 Alt+↑ 는 첫 형제라 그대로(부모를 넘지 않는다)
      {
        await clickSelector(TITLE(ids.C))
        await waitFor(`document.querySelector('${TITLE(ids.C)}')?.getAttribute('aria-selected') === 'true'`, 3000)
        await key('ArrowUp', 1)
        const up = await settled('a1:0|B:0|A:0|C:1|a2:1')
        await key('ArrowUp', 1)
        await sleep(500)
        const stays = await settled('a1:0|B:0|A:0|C:1|a2:1')
        check('★ ⑥ Alt+↑ 는 형제 사이로 — 첫 형제에서 멈춘다(서버의 자식 차례 C · a2)',
          up && stays && (await serverOrder(ids.A)) === 'C a2', JSON.stringify({ up, stays, shape: await shape(), kids: await serverOrder(ids.A) }))
      }

      // 볼 수만 있는 사람의 서버 렌더에는 손잡이가 없다(행 메뉴 단추만) — 고칠 수 있는 사람(소유자)에게는 있다
      const viewer = await joinAs(workspaceId, await createUser(`트리 끌기 보기 ${stamp % 100000}`), 'member')
      const granted = await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      const htmlAs = async (cookie) => (await fetch(`${BASE}/w/${workspaceId}/db/${db.id}?v=${view}`, { headers: { cookie } })).text()
      const viewerHtml = await htmlAs(`nc_session=${viewer.token}`)
      const ownerHtml = await htmlAs(authed.cookie)
      check('볼 수만 있는 사람은 트리에 손잡이가 없다(행 메뉴 단추만) · 소유자에게는 있다',
        granted.status === 200 && !viewerHtml.includes('data-testid="db-row-grip"') && viewerHtml.includes('data-testid="db-row-menu-trigger"') && ownerHtml.includes('data-testid="db-row-grip"'),
        JSON.stringify({ granted: granted.status, viewerGrip: viewerHtml.includes('db-row-grip'), viewerMenu: viewerHtml.includes('db-row-menu-trigger'), ownerGrip: ownerHtml.includes('db-row-grip') }))

      // 정렬이 걸리면 트리에도 손잡이가 없다
      await api('PATCH', `/views/${view}`, { sorts: [{ property_id: titleProp, direction: 'desc' }] })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      await waitFor(`${ROWS}.length >= 3`, 15000)
      await waitHydrated(`tr[data-row-id="${ids.A}"] [data-testid="db-subitem-toggle"]`)
      check('정렬이 걸린 트리에는 손잡이가 없다', (await evaluate(`document.querySelectorAll('[data-testid="db-row-grip"]').length`)) === 0, await shape())
    } finally {
      // 이 절이 만든 개인 데이터베이스를 치운다 — 뒤 절이 개인 섹션이 비었다고 기대할 수 있다(FX-8)
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
