import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, check, clickSelector, evaluate, has, pausedCount, readRes, releasePaused, sectionIf, sectionThrew, send, textRun,
    waitFor, workspaceId,
  } = e2e

  if (sectionIf('레이아웃 되돌리기 · 실시간 — 화면 (3e-2 · F-16-12)')) { try {
    // 직전 레이아웃으로 되돌리기 단추(되돌릴 수 있을 때만) · 열린 행 페이지가 다른 사람의 적용을 새로고침 없이 따른다 · 편집 중이면
    // 닫은 뒤에 따른다. "다른 사람"은 API 로 적용한다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const post = async (path, body) => readRes(await fetch(`${apiUrl}${path}`, { method: 'POST', headers: authed, body: JSON.stringify(body) }))
    const created = (await post('/databases', { name: `레이아웃실시간${stamp}`, privateTop: true })).body?.database
    const ds = created?.dataSourceId
    const memo = (await post(`/data-sources/${ds}/properties`, { name: '메모', type: 'rich_text' })).body?.property?.id
    const qty = (await post(`/data-sources/${ds}/properties`, { name: '수량', type: 'number' })).body?.property?.id
    const titleId = (await readRes(await fetch(`${apiUrl}/views/${created?.defaultViewId}`, { headers: authed }))).body?.view?.columns?.find((c) => c.type === 'title')?.propertyId
    const rowId = (await post(`/views/${created?.defaultViewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('실시간 행')] } }] })).body?.row?.id
    const version = async () => (await dbQuery(`SELECT version::text AS v FROM page_layout WHERE data_source_id = $1`, [ds]))[0]?.v ?? '0'
    const putLayout = async (body) => readRes(await fetch(`${apiUrl}/data-sources/${ds}/layout`, { method: 'PUT', headers: authed, body: JSON.stringify({ version: await version(), order: [], hidden: [], ...body }) }))
    const visibleIds = () => evaluate(`[...document.querySelectorAll('[data-testid="row-visible-properties"] td[data-property-id]')].map((td) => td.getAttribute('data-property-id'))`)
    const openRow = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${rowId}` })
      return waitFor(`!!document.querySelector('[data-testid="row-layout-edit"]') && !!document.querySelector('[data-testid="row-title"]')`, 15000)
    }

    // ① 되돌리기 — 남이 메모를 숨겼다 → 행 페이지의 "직전 레이아웃으로 되돌리기"
    await openRow()
    check('처음에는 되돌릴 것이 없다 — 단추가 없다', !(await has('[data-testid="row-layout-undo"]')))
    await putLayout({ hidden: [memo] })
    // 열린 화면이 그 적용을 따라 다시 그린 뒤에 떠난다 — 다시 그리기(`router.refresh`) 도중에 떠나면 서버가 그 렌더를 "destination stream
    // closed early" 로 끊는다(#250 의 전체 판 — 구독 전 틈을 고치자 이 페이지가 적용을 늘 받게 되어 드러났다)
    await waitFor(`![...document.querySelectorAll('[data-testid="row-visible-properties"] td[data-property-id]')].some((td) => td.getAttribute('data-property-id') === ${JSON.stringify(memo)})`, 10000)
    await openRow()
    check('적용 뒤에는 "직전 레이아웃으로 되돌리기"가 선다 — 메모는 숨겨져 있다',
      (await has('[data-testid="row-layout-undo"]')) && !(await visibleIds()).includes(memo),
      JSON.stringify(await visibleIds()))
    for (let i = 0; i < 5 && (await has('[data-testid="row-layout-undo"]')); i += 1) {
      await clickSelector('[data-testid="row-layout-undo"]')
      if (await waitFor(`!document.querySelector('[data-testid="row-layout-undo"]')`, 3000)) break
    }
    check('★ 되돌리면 메모가 다시 보이고 단추가 사라진다 — 서버는 새 버전(2) · 기록이 지워졌다',
      (await waitFor(`[...document.querySelectorAll('[data-testid="row-visible-properties"] td[data-property-id]')].some((td) => td.getAttribute('data-property-id') === ${JSON.stringify(memo)})`, 10000))
        && !(await has('[data-testid="row-layout-undo"]'))
        && (await version()) === '2' && (await dbQuery(`SELECT 1 FROM page_layout_history WHERE data_source_id = $1`, [ds])).length === 0,
      JSON.stringify([await visibleIds(), await version(), await has('[data-testid="row-layout-undo"]')]))

    // ② 실시간 — 행 페이지를 연 채로 남이 수량을 고정한다
    await openRow()
    await putLayout({ pinned: [qty] })
    check('★ 열린 행 페이지가 남의 적용을 새로고침 없이 따른다 — 수량이 제목 아래에 선다',
      await waitFor(`!!document.querySelector('[data-testid="row-pinned-properties"] td[data-property-id="${qty}"]')`, 10000),
      String(await evaluate(`document.querySelector('[data-testid="row-pinned-properties"]')?.textContent ?? '(없음)'`)))

    // ③ 편집 중이면 닫은 뒤에 따른다 — ② 에 기대지 않게 새로 연다(② 가 깨지면 고정 줄이 처음부터 없어 ③ 이 거저 통과했다 · §3.3-345 ③)
    await openRow()
    check('전제 — 새로 연 행 페이지에 수량이 제목 아래에 있다',
      await waitFor(`!!document.querySelector('[data-testid="row-pinned-properties"] td[data-property-id="${qty}"]')`, 5000))
    for (let i = 0; i < 6 && !(await has('[data-testid="row-layout-editor"]')); i += 1) {
      await clickSelector('[data-testid="row-layout-edit"]')
      await waitFor(`!!document.querySelector('[data-testid="row-layout-editor"]')`, 1500)
    }
    await putLayout({ pinned: [] })
    await sleep(1500)
    check('편집 중에는 다시 그리지 않는다 — 편집 모드가 그대로 열려 있다', await has('[data-testid="row-layout-editor"]'))
    await clickSelector('[data-testid="row-layout-cancel"]')
    check('★ 편집 모드를 닫으면 그사이의 적용을 따른다 — 고정이 풀렸다',
      await waitFor(`!document.querySelector('[data-testid="row-layout-editor"]') && !document.querySelector('[data-testid="row-pinned-properties"]')`, 10000))

    // ④ 구독이 붙기 전의 적용(#250) — 변경 알림 주소를 막은 채 행 페이지를 열고 남이 수량을 고정한 뒤 막음을 푼다. 다시 붙은 구독이
    // 그 사이의 적용을 따라와야 한다(#249 의 전체 e2e 가 부하에서 ② 를 떨어뜨린 틈을 결정적으로 만든다)
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/changes*', requestStage: 'Request' }] })
    try {
      await openRow()
      for (let i = 0; i < 100 && pausedCount() === 0; i += 1) await sleep(50)
      await putLayout({ pinned: [qty] })
      await sleep(800)
      check('전제 — 구독이 붙잡혀 있는 동안에는 따라오지 않는다(고정 줄이 없다)',
        pausedCount() > 0 && !(await has('[data-testid="row-pinned-properties"]')), String(pausedCount()))
      await send('Fetch.disable')
      await releasePaused()
      check('★ 구독이 붙기 전의 적용도 구독이 붙으면 따른다 — 서버가 렌더 시각 뒤의 변경을 곧바로 알린다(#250)',
        await waitFor(`!!document.querySelector('[data-testid="row-pinned-properties"] td[data-property-id="${qty}"]')`, 15000),
        String(await evaluate(`document.querySelector('[data-testid="row-pinned-properties"]')?.textContent ?? '(없음)'`)))
    } finally {
      await send('Fetch.disable').catch(() => undefined)
      await releasePaused()
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
