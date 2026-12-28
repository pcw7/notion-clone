import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { api, authed, BASE, check, createUser, joinAs, sectionIf, sectionThrew, textRun, workspaceId } = e2e

  if (sectionIf('본문 표의 묶음 — 서버 (IB-1a · F-04-14)')) { try {
    // 정본 [보강 IB-1]. 데이터베이스 화면의 준비(`readViewScreen`)를 JSON 으로 주는 `GET …/databases/{id}/screen` — 스스로 데이터를 만든다(API).
    // 열두 행 중 열 줄 · 뷰의 정렬 · 거르기 그대로 · 다음 커서 · 받은 커서로 행 변경을 이으면 그 뒤의 행이 온다 · 로그인 안 함 401 · 권한 없는 멤버 404 ·
    // 게스트(공유받은 페이지 안의 인라인) 200 · 그룹 표는 그룹마다의 행 · 보드는 열마다의 카드 · 차트는 셈 · 폼은 unsupported · 답은 쓸 때마다 다시 묻는다.
    const stamp = Date.now()
    const screenOf = async (databaseId, view = null, headers = authed) => {
      const r = await fetch(`${BASE}/api/workspaces/${workspaceId}/databases/${databaseId}/screen${view === null ? '' : `?v=${view}`}`, { headers })
      return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json().catch(() => null) }
    }

    const db = (await api('POST', '/databases', { name: `묶음 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const qty = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
    const stage = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const addRow = async (n) => (await api('POST', `/views/${view}/rows`, {
      cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(`행 ${n}`)] } },
        { propertyId: qty, value: { type: 'number', number: n } },
      ],
    })).body.row.id
    for (let n = 1; n <= 12; n += 1) await addRow(n)
    await api('PATCH', `/views/${view}`, { sorts: [{ property_id: qty, direction: 'desc' }] })
    const qtyOf = (row) => row.properties[qty]?.number

    // ① 열두 행 중 열 줄 — 뷰의 정렬 그대로 · 다음 커서 · 머리
    const first = await screenOf(db.id)
    const b = first.body
    check('★ 열두 행 중 열 줄 — 뷰의 정렬(수량 내림차순) 그대로 · 더 있다 · 다음 커서',
      first.status === 200 && b?.state === 'ok' && b.table.rows.length === 10 && b.table.rows.map(qtyOf).join() === '12,11,10,9,8,7,6,5,4,3'
        && b.table.hasMore === true && typeof b.table.nextCursor === 'string',
      JSON.stringify([first.status, b?.state, b?.table?.rows?.map(qtyOf), b?.table?.hasMore, b?.table?.nextCursor]))
    check('머리 — 데이터베이스 · 뷰 목록 · 고른 뷰 · 커서 · 시각 · 잠금 · 묶음 키',
      b?.databaseId === db.id && b.viewId === view && b.views.length === 1 && b.views[0].id === view && typeof b.cursor === 'string' && typeof b.renderedAt === 'number'
        && b.lock?.locked === false && typeof b.contentKey === 'string' && b.table.workspaceId === workspaceId && b.table.viewId === view && b.table.dataSourceId === db.dataSourceId,
      JSON.stringify({ ...b, table: undefined }))
    // IB-1a 는 no-store 였다 — 본문이 이 길을 부르면 그 페이지가 뒤로 가기 캐시에 들지 못한다(FX-17 과 같은 까닭 · IB-1b 가 고쳤다)
    check('★ 답은 그 사람의 것이고 쓸 때마다 다시 묻는다(private, no-cache) · 뒤로 가기 캐시를 막지 않는다(no-store 아님)',
      (first.cache ?? '').includes('private') && (first.cache ?? '').includes('no-cache') && !(first.cache ?? '').includes('no-store'), String(first.cache))

    // ② 거르기 그대로 — 수량 > 4 이면 8줄 · 더 없다
    await api('PATCH', `/views/${view}`, { filter: { property_id: qty, operator: 'greater_than', value: 4 } })
    const filtered = (await screenOf(db.id)).body
    check('★ 뷰의 거르기 그대로 — 수량 > 4 이면 8줄이고 더 없다', filtered?.state === 'ok' && filtered.table.rows.length === 8 && filtered.table.hasMore === false && filtered.table.nextCursor === null,
      JSON.stringify([filtered?.state, filtered?.table?.rows?.length, filtered?.table?.hasMore]))
    check('거른 묶음은 다른 `contentKey` 다(표가 새로 선다)', filtered?.contentKey !== b?.contentKey)
    await api('PATCH', `/views/${view}`, { filter: null })

    // ③ 커서 — 묶음을 받은 뒤 행을 하나 더하고, 그 커서로 변경을 이으면 그 행이 온다
    const early = (await screenOf(db.id)).body
    const lateRow = await addRow(99)
    let delta = null
    for (let t = 0; t < 8000; t += 200) {
      const r = await api('GET', `/data-sources/${db.dataSourceId}/changes/delta?after=${encodeURIComponent(early.cursor)}&view=${view}`)
      if (r.status === 200 && r.body && !r.body.behind && (r.body.rows ?? []).some((row) => row.id === lateRow)) { delta = r.body; break }
      await sleep(200)
    }
    check('★ 묶음의 커서로 변경을 이으면 그 사이에 더한 행이 온다(커서를 읽기 전에 받는다)',
      delta !== null && delta.reset !== true && delta.rows.some((row) => row.id === lateRow && row.kind === 'row_upsert'), JSON.stringify(delta))

    // ④ 로그인 안 함 401 · 권한 없는 멤버 404 · uuid 아님 404
    const anon = await fetch(`${BASE}/api/workspaces/${workspaceId}/databases/${db.id}/screen`)
    check('★ 로그인하지 않으면 401', anon.status === 401, String(anon.status))
    const mate = await joinAs(workspaceId, await createUser(`묶음 동료 ${stamp}`), 'member')
    const mateHeaders = { ...authed, cookie: `nc_session=${mate.token}` }
    const hidden = await screenOf(db.id, null, mateHeaders) // 데이터베이스는 privateTop — 동료에게 닿지 않는다
    check('★ 볼 수 없는 멤버에게는 404(없는 것과 같다)', hidden.status === 404 && hidden.body?.error === 'not_found' && !JSON.stringify(hidden.body).includes(`묶음 ${stamp}`), JSON.stringify([hidden.status, hidden.body]))
    check('uuid 가 아닌 주소도 404', (await screenOf('not-a-uuid')).status === 404)

    // ⑤ 그룹이 걸린 표 — 그룹마다의 행(IB-2b) · 보드 — 열마다의 카드(IB-5a) · 차트 — 셈만(IB-5b) · 폼 — unsupported(행을 싣지 않는다)
    const grouped = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '그룹 표', groupBy: { property_id: stage } })).body.view
    const board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '보드', groupBy: { property_id: stage } })).body.view
    const chart = (await api('POST', `/databases/${db.id}/views`, { type: 'chart', name: '차트' })).body.view
    const g = (await screenOf(db.id, grouped.id)).body
    const bd = (await screenOf(db.id, board.id)).body
    const ch = (await screenOf(db.id, chart.id)).body
    const form = (await api('POST', `/databases/${db.id}/forms`, { name: '폼' })).body.form.viewId
    const fm = (await screenOf(db.id, form)).body
    check('★ 그룹이 걸린 표는 ok · grouped — 행은 그룹마다 처음 열 줄이고 평평한 표의 props 는 없다(IB-2b)',
      g?.state === 'ok' && g.shape === 'grouped' && g.viewId === grouped.id && !('table' in g) && g.views.length === 4
        && g.grouped.groups.map((x) => `${x.rows.length}/${x.count}/${x.hasMore}`).join() === '10/13/true',
      JSON.stringify([g?.state, g?.shape, g?.grouped?.groups?.map((x) => [x.key, x.rows.length, x.count, x.hasMore])]))
    check('★ 보드는 ok · board — 카드는 열마다 처음 열 장이다(IB-5a)',
      bd?.state === 'ok' && bd.shape === 'board' && !('table' in bd) && bd.board.groups.map((x) => `${x.rows.length}/${x.count}/${x.hasMore}`).join() === '10/13/true', JSON.stringify([bd?.state, bd?.shape]))
    check('★ 차트는 ok · chart — 셈만 싣고 행은 없다(IB-5b)',
      ch?.state === 'ok' && ch.shape === 'chart' && !('table' in ch) && ch.chart.summary.groups.reduce((n, x) => n + x.count, 0) === 13 && !JSON.stringify(ch.chart).includes('행 99'), JSON.stringify(ch?.chart ?? ch))
    check('★ 폼은 unsupported · view_type — 표 · 행이 없다', fm?.state === 'unsupported' && fm.reason === 'view_type' && !('table' in fm) && !('board' in fm), JSON.stringify(fm))

    // ⑥ 게스트(공유받은 페이지 안의 인라인) 200 · 공유받지 않은 게스트는 404
    const host = (await api('POST', '/pages', { title: `묶음 호스트 ${stamp}`, privateTop: true })).body.page.id
    const inline = (await api('POST', `/pages/${host}/databases`, { name: `인라인 묶음 ${stamp}` })).body.database
    const guest = await joinAs(workspaceId, await createUser(`묶음 손님 ${stamp}`), 'guest')
    const outsider = await joinAs(workspaceId, await createUser(`묶음 다른 손님 ${stamp}`), 'guest')
    const guestHeaders = { ...authed, cookie: `nc_session=${guest.token}` }
    const before = await screenOf(inline.id, null, guestHeaders)
    await api('POST', `/pages/${host}/access`, { action: 'grant', principal: { type: 'user', id: guest.userId }, level: 'view' })
    const shared = await screenOf(inline.id, null, guestHeaders)
    const stranger = await screenOf(inline.id, null, { ...authed, cookie: `nc_session=${outsider.token}` })
    check('★ 공유받은 페이지 안의 인라인 데이터베이스는 게스트에게 200 · 공유받기 전에는 404 · 공유받지 않은 게스트도 404',
      before.status === 404 && shared.status === 200 && shared.body?.state === 'ok' && shared.body.table.access.canEditContent === false && stranger.status === 404,
      JSON.stringify([before.status, shared.status, shared.body?.state, shared.body?.table?.access, stranger.status]))
  } catch (thrown) { await sectionThrew(thrown) } }
}
