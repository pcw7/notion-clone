import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, key, move, pausedCount, press, rect, release, releasePaused, sectionIf, sectionThrew, send,
    textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('표 · 목록의 행 끌기 — 화면 (10n-60 · F-04-01)')) { try {
    // 제목 칸의 손잡이를 끌면 놓을 자리에 가로 줄이 서고, 놓으면 그 차례가 된다 · 다시 열어도 그 차례(서버) · 칸을 고르고 Alt+↓ · Alt+↑ 로 한
    // 칸씩 · 선택은 옮긴 행을 따라간다 · 목록에도 손잡이 · 정렬이 걸린 뷰에는 손잡이가 없다. HANDOFF §3.2-296 · 정본 §3.6 [보강 10n-59].
    // 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `행 끌기 ${stamp}` })).body.database
    const view = db.defaultViewId
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const rowOf = async (title) =>
      (await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
    const [ga, na, da] = [await rowOf('가'), await rowOf('나'), await rowOf('다')]
    const names = { [ga]: '가', [na]: '나', [da]: '다' }
    const orderExpr = `[...document.querySelectorAll('tbody tr[data-row-id]')].map((tr) => (${JSON.stringify(names)})[tr.dataset.rowId] ?? '').join('')`
    const order = () => evaluate(orderExpr)
    // 화면의 차례 + 보내기가 끝났다(표의 aria-busy 가 내려갔다)
    const orderIs = (expected) => waitFor(`${orderExpr} === ${JSON.stringify(expected)} && !document.querySelector('[data-testid="db-table"][aria-busy]')`, 10000)
    const GRIP = (id) => `tbody tr[data-row-id="${id}"] [data-testid="db-row-grip"]`
    const TITLE = (id) => `tbody tr[data-row-id="${id}"] td[data-property-id="${titleProp}"]`
    const selectedRow = () => evaluate(`document.querySelector('tbody td[aria-selected="true"]')?.closest('tr')?.dataset.rowId ?? null`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
    check('전제 — 행 셋(가 나 다) · 손잡이가 행마다', (await orderIs('가나다')) && (await waitHydrated(GRIP(da)))
      && (await evaluate(`document.querySelectorAll('[data-testid="db-row-grip"]').length`)) === 3, await order())

    // 다의 손잡이를 잡아 가의 위쪽 가장자리 근처로 — 가운데(가)를 넘지 않은 자리 = 가의 앞
    const from = await rect(GRIP(da))
    const to = await rect(TITLE(ga))
    const fx = from.x + from.w / 2
    const fy = from.y + from.h / 2
    await move(fx, fy)
    await press(fx, fy)
    for (let i = 1; i <= 10; i += 1) {
      await move(fx, fy + ((to.y + 3) - fy) * i / 10, true)
      await sleep(16)
    }
    const line = await waitFor(`!!document.querySelector('[data-testid="db-row-drop-line"]') && document.querySelector('tbody tr[data-row-id="${da}"]')?.dataset.dragging === 'true'`, 3000)
    await release(fx, to.y + 3)
    check('★ 손잡이를 끄는 동안 가로 줄 — 놓으면 그 차례(다 가 나) · 줄은 사라진다',
      line && (await orderIs('다가나')) && !(await evaluate(`!!document.querySelector('[data-testid="db-row-drop-line"]')`)),
      JSON.stringify({ line, order: await order() }))
    await send('Page.reload', {})
    check('★ 다시 열어도 그 차례다 — 서버에 남았다', (await orderIs('다가나')) && (await waitHydrated(GRIP(ga))), await order())

    // 키보드 — 가의 제목 칸을 고르고 Alt+↓(나의 뒤 = 맨 뒤). 선택은 가를 따라간다. 그다음 Alt+↑ 두 번 — 첫 요청을 **붙잡아 둔 채** 둘째를
    // 누른다(로컬 서버는 키 사이에 답해 버려 붙잡지 않으면 "보내는 중에 누른 키" 장면이 서지 않는다 — 화면 반사실이 살아남았다). 둘째를
    // 버리면 끝 차례가 다르다(다 가 나)
    await clickSelector(TITLE(ga))
    await waitFor(`document.querySelector('${TITLE(ga)}')?.getAttribute('aria-selected') === 'true'`, 3000)
    await key('ArrowDown', 1)
    const down = (await orderIs('다나가')) && (await selectedRow()) === ga
    let shown = false
    await send('Fetch.enable', { patterns: [{ urlPattern: `*/views/${view}/rows`, requestStage: 'Request' }] })
    try {
      await key('ArrowUp', 1)
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      await key('ArrowUp', 1)
      shown = pausedCount() > 0 && (await waitFor(`${orderExpr} === '가다나' && !!document.querySelector('[data-testid="db-table"][aria-busy]')`, 3000))
    } finally {
      await send('Fetch.disable').catch(() => undefined)
      await releasePaused()
    }
    const up = (await orderIs('가다나')) && (await selectedRow()) === ga
    check('★ 칸을 고르고 Alt+↓ · Alt+↑ 로 한 칸씩 — 선택은 옮긴 행을 따라간다 · 보내는 중에 누른 키도 버리지 않는다', down && shown && up,
      JSON.stringify({ down, shown, up, order: await order(), selected: names[await selectedRow()] ?? null }))
    await send('Page.reload', {})
    check('키로 옮긴 차례도 서버에 남았다', await orderIs('가다나'), await order())

    const list = (await api('POST', `/databases/${db.id}/views`, { type: 'list', name: '목록' })).body.view.id
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${list}` })
    const listGrips = (await orderIs('가나다')) && (await waitFor(`document.querySelectorAll('[data-testid="db-row-grip"]').length === 3`, 10000))
    await api('PATCH', `/views/${view}`, { sorts: [{ property_id: titleProp, direction: 'desc' }] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
    const sortedNone = (await orderIs('다나가')) && (await evaluate(`document.querySelectorAll('[data-testid="db-row-grip"]').length`)) === 0
    check('목록에도 손잡이(제 차례) · 정렬이 걸린 표에는 손잡이가 없다', listGrips && sortedNone, JSON.stringify({ listGrips, sortedNone, order: await order() }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
