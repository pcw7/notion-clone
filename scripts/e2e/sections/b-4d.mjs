import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, callJson, check, clickSelector, evaluate, move, press, release, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('보드의 가로줄 사이로 끌기 (B-4d · F-04-11)')) { try {
    // 카드를 다른 가로줄의 다른 열로 끌면 그 가로줄의 그 열에 표시가 서고, 놓으면 두 값(열 · 가로줄)이 한 번에 바뀐다(다시 열어도 그 칸).
    // 정본 [보강 B-4] ⑦. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const made = (await callJson('POST', '/databases', { name: `가로줄 끌기 ${stamp}` })).database
    const status = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '상태', type: 'status' })).property.id
    const owner = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '담당', type: 'select' })).property.id
    const ga = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties/${owner}/options`, { name: '가' })).option.id
    const na = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties/${owner}/options`, { name: '나' })).option.id
    const props = (await callJson('GET', `/data-sources/${made.dataSourceId}/properties`)).schema.properties
    const opt = Object.fromEntries(props.find((p) => p.id === status).options.map((o) => [o.name, o.id]))
    const titleProp = props.find((p) => p.type === 'title').id
    const ids = {}
    for (const [title, st, ow] of [['A', '진행 중', ga], ['B', '완료', ga], ['C', '진행 중', na], ['D', '완료', na]]) {
      ids[title] = (await callJson('POST', `/views/${made.defaultViewId}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        { propertyId: status, value: { type: 'status', status: { id: opt[st] } } },
        { propertyId: owner, value: { type: 'select', select: { id: ow } } },
      ] })).row.id
    }
    const boardView = (await callJson('POST', `/databases/${made.id}/views`, { type: 'board', name: '보드' })).view.id
    await callJson('PATCH', `/views/${boardView}`, { groupBy: { property_id: status, hide_empty: true }, subGroupBy: { property_id: owner, hide_empty: true } })
    const lanesExpr = `JSON.stringify([...document.querySelectorAll('[data-testid="db-lane"]')].map((l) => [l.dataset.laneKey,
        [...l.querySelectorAll('[data-testid="db-board-column"]')].map((c) => [...c.querySelectorAll('[data-testid="db-board-card-title"]')].map((t) => t.textContent.trim()).join('')).join('|')]))`
    const lanesAre = (expected) => waitFor(`${lanesExpr} === ${JSON.stringify(JSON.stringify(expected))}`, 15000)
    const rectOf = (sel) => evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${boardView}` })
    check('전제 — 가로줄 둘(가: A|B · 나: C|D)', await lanesAre([[ga, 'A|B'], [na, 'C|D']]), await evaluate(lanesExpr))
    const cardSel = `[data-testid="db-lane"][data-lane-key="${ga}"] [data-testid="db-board-card"][data-row-id="${ids['A']}"]`
    const doneSel = `[data-testid="db-lane"][data-lane-key="${na}"] [data-testid="db-board-column"]:nth-of-type(2)`
    // 카드의 가운데를 눌러 (tx, ty) 까지 끈다 — 놓기 전에 `before()` 를 부른다(표시 확인)
    const dragCard = async (sel, tx, ty, before = async () => null) => {
      const from = await rectOf(sel)
      const sx = from.x + from.w / 2
      const sy = from.y + from.h / 2
      await move(sx, sy)
      await press(sx, sy)
      for (let i = 1; i <= 12; i += 1) {
        await move(sx + ((tx - sx) * i) / 12, sy + ((ty - sy) * i) / 12, true)
        await sleep(16)
      }
      const seen = await before()
      await release(tx, ty)
      return seen
    }
    await waitHydrated(cardSel)
    const to = await rectOf(doneSel)
    const mark = await dragCard(cardSel, to.x + to.w / 2, to.y + to.h - 8,
      () => waitFor(`!!document.querySelector('${doneSel} [data-testid="db-board-drop"]')`, 3000))
    const moved = await lanesAre([[ga, '|B'], [na, 'C|DA']])
    check('★ 다른 가로줄의 다른 열로 끌면 그 칸에 표시 — 놓으면 그 칸(나 · 완료)에 선다', mark && moved, JSON.stringify({ mark, lanes: await evaluate(lanesExpr) }))
    await send('Page.reload', {})
    const row = ((await callJson('GET', `/views/${made.defaultViewId}/rows`))?.rows ?? []).find((r) => r.id === ids['A'])
    const both = row?.properties?.[status]?.status?.id === opt['완료'] && row?.properties?.[owner]?.select?.id === na
    check('★ 다시 열어도 그 칸 — 두 값(완료 · 나)이 한 번에 바뀌었다', both && (await lanesAre([[ga, '|B'], [na, 'C|DA']])), JSON.stringify({ both, lanes: await evaluate(lanesExpr) }))

    // 접힌 가로줄에는 놓지 못한다(보이지 않는 칸) — 나를 접고 그 머리에 B 를 놓아도 B 는 가에 남는다
    const naToggle = `[data-testid="db-lane"][data-lane-key="${na}"] [data-testid="db-lane-toggle"]`
    await waitHydrated(naToggle)
    await clickSelector(naToggle)
    await waitFor(`!!document.querySelector('[data-testid="db-lane"][data-lane-key="${na}"][data-collapsed]')`, 5000)
    const head = await rectOf(naToggle)
    const bSel = `[data-testid="db-lane"][data-lane-key="${ga}"] [data-testid="db-board-card"][data-row-id="${ids['B']}"]`
    const bBox = await rectOf(bSel)
    await dragCard(bSel, bBox.x + bBox.w / 2, head.y + head.h / 2)
    await sleep(800)
    const rowB = ((await callJson('GET', `/views/${made.defaultViewId}/rows`))?.rows ?? []).find((r) => r.id === ids['B'])
    const stayed = rowB?.properties?.[owner]?.select?.id === ga && rowB?.properties?.[status]?.status?.id === opt['완료']
    check('접힌 가로줄에는 놓지 못한다 — 나를 접고 그 머리에 놓아도 B 는 가 · 완료에 남는다', stayed && (await lanesAre([[ga, '|B'], [na, 'C|DA']])),
      JSON.stringify({ stayed, lanes: await evaluate(lanesExpr) }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
