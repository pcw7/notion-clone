import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, readBody, saveBody, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('행 복제 (DR-1 · F-04)')) { try {
    // 표에서 칸을 고르고 Mod+D(행 메뉴의 "복제" 는 RW-1 절) → 사본이 원본 바로 뒤에 서고 값 · 본문이 같다 → 새로고침해도 남는다. 행 페이지의 "···" 안의
    // "복제" → 사본 행 페이지로 간다. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `행 복제 ${stamp}` })).body.database
    const view = db.defaultViewId
    await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수량', type: 'number' })
    const withMemo = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '메모', type: 'rich_text' })).body
    const propId = (name) => withMemo?.schema?.properties?.find((p) => p.name === name)?.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const qty = propId('수량')
    const memo = propId('메모')
    const titleCell = (title) => ({ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } })
    const source = (await api('POST', `/views/${view}/rows`, {
      cells: [titleCell('원본 행'), { propertyId: qty, value: { type: 'number', number: 7 } }, { propertyId: memo, value: { type: 'rich_text', rich_text: [textRun('메모 글')] } }],
    })).body.row.id
    const tail = (await api('POST', `/views/${view}/rows`, { cells: [titleCell('뒤 행')] })).body.row.id
    const marker = `복제되는 본문 ${stamp}`
    await saveBody(source, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun(marker)], properties: {}, format: {}, children: [] }] })

    const rowIds = `[...document.querySelectorAll('tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId)`
    const TITLE = (id) => `tbody tr[data-row-id="${id}"] td[data-property-id="${titleProp}"]`
    const serverRows = async () => (await api('GET', `/views/${view}/rows`)).body?.rows ?? []
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
    check('전제 — 행 둘(원본 · 뒤 행)', (await waitFor(`${rowIds}.length === 2 && !!document.querySelector(${JSON.stringify(TITLE(source))})`, 15000)) && (await waitHydrated(TITLE(source))),
      JSON.stringify(await evaluate(rowIds)))

    // 칸을 고르고 Mod+D
    await clickSelector(TITLE(source))
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, nativeVirtualKeyCode: 68, modifiers: 2 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'd', code: 'KeyD', windowsVirtualKeyCode: 68, nativeVirtualKeyCode: 68, modifiers: 2 })
    check('★ 표에서 칸을 고르고 Mod+D 를 누르면 사본 행이 원본 바로 뒤에 선다', await waitFor(`${rowIds}.length === 3`, 10000), JSON.stringify(await evaluate(rowIds)))
    const ids = await evaluate(rowIds)
    const copyId = ids[1]
    check('사본은 새 행이고 원본 바로 뒤 · 뒤 행 앞이다', ids[0] === source && ids[2] === tail && copyId !== source && copyId !== tail, JSON.stringify(ids))
    check('사본의 제목이 원본과 같다(꼬리표 없음)',
      (await evaluate(`document.querySelector('tbody tr[data-row-id="${copyId}"] [data-testid="db-row-title"]')?.textContent`)) === '원본 행',
      String(await evaluate(`document.querySelector('tbody tr[data-row-id="${copyId}"] [data-testid="db-row-title"]')?.textContent`)))
    const copied = (await serverRows()).find((r) => r.id === copyId)
    check('★ 사본의 셀 값이 같다 — 숫자 · 글', copied?.properties?.[qty]?.number === 7 && JSON.stringify(copied?.properties?.[memo]).includes('메모 글'),
      JSON.stringify(copied?.properties))
    const copiedBody = await readBody(copyId)
    check('★ 본문이 복제된다', JSON.stringify(copiedBody?.doc?.blocks ?? []).includes(marker), JSON.stringify(copiedBody?.doc?.blocks ?? []).slice(0, 200))

    // 새로고침해도 남는다 · 서버의 차례도 같다
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
    check('★ 새로고침해도 사본이 남고 차례가 같다',
      (await waitFor(`${rowIds}.length === 3`, 15000)) && JSON.stringify(await evaluate(rowIds)) === JSON.stringify([source, copyId, tail]) && (await serverRows()).map((r) => r.id).join() === [source, copyId, tail].join(),
      JSON.stringify([await evaluate(rowIds), (await serverRows()).map((r) => r.id)]))

    // 행 페이지 — 머리의 "복제"
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${source}` })
    check('전제 — 행 페이지에 "복제" 가 서고 페이지 복제 단추는 서지 않는다',
      (await waitFor(`!!document.querySelector('[data-testid="row-properties"]') && !!document.querySelector('[data-testid="row-duplicate"]')`, 15000))
        && !(await evaluate(`!!document.querySelector('[data-testid="page-duplicate"]')`)),
      String(await evaluate('location.pathname')))
    await waitHydrated('[data-testid="row-duplicate"]')
    await clickSelector('[data-testid="row-duplicate"]')
    const nowAt = () => evaluate(`location.pathname.split('/').pop()`)
    check('★ 행 페이지의 "복제" 를 누르면 사본 행 페이지로 간다',
      await waitFor(`location.pathname !== ${JSON.stringify(`/w/${workspaceId}/${source}`)} && location.pathname.startsWith(${JSON.stringify(`/w/${workspaceId}/`)}) && !!document.querySelector('[data-testid="row-properties"]')`, 15000),
      String(await evaluate('location.pathname')))
    const second = await nowAt()
    const after = await serverRows()
    check('사본 행은 같은 표의 새 행이고(4개) 원본 바로 뒤다',
      after.length === 4 && after.map((r) => r.id).indexOf(second) === 1 && after.find((r) => r.id === second)?.title === '원본 행',
      JSON.stringify(after.map((r) => [r.id, r.title])))
    check('행에 맞지 않는 머리 단추(공유 · 옮기기)는 여전히 서지 않는다',
      !(await evaluate(`!!document.querySelector('[data-testid="move-open"]') || [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`)))
    // 페이지 복제 길에 행 id — 거부(평범한 페이지가 되지 않는다)
    const viaPage = await api('POST', `/pages/${source}/duplicate`, {})
    check('★ 페이지 복제 길에 행 id 를 주면 400 is_row 로 거부한다', viaPage.status === 400 && viaPage.body?.error === 'is_row', `${viaPage.status} ${JSON.stringify(viaPage.body)}`)
  } catch (thrown) { await sectionThrew(thrown) } }
}
