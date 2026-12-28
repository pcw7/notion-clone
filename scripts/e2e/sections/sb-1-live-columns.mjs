import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('속성을 고친 뒤에도 남의 변경이 온다 (SB-1 · F-04-24)')) { try {
    // 보통 표 화면에서 구독이 열려 있는가 — 속성(status 옵션의 그룹)을 화면에서 고친 뒤에도 남이 바꾼 칸이 새로고침 없이 온다. 10n-* 절들은
    // `*/changes*` 를 막은 채 돌아 그 화면의 구독을 직접 본 적이 없다(판 끝 "구독 기다림" 의 상한이 그 까닭 — 아래 `send` 의 `streamBlockedHere`).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `고친 뒤 구독 ${stamp}` })).body.database
    const view = db.defaultViewId
    const progress = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '진행', type: 'status' })).body.property.id
    const extra = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${progress}/options`, { name: '검토 대기', group: 'todo' })).body.option.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const row = (await api('POST', `/views/${view}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(`처음 ${stamp}`)] } },
      { propertyId: progress, value: { type: 'status', status: { id: extra } } },
    ] })).body.row.id
    const CELL = `tr[data-row-id="${row}"] td[data-property-id="${progress}"]`
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector('${CELL} [data-testid="db-option-chip"]')`, 15000)
    await waitHydrated('[data-testid="db-add-column"]', 20000)
    let opened = false
    for (let i = 0; i < 5 && !opened; i += 1) {
      await clickSelector(CELL)
      await key('Enter')
      opened = await waitFor(`document.querySelectorAll('[data-testid="db-select-editor"] [data-testid="db-option-menu"]').length === 4`, 2000)
    }
    check('전제 — status 고르개가 열린다', opened)
    await clickSelector(`[data-testid="db-option"][data-option-id="${extra}"] [data-testid="db-option-menu"]`)
    await waitFor(`!!document.querySelector('[data-testid="db-option-edit"]')`, 3000)
    await clickSelector('[data-testid="db-option-group"][data-group="complete"]')
    check('전제 — 그룹을 바꿨다(화면에서 속성을 고쳤다)', await waitFor(`document.querySelector('[data-testid="db-option-group"][data-group="complete"]')?.getAttribute('aria-pressed') === 'true'`, 8000))
    await clickSelector('[data-testid="db-option-edit-back"]')
    await key('Escape')
    await sleep(1500) // 속성을 고친 뒤 표가 다시 선다 — 구독이 새로 열릴 틈
    check('★ 속성을 고친 뒤에도 구독이 열려 있다', e2e.cdp.openStreams() >= 1, String(e2e.cdp.openStreams()))
    const renamed = `남이 바꿈 ${stamp}`
    await api('PATCH', `/rows/${row}`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(renamed)] } }] })
    check('★ 속성을 고친 뒤에도 남의 변경이 새로고침 없이 온다', await waitFor(`document.querySelector('tr[data-row-id="${row}"] [data-testid="db-row-title"]')?.textContent === ${JSON.stringify(renamed)}`, 15000),
      String(await evaluate(`document.querySelector('tr[data-row-id="${row}"] [data-testid="db-row-title"]')?.textContent`)))
  } catch (thrown) { await sectionThrew(thrown) } }
}
