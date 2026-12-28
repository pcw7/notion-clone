import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, callJson, check, evaluate, move, press, rect, release, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('갤러리의 그룹 — 덩이 사이의 카드 끌기 (G-3b · F-04-05 · F-04-03)')) { try {
    // 손잡이로 카드를 다른 덩이에 끌면 그 덩이의 격자에 막대가 서고, 놓으면 그 덩이의 그 자리에 선다 — 값이 그 그룹의 것이 된다(다시 열어도
    // 그 덩이 · 그 차례). 정본 [보강 G-3] ⑤. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const made = (await callJson('POST', '/databases', { name: `갤러리 덩이 사이 ${stamp}` })).database
    const status = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '상태', type: 'status' })).property.id
    const props = (await callJson('GET', `/data-sources/${made.dataSourceId}/properties`)).schema.properties
    const opt = Object.fromEntries(props.find((p) => p.id === status).options.map((o) => [o.name, o.id]))
    const titleProp = props.find((p) => p.type === 'title').id
    const ids = {}
    for (const [title, option] of [['가', '진행 중'], ['나', '진행 중'], ['라', '완료'], ['마', '완료']]) {
      ids[title] = (await callJson('POST', `/views/${made.defaultViewId}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        { propertyId: status, value: { type: 'status', status: { id: opt[option] } } },
      ] })).row.id
    }
    const gallery = (await callJson('POST', `/databases/${made.id}/views`, { type: 'gallery', name: '갤러리' })).view.id
    await callJson('PATCH', `/views/${gallery}`, { groupBy: { property_id: status, hide_empty: true } })
    const names = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]))
    const doing = `[data-testid="db-group"][data-group-key="${opt['진행 중']}"]`
    const done = `[data-testid="db-group"][data-group-key="${opt['완료']}"]`
    const cardsExpr = (chunk) => `[...document.querySelectorAll('${chunk} [data-testid="db-gallery-card"]')].map((li) => (${JSON.stringify(names)})[li.dataset.rowId] ?? '').join('')`
    const look = () => evaluate(`({ doing: ${cardsExpr(doing)}, done: ${cardsExpr(done)} })`)
    const settled = (d, n) => waitFor(`${cardsExpr(doing)} === ${JSON.stringify(d)} && ${cardsExpr(done)} === ${JSON.stringify(n)}
        && !document.querySelector('[data-testid="db-gallery"][aria-busy]')`, 10000)
    const CARD = (chunk, id) => `${chunk} [data-testid="db-gallery-card"][data-row-id="${id}"]`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${gallery}` })
    check('전제 — 덩이 둘(가나 · 라마)', (await settled('가나', '라마')) && (await waitHydrated(`${CARD(doing, ids['가'])} [data-testid="db-gallery-grip"]`)),
      JSON.stringify(await look()))

    // 가의 손잡이를 잡아 "완료" 덩이의 마 왼쪽 반으로 — 읽는 차례로 포인터 뒤의 첫 카드(마)의 앞
    const from = await rect(`${CARD(doing, ids['가'])} [data-testid="db-gallery-grip"]`)
    const to = await rect(CARD(done, ids['마']))
    const fx = from.x + from.w / 2
    const fy = from.y + from.h / 2
    const tx = to.x + 10
    const ty = to.y + to.h / 2
    await move(fx, fy)
    await press(fx, fy)
    for (let i = 1; i <= 12; i += 1) {
      await move(fx + (tx - fx) * i / 12, fy + (ty - fy) * i / 12, true)
      await sleep(16)
    }
    const mark = await waitFor(`!!document.querySelector('${done} [data-testid="db-gallery-drop-mark"]') && !document.querySelector('${doing} [data-testid="db-gallery-drop-mark"]')`, 3000)
    await release(tx, ty)
    const dropped = await settled('나', '라가마')
    const cleared = !(await evaluate(`!!document.querySelector('[data-testid="db-gallery-drop-mark"]')`))
    check('★ 다른 덩이에 끌면 그 덩이의 격자에 막대 — 놓으면 그 덩이의 그 자리(라 가 마) · 막대는 사라진다', mark && dropped && cleared,
      JSON.stringify({ mark, dropped, cleared, ...(await look()) }))
    await send('Page.reload', {})
    check('★ 다시 열어도 그 덩이 · 그 차례다 — 값이 그 그룹의 것이 됐다', await settled('나', '라가마'), JSON.stringify(await look()))
  } catch (thrown) { await sectionThrew(thrown) } }
}
