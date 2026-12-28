import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, evaluate, key, move, pausedCount, press, rect, release, releasePaused, sectionIf, sectionThrew, send, textRun,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('갤러리의 카드 끌기 (10n-61 · F-04-01)')) { try {
    // 카드의 손잡이를 끌면 놓을 자리에 세로 막대가 서고, 놓으면 그 차례가 된다(읽는 차례로 포인터 뒤의 첫 카드 앞) · 다시 열어도 그 차례 · 제목에서
    // Alt+→ · Alt+← 로 한 칸씩 · 보내는 중에 누른 키도 버리지 않는다(첫 요청을 붙잡아 둔 채) · 정렬이 걸린 갤러리에는 손잡이가 없다.
    // HANDOFF §3.2-297 · 정본 §3.6 [보강 10n-59]. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `카드 끌기 ${stamp}` })).body.database
    const table = db.defaultViewId
    const titleProp = (await api('GET', `/views/${table}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const rowOf = async (title) =>
      (await api('POST', `/views/${table}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
    const [ga, na, da] = [await rowOf('가'), await rowOf('나'), await rowOf('다')]
    const gallery = (await api('POST', `/databases/${db.id}/views`, { type: 'gallery', name: '갤러리' })).body.view.id
    const names = { [ga]: '가', [na]: '나', [da]: '다' }
    const orderExpr = `[...document.querySelectorAll('[data-testid="db-gallery-card"]')].map((li) => (${JSON.stringify(names)})[li.dataset.rowId] ?? '').join('')`
    const order = () => evaluate(orderExpr)
    // 화면의 차례 + 보내기가 끝났다(격자의 aria-busy 가 내려갔다)
    const orderIs = (expected) => waitFor(`${orderExpr} === ${JSON.stringify(expected)} && !document.querySelector('[data-testid="db-gallery"][aria-busy]')`, 10000)
    const CARD = (id) => `[data-testid="db-gallery-card"][data-row-id="${id}"]`
    const focused = () => evaluate(`document.activeElement?.closest('[data-testid="db-gallery-card"]')?.dataset.rowId ?? null`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${gallery}` })
    check('전제 — 카드 셋(가 나 다) · 손잡이가 카드마다', (await orderIs('가나다')) && (await waitHydrated(`${CARD(da)} [data-testid="db-gallery-grip"]`))
      && (await evaluate(`document.querySelectorAll('[data-testid="db-gallery-grip"]').length`)) === 3, await order())

    // 다의 손잡이를 잡아 가의 왼쪽 반으로 — 읽는 차례로 포인터 뒤의 첫 카드(가)의 앞
    const from = await rect(`${CARD(da)} [data-testid="db-gallery-grip"]`)
    const to = await rect(CARD(ga))
    const fx = from.x + from.w / 2
    const fy = from.y + from.h / 2
    const tx = to.x + 10
    const ty = to.y + to.h / 2
    await move(fx, fy)
    await press(fx, fy)
    for (let i = 1; i <= 10; i += 1) {
      await move(fx + (tx - fx) * i / 10, fy + (ty - fy) * i / 10, true)
      await sleep(16)
    }
    const mark = await waitFor(`!!document.querySelector('[data-testid="db-gallery-drop-mark"]') && document.querySelector('${CARD(da)}')?.dataset.dragging === 'true'`, 3000)
    await release(tx, ty)
    check('★ 손잡이를 끄는 동안 세로 막대 — 놓으면 그 차례(다 가 나) · 막대는 사라진다',
      mark && (await orderIs('다가나')) && !(await evaluate(`!!document.querySelector('[data-testid="db-gallery-drop-mark"]')`)),
      JSON.stringify({ mark, order: await order() }))
    await send('Page.reload', {})
    check('★ 다시 열어도 그 차례다 — 서버에 남았다', (await orderIs('다가나')) && (await waitHydrated(`${CARD(ga)} [data-testid="db-gallery-open"]`)), await order())

    // 키보드 — 가의 제목에서 Alt+→(나의 뒤 = 맨 뒤). 그다음 Alt+← 두 번 — 첫 요청을 붙잡아 둔 채 둘째를 누른다(둘째를 버리면 끝 차례가 다르다)
    await evaluate(`document.querySelector('${CARD(ga)} [data-testid="db-gallery-open"]').focus()`)
    await key('ArrowRight', 1)
    const right = (await orderIs('다나가')) && (await focused()) === ga
    let shown = false
    await send('Fetch.enable', { patterns: [{ urlPattern: `*/views/${gallery}/rows`, requestStage: 'Request' }] })
    try {
      await key('ArrowLeft', 1)
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      await key('ArrowLeft', 1)
      shown = pausedCount() > 0 && (await waitFor(`${orderExpr} === '가다나' && !!document.querySelector('[data-testid="db-gallery"][aria-busy]')`, 3000))
    } finally {
      await send('Fetch.disable').catch(() => undefined)
      await releasePaused()
    }
    const left = (await orderIs('가다나')) && (await focused()) === ga
    check('★ 제목에서 Alt+→ · Alt+← 로 한 칸씩 — 초점은 옮긴 카드에 남는다 · 보내는 중에 누른 키도 버리지 않는다', right && shown && left,
      JSON.stringify({ right, shown, left, order: await order(), focused: names[await focused()] ?? null }))
    await send('Page.reload', {})
    check('키로 옮긴 차례도 서버에 남았다', await orderIs('가다나'), await order())

    await api('PATCH', `/views/${gallery}`, { sorts: [{ property_id: titleProp, direction: 'desc' }] })
    await send('Page.reload', {})
    const sortedNone = (await orderIs('다나가')) && (await evaluate(`document.querySelectorAll('[data-testid="db-gallery-grip"]').length`)) === 0
    check('정렬이 걸린 갤러리에는 손잡이가 없다', sortedNone, await order())
  } catch (thrown) { await sectionThrew(thrown) } }
}
