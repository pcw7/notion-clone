import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, key, pausedCount, releasePaused, sectionIf, sectionThrew, send, textRun, typeText, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('편집 중인 행과 그 아래 행이 함께 바뀌어도 차례는 그대로 (FX-39 · F-03-16)')) { try {
    // 첫 행의 칸을 고치는 사이 첫 행과 둘째 행의 바뀜이 **한 델타**로 온다 — 델타 요청을 붙잡아 둔 채 둘을 바꾸고 놓는다. 전에는 둘째 행이
    // 편집 칸 위로 올라와 Enter 가 마지막 줄로 알고 아래 칸으로 가지 않았다(W8-b 의 절이 바쁠 때만 떨어졌다).
    const db = (await api('POST', '/databases', { name: `함께 바뀐 이웃 ${Date.now()}` })).body.database
    const view = db.defaultViewId
    const props = `/data-sources/${db.dataSourceId}/properties`
    const number = (await api('POST', props, { name: '숫자', type: 'number' })).body.property.id
    const memo = (await api('POST', props, { name: '메모', type: 'rich_text' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const rowOf = async (name) => (await api('POST', `/views/${view}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(name)] } },
    ] })).body.row.id
    const write = async (rowId, text) => (await api('PATCH', `/rows/${rowId}`, { cells: [
      { propertyId: memo, value: { type: 'rich_text', rich_text: [textRun(text)] } },
    ] })).status
    const first = await rowOf('첫째')
    const second = await rowOf('둘째')
    const orderJs = `[...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId).join(',')`
    const syncs = `(() => { const t = document.querySelector('[data-testid="db-table"]'); return t ? Number(t.dataset.syncDelta) + Number(t.dataset.syncFull) : -1 })()`
    const cell = (rowId, propertyId) => `tr[data-row-id="${rowId}"] td[data-property-id="${propertyId}"]`
    const text = (rowId, propertyId) => `(document.querySelector('${cell(rowId, propertyId)}')?.innerText ?? '').trim()`
    const activeJs = `(() => { const td = document.activeElement?.closest('td'); return td ? td.closest('tr').dataset.rowId + '/' + td.dataset.propertyId : null })()`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`${orderJs} === ${JSON.stringify([first, second].join(','))}`, 15000)
    await waitHydrated()
    await sleep(800) // 구독이 붙을 때까지
    const before = await evaluate(syncs)
    await write(second, '준비')
    check('전제 — 표가 바뀜을 한 번 받았다', await waitFor(`${syncs} > ${before} && ${text(second, memo)} === '준비'`, 15000), String(await evaluate(syncs)))

    await clickSelector(cell(first, number), { settle: false })
    if (!(await evaluate(`document.activeElement?.matches('[data-testid="db-cell-input"]') === true`))) await key('Enter')
    check('전제 — 첫 행의 숫자 칸을 고치는 중이다', await waitFor(`document.activeElement?.matches('[data-testid="db-cell-input"]')`, 5000))
    await typeText('4')

    await send('Network.setBypassServiceWorker', { bypass: true })
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/changes/delta*', requestStage: 'Request' }] })
    try {
      const wrote = [await write(first, '위')]
      for (let i = 0; i < 200 && pausedCount() === 0; i += 1) await sleep(50)
      wrote.push(await write(second, '아래'))
      check('전제 — 델타 요청을 붙잡은 채 두 행을 바꿨다', pausedCount() > 0 && wrote.every((s) => s === 200), `${pausedCount()} · ${wrote}`)
    } finally {
      await send('Fetch.disable').catch(() => undefined)
      await releasePaused()
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
    }
    check('두 행의 바뀜이 함께 들어온다 — 고치는 중에도', await waitFor(`${text(first, memo)} === '위' && ${text(second, memo)} === '아래'`, 15000),
      `${await evaluate(text(first, memo))} · ${await evaluate(text(second, memo))}`)
    check('★ 아래 행이 고치는 행 위로 올라오지 않는다', (await evaluate(orderJs)) === [first, second].join(','), String(await evaluate(orderJs)))
    check('치던 글과 포커스가 그대로다', (await evaluate(`document.activeElement?.value ?? null`)) === '4', String(await evaluate(`document.activeElement?.value ?? null`)))
    await typeText('2')
    await key('Enter')
    check('★ Enter 는 저장하고 아래 행의 같은 칸을 고른다', await waitFor(`${activeJs} === ${JSON.stringify(`${second}/${number}`)}`, 5000), String(await evaluate(activeJs)))
    check('친 값이 첫 행에 남고 차례도 그대로다', await waitFor(`${text(first, number)} === '42' && ${orderJs} === ${JSON.stringify([first, second].join(','))}`, 8000),
      `${await evaluate(text(first, number))} · ${await evaluate(orderJs)}`)
  } catch (thrown) { await sectionThrew(thrown) } }
}
