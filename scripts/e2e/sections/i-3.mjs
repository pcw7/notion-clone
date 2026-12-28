import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, inlineHeaders, saveBody, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('인라인 데이터베이스 — 본문 안의 표 (I-3 · F-04-14)')) { try {
    // 본문의 인라인 데이터베이스가 이름 줄 아래에 첫 뷰의 처음 10행을 표로 그린다 — 머리(보이는 칸 열) · 선택은 옵션 이름 · 더 있으면
    // "더 보기" · 행이 없으면 그렇다고 · 제목 칸의 "열기" 는 그 행 페이지 · "더 보기" 는 나머지 행. 정본 §3.5 [보강 I-1] ⑥(I-3) · [보강 IB-1](IB-1b —
    // 데이터베이스 화면의 표가 선다). 읽기 전용 미리보기(떨어지는 길)는 IB-1b 의 절이 본다. 자기 데이터를 스스로 만든다(API).
    const stamp = Date.now()
    const host = (await api('POST', '/pages', { title: `인라인 표 ${stamp}` })).body.page.id
    await saveBody(host, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('앞 글')], properties: {}, format: {}, children: [] }] })
    const filled = (await api('POST', `/pages/${host}/databases`, { name: '미리 할 일' })).body.database
    const empty = (await api('POST', `/pages/${host}/databases`, { name: '빈 표' })).body.database
    const statusProp = (await api('POST', `/data-sources/${filled.dataSourceId}/properties`, { name: '상태', type: 'select' })).body.property.id
    const doing = (await api('POST', `/data-sources/${filled.dataSourceId}/properties/${statusProp}/options`, { name: '진행 중' })).body.option.id
    const titleProp = (await api('GET', `/views/${filled.defaultViewId}`)).body.view.columns.find((col) => col.type === 'title').propertyId
    const rows = []
    for (let i = 1; i <= 12; i += 1) {
      const cells = [{ propertyId: titleProp, value: { type: 'title', title: [textRun(`행 ${i}`)] } }]
      if (i === 1) cells.push({ propertyId: statusProp, value: { type: 'select', select: { id: doing } } })
      rows.push((await api('POST', `/views/${filled.defaultViewId}/rows`, { cells })).body.row.id)
    }
    const BOX = (id) => `[data-block-id="${id}"] .blk-database-preview`
    const shape = () => evaluate(`JSON.stringify({
        state: document.querySelector('${BOX(filled.id)}')?.dataset.state ?? null,
        headers: ${inlineHeaders(BOX(filled.id))},
        rows: [...document.querySelectorAll('${BOX(filled.id)} tbody tr')].map((e) => e.dataset.rowId),
        first: [...document.querySelectorAll('${BOX(filled.id)} tbody tr')].find((e) => e.dataset.rowId === ${JSON.stringify(rows[0])})?.textContent ?? null,
        more: document.querySelector('${BOX(filled.id)} [data-testid="db-load-more"]')?.textContent ?? null,
        empty: document.querySelector('${BOX(empty.id)} [data-testid="db-empty"]')?.textContent ?? null, // 머리의 잠금 줄(LO-1)이 섞이지 않게 빈 줄만 읽는다
      })`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
    const ready = await waitFor(`document.querySelector('${BOX(filled.id)}')?.dataset.state === 'ready' && document.querySelector('${BOX(empty.id)}')?.dataset.state === 'ready'`, 15000)
    const seen = JSON.parse(await shape())
    check('★ 이름 줄 아래에 첫 뷰의 표 — 머리(제목 · 상태) · 처음 10행 · 만든 행들',
      ready && seen.headers.length === 2 && seen.headers[1] === '상태' && seen.rows.length === 10 && seen.rows.every((id) => rows.includes(id)),
      JSON.stringify(seen))
    check('선택 칸은 옵션 이름으로 — id 를 그리지 않는다', (seen.first ?? '').includes('행 1') && (seen.first ?? '').includes('진행 중'), JSON.stringify(seen))
    check('★ 더 있으면 "더 보기" · 행이 없으면 "아직 행이 없습니다"', seen.more === '더 보기' && (seen.empty ?? '').includes('아직 행이 없습니다'), JSON.stringify(seen))

    await waitHydrated(`${BOX(filled.id)} [data-testid="db-row-open"]`)
    await clickSelector(`${BOX(filled.id)} tr[data-row-id="${rows[0]}"] [data-testid="db-row-open"]`)
    check('★ 제목 칸의 "열기" 는 그 행을 이 페이지 위의 피크로(IB-4)',
      await waitFor(`location.pathname + location.search === ${JSON.stringify(`/w/${workspaceId}/${host}?peek=${rows[0]}`)} && !!document.querySelector('[data-testid="row-peek"] [data-frame-page="${rows[0]}"]')`, 15000),
      await evaluate('location.pathname + location.search'))

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
    await waitFor(`document.querySelector('${BOX(filled.id)}')?.dataset.state === 'ready'`, 15000)
    await waitHydrated(`${BOX(filled.id)} [data-testid="db-load-more"]`)
    await clickSelector(`${BOX(filled.id)} [data-testid="db-load-more"]`)
    check('"더 보기" 는 나머지 행까지 — 이 페이지를 떠나지 않고', await waitFor(`document.querySelectorAll('${BOX(filled.id)} tbody tr[data-row-id]').length === 12 && location.pathname === ${JSON.stringify(`/w/${workspaceId}/${host}`)}`, 15000),
      await evaluate('location.pathname'))
  } catch (thrown) { await sectionThrew(thrown) } }
}
