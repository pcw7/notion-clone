import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, click, clickSelector, createUser, ctx, databaseRef, evaluate, inflightCount, joinAs, json, key, move,
    openTab, para, photos, readBody, rect, saveBody, sectionIf, sectionThrew, send, session, snap, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('본문 안의 데이터베이스 — 펼친 표 ↔ 링크 한 줄 (TI-1 · F-04-14)')) { try {
    // 정본 §3.5 [보강 TI-1]. 본문 안의 데이터베이스는 펼친 표(B)와 링크 한 줄(C) 두 모양이다 — ⋮⋮ 메뉴의 "페이지로 바꾸기" · "펼친 표로 바꾸기"가 서로 바꾼다.
    // C 는 표를 읽지도 붙이지도 않는다(새로고침 때 잠깐도 펴지 않는다). 남의 열린 화면도 새로고침 없이 따라온다. 슬래시 `/데이터베이스 — 전체 페이지` 는 C 로 만들고
    // 그 데이터베이스 화면으로 간다. 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다. 사진은 E2E_PHOTOS 폴더가 주어졌을 때만 찍는다.
    const stamp = Date.now()
    const until = async (read, ok, ms = 10000) => {
      let value = null
      for (let t = 0; t < ms; t += 200) {
        value = await read()
        if (ok(value)) return { ok: true, value }
        await sleep(200)
      }
      return { ok: false, value }
    }
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const { publishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    const inlineDb = async (pageOf, name, titles) => {
      const made = (await api('POST', `/pages/${pageOf}/databases`, { name })).body.database
      const stage = (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '상태', type: 'status' })).body.property.id
      const props = (await api('GET', `/data-sources/${made.dataSourceId}/properties`)).body.schema.properties
      const opt = Object.fromEntries(props.find((p) => p.id === stage).options.map((o) => [o.name, o.id]))
      const db = { id: made.id, ds: made.dataSourceId, view: made.defaultViewId, title: props.find((p) => p.type === 'title').id, rows: {} }
      for (const [i, text] of titles.entries()) {
        const cells = [{ propertyId: db.title, value: { type: 'title', title: [textRun(text)] } }, { propertyId: stage, value: { type: 'status', status: { id: opt[['시작 전', '진행 중', '완료'][i % 3]] } } }]
        db.rows[text] = (await api('POST', `/views/${db.view}/rows`, { cells })).body.row.id
      }
      await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '보드', groupBy: { property_id: stage } })
      return db
    }
    const BLOCK = (id) => `.blk-editor [data-block-id="${id}"]`
    const SHAPE = (id) => `document.querySelector('${BLOCK(id)} .blk-database-ref')?.dataset.shape`
    const TABLE = (id) => `document.querySelector('${BLOCK(id)} .blk-database-preview')?.dataset.state === 'ready'`
    const asTable = (id) => `${SHAPE(id)} === 'table' && ${TABLE(id)}`
    const asLine = (id) => `${SHAPE(id)} === 'line' && !document.querySelector('${BLOCK(id)} .blk-database-preview, ${BLOCK(id)} .blk-inline-db')`
    const here = (pageOf) => `/w/${workspaceId}/${pageOf}`
    const openPage = async (pageOf, want) => {
      await send('Page.navigate', { url: `${BASE}${here(pageOf)}` })
      await waitFor(`document.querySelector('[data-frame="page"] .blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      return waitFor(want, 15000)
    }
    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    const ITEM = '[data-testid="block-menu-db-inline"]'
    /** 그 블록의 손잡이(⋮⋮)를 눌러 메뉴를 연다 — 블록이 서고 폭이 잡힌 뒤에 포인터를 올린다. */
    const openMenu = async (id) => {
      await waitFor(`(() => { const e = document.querySelector('${BLOCK(id)}'); return !!e && e.getBoundingClientRect().width > 0 })()`, 10000)
      await evaluate(`document.querySelector('${BLOCK(id)}')?.scrollIntoView({ block: 'center' })`)
      const b = await rect(BLOCK(id))
      if (b === null) return false
      await move(b.x + Math.min(b.w / 2, 300), b.y + 10)
      await move(b.x + Math.min(b.w / 2, 300) + 3, b.y + 12)
      if (!(await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000))) return false
      const g = await rect('.blk-gutter-grip')
      await click(g.x + g.w / 2, g.y + g.h / 2)
      return waitFor(`!!document.querySelector('${MENU}')`, 5000)
    }
    const closeMenu = async () => {
      await key('Escape')
      await waitFor(`!document.querySelector('${MENU}')`, 3000)
    }
    const menuInfo = () => evaluate(`(() => {
        const m = document.querySelector('${MENU}')
        const item = document.querySelector('${ITEM}')
        return m ? { item: item ? item.textContent.trim() : null, fullWidth: !!document.querySelector('[data-testid="block-menu-db-full-width"]'), count: m.querySelectorAll('[role^="menuitem"]').length } : null
      })()`)
    /** 서버가 아는 모양과 세 가지 "바뀌지 않는다" — 행 · 뷰 · 본문. */
    const inlineOf = async (pageOf, db) => (await api('GET', `/pages/${pageOf}/page-ref-titles`)).body?.databaseInline?.[db.id]
    const world = async (pageOf, db) => JSON.stringify({
      rows: (await api('GET', `/views/${db.view}/rows`)).body?.rows?.map((r) => r.id).sort(),
      views: (await api('GET', `/databases/${db.id}/screen`)).body?.views?.map((v) => v.id),
      body: (await readBody(pageOf)).doc,
    })

    const page = (await api('POST', '/pages', { title: `모양 ${stamp}`, privateTop: true })).body.page.id
    const first = para('모양 앞 문단')
    const after = para('모양 뒤 문단')
    const db = await inlineDb(page, '모양 표', ['가 1', '가 2', '가 3'])
    const gaps = Array.from({ length: 24 }, (_, i) => para(`뒤 ${i}`))
    await saveBody(page, { blocks: [first, databaseRef(db), after, ...gaps] })
    await api('PATCH', `/databases/${db.id}`, { fullWidth: true })
    const mate = await joinAs(workspaceId, await createUser(`모양 편집자 ${stamp}`), 'member')
    const reader = await joinAs(workspaceId, await createUser(`모양 독자 ${stamp}`), 'member')
    await aclMod.grantAccess(ctx, page, { type: 'user', id: mate.userId }, 'full_access')
    await aclMod.grantAccess(ctx, page, { type: 'user', id: reader.userId }, 'view')
    const mateHeaders = { ...json, cookie: `nc_session=${mate.token}` }
    const extras = []
    let watch = null
    let theme = null
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })
      theme = await evaluate(`document.documentElement.dataset.theme ?? null`)

      // ── ① 펼친 표 → 링크 한 줄 ──
      await openPage(page, asTable(db.id))
      const tableText = await evaluate(`document.querySelector('${BLOCK(db.id)}').textContent`)
      const fullMark = await evaluate(`document.querySelector('${BLOCK(db.id)}').firstElementChild?.hasAttribute('data-wide') === true`)
      check('전제 — 처음에는 펼친 표다(행 셋 · 전체 폭 켜짐)', tableText.includes('가 1') && tableText.includes('가 3') && fullMark && (await inlineOf(page, db)) === true, JSON.stringify({ tableText: tableText.slice(0, 60), fullMark }))
      const worldBefore = await world(page, db)
      await snap('ti1-table-1280-light.png')
      const menuUp = await openMenu(db.id)
      const menuB = await menuInfo()
      await snap('ti1-menu-table-1280-light.png')
      // 사람이 보는 것은 블록의 화면 위 자리다 — 어느 칸이 구르든 그 블록 위쪽 끝(이름 줄)이 같은 자리에 있어야 한다
      const TOP = `document.querySelector('${BLOCK(db.id)} .blk-database-link')?.getBoundingClientRect().top ?? null`
      const FIRST = `document.querySelector('${BLOCK(first.id)}')?.getBoundingClientRect().top ?? null`
      const scrollBefore = await evaluate(TOP)
      const firstBefore = await evaluate(FIRST)
      const pickedBefore = await evaluate(`document.querySelector('${BLOCK(db.id)}').classList.contains('blk-selected')`)
      // 도우미 clickSelector 는 누르기 전에 그 요소를 화면 가운데로 굴린다 — 사람은 메뉴 항목을 굴리지 않고 누르므로 그 자리를 그대로 누른다
      const itemBox = await rect(ITEM)
      await click(itemBox.x + itemBox.w / 2, itemBox.y + itemBox.h / 2)
      const lined = await waitFor(asLine(db.id), 10000)
      const stored = await until(() => inlineOf(page, db), (v) => v === false)
      const scrollAfter = await evaluate(TOP)
      const pickedAfter = await evaluate(`document.querySelector('${BLOCK(db.id)}').classList.contains('blk-selected')`)
      check('★ ⋮⋮ → "페이지로 바꾸기" — 표가 사라지고 링크 한 줄만 남는다(서버도 false) · "전체 폭"은 펼친 표에만 있다',
        menuUp && menuB?.item === '페이지로 바꾸기' && menuB.fullWidth === true && lined && stored.ok, JSON.stringify({ menuUp, menuB, lined, stored: stored.value }))
      check('★ 바꾼 뒤 고른 블록 · 스크롤이 튀지 않는다(고른 블록은 그대로 · 스크롤은 같은 자리)', pickedBefore === pickedAfter && Math.abs(scrollAfter - scrollBefore) <= 2, JSON.stringify({ pickedBefore, pickedAfter, scrollBefore, scrollAfter, firstBefore, firstAfter: await evaluate(FIRST) }))
      check('★ 행 · 뷰 · 본문은 그대로다(옮기지도 지우지도 않는다)', (await world(page, db)) === worldBefore, JSON.stringify({ before: worldBefore.slice(0, 120) }))
      await snap('ti1-line-1280-light.png')

      // ── ② 새로고침 — 표를 잠깐도 펴지 않고 · 행을 읽지 않는다 ──
      watch = (await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `window.__ti1Table = 0; new MutationObserver(() => { if (document.querySelector('.blk-editor .blk-database-preview, .blk-editor .blk-inline-db')) window.__ti1Table += 1 }).observe(document, { childList: true, subtree: true })`,
      })).identifier
      const since = Date.now()
      await openPage(page, asLine(db.id))
      await until(() => inflightCount(), (n) => n === 0, 8000)
      const peeked = await evaluate(`window.__ti1Table`)
      const reads = e2e.cdp.recentRequests(since).filter((r) => r.includes(`/databases/${db.id}`) || r.includes(`/views/${db.view}`) || r.includes(`/data-sources/${db.ds}`))
      check('★ 새로고침해도 링크 한 줄이다 — 표는 잠깐도 서지 않고 그 표를 읽는 요청이 하나도 없다', peeked === 0 && reads.length === 0, JSON.stringify({ peeked, reads }))
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watch })
      watch = null

      // ── ③ 링크 한 줄을 누르면 그 데이터베이스 화면으로 ──
      await clickSelector(`${BLOCK(db.id)} .blk-database-link`)
      const went = await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}/db/${db.id}`)} && document.body.textContent.includes('가 1')`, 15000)
      check('★ 링크 한 줄을 누르면 그 데이터베이스 화면으로 간다(행이 그대로 있다)', went, await evaluate('location.pathname'))

      // ── ④ 링크 한 줄 → 펼친 표 ──
      await openPage(page, asLine(db.id))
      const menuUpC = await openMenu(db.id)
      const menuC = await menuInfo()
      await snap('ti1-menu-line-1280-light.png')
      await clickSelector(ITEM)
      const opened = await waitFor(asTable(db.id), 15000)
      const openText = await evaluate(`document.querySelector('${BLOCK(db.id)}').textContent`)
      const openWide = await evaluate(`document.querySelector('${BLOCK(db.id)}').firstElementChild?.hasAttribute('data-wide') === true`)
      const tabs = await evaluate(`document.querySelectorAll('${BLOCK(db.id)} [data-testid="db-view-tab"]').length`)
      const storedTrue = await until(() => inlineOf(page, db), (v) => v === true)
      check('★ "펼친 표로 바꾸기" — 표가 나타난다(행 · 뷰 탭 둘 · 전체 폭 그대로) · C 의 메뉴에는 "전체 폭"이 없다',
        menuUpC && menuC?.item === '펼친 표로 바꾸기' && menuC.fullWidth === false && opened && openText.includes('가 2') && openWide && tabs === 2 && storedTrue.ok,
        JSON.stringify({ menuC, opened, openWide, tabs, storedTrue: storedTrue.value }))
      check('★ 되돌려도 행 · 뷰 · 본문은 그대로다', (await world(page, db)) === worldBefore, JSON.stringify({ before: worldBefore.slice(0, 120) }))
      check('★ 펼친 표는 새로고침해도 표다', await openPage(page, asTable(db.id)), await evaluate(SHAPE(db.id)))

      // ── ⑤ 남의 열린 화면은 새로고침 없이 따라온다(양쪽 방향) ──
      const viewer = await openTab(`${BASE}${here(page)}`)
      try {
        await viewer.waitFor(`document.querySelector('[data-frame="page"] .blk-editor')?.getAttribute('contenteditable') === 'true' && ${asTable(db.id)}`, 20000)
        const toLine = await api('PATCH', `/databases/${db.id}`, { inline: false }, mateHeaders)
        const sawLine = await viewer.waitFor(asLine(db.id), 30000)
        const toTable = await api('PATCH', `/databases/${db.id}`, { inline: true }, mateHeaders)
        const sawTable = await viewer.waitFor(asTable(db.id), 30000)
        check('★ 다른 사람이 바꾸면 열려 있는 화면이 새로고침 없이 따라온다 — 펼친 표 → 링크 한 줄 → 펼친 표', toLine.status === 200 && sawLine && toTable.status === 200 && sawTable, JSON.stringify({ toLine: toLine.status, sawLine, toTable: toTable.status, sawTable }))
      } finally {
        await viewer.close()
      }

      // ── ⑥ 슬래시 — 전체 페이지 데이터베이스 ──
      const host = (await api('POST', '/pages', { title: `모양 슬래시 ${stamp}`, privateTop: true })).body.page.id
      extras.push(host)
      const line = randomUUID()
      await saveBody(host, { blocks: [para('슬래시 앞 글'), { id: line, type: 'paragraph', title: [], properties: {}, format: {}, children: [] }] })
      await send('Page.navigate', { url: `${BASE}${here(host)}` })
      await waitFor(`!!document.querySelector('[data-block-id="${line}"] p')`, 15000)
      let focused = false
      for (let i = 0; i < 20 && !focused; i += 1) {
        await clickSelector(`[data-block-id="${line}"] p`)
        focused = await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${line}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 500)
      }
      await typeText('/')
      await typeText('전체페이지')
      const OPTION = `[role="listbox"][aria-label="블록 삽입"] [role="option"]`
      const listed = await waitFor(`[...document.querySelectorAll('${OPTION}')].some((o) => (o.textContent ?? '').includes('데이터베이스 — 전체 페이지'))`, 5000)
      await snap('ti1-slash-1280-light.png')
      await key('Enter')
      const gone = await waitFor(`/^\\/w\\/${workspaceId}\\/db\\/[0-9a-f-]{36}$/.test(location.pathname)`, 15000)
      const madeId = gone ? (await evaluate('location.pathname')).split('/').pop() : null
      check('★ 슬래시 "데이터베이스 — 전체 페이지" — 만들고 그 데이터베이스 화면으로 간다', focused && listed && gone, JSON.stringify({ focused, listed, gone }))
      await evaluate('history.back()')
      const back = await waitFor(`document.querySelector('[data-frame="page"] .blk-editor') && [...document.querySelectorAll('.blk-editor .blk-database-ref')].length === 1 && document.querySelector('.blk-editor .blk-database-ref').dataset.shape === 'line'`, 20000)
      const madeRef = madeId === null ? null : await evaluate(`!!document.querySelector('${BLOCK(madeId)} .blk-database-link')`)
      const madeTable = await evaluate(`!!document.querySelector('.blk-editor .blk-database-preview')`)
      check('★ 돌아오면 본문에 링크 한 줄이 서 있다(표는 없다) — 서버도 false', back && madeRef === true && madeTable === false && madeId !== null && (await inlineOf(host, { id: madeId })) === false, JSON.stringify({ back, madeRef, madeTable, madeId }))

      // ── ⑦ 공개 화면 ──
      await api('PATCH', `/databases/${db.id}`, { inline: false })
      const published = await publishPage(ctx, page)
      const token = published.ok ? published.value.token : null
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      const LINK = `a[data-testid="public-database-link"][data-database-id="${db.id}"]`
      const linkUp = await waitFor(`!!document.querySelector('${LINK}')`, 15000)
      const pubInfo = await evaluate(`({ table: !!document.querySelector('[data-testid="public-inline-database"]'), rows: document.querySelectorAll('[data-testid="public-db-row"]').length, text: document.querySelector('${LINK}')?.textContent?.trim() ?? null })`)
      await snap('ti1-public-1280-light.png')
      await clickSelector(LINK)
      const pubScreen = await waitFor(`location.pathname === ${JSON.stringify(`/p/${token}/${db.id}`)} && document.querySelectorAll('[data-testid="public-table"] [data-testid="public-db-row"]').length === 3`, 15000)
      check('★ 공개 화면 — 링크 한 줄(표 없음 · 행 없음)이고 누르면 공개 데이터베이스 화면으로 간다', token !== null && linkUp && !pubInfo.table && pubInfo.rows === 0 && (pubInfo.text ?? '').includes('모양 표') && pubScreen, JSON.stringify({ linkUp, pubInfo, pubScreen }))
      await api('DELETE', `/pages/${page}/publish`)
      await api('PATCH', `/databases/${db.id}`, { inline: true })

      // ── ⑧ 항목이 없는 사람 · 데이터베이스 ──
      await openPage(page, asTable(db.id))
      await api('PUT', `/databases/${db.id}/lock`)
      await send('Page.navigate', { url: `${BASE}${here(page)}` })
      await waitFor(`document.querySelector('[data-frame="page"] .blk-editor')?.getAttribute('contenteditable') === 'true' && ${asTable(db.id)}`, 15000)
      const lockedMenu = (await openMenu(db.id)) ? await menuInfo() : null
      await closeMenu().catch(() => undefined)
      await api('DELETE', `/databases/${db.id}/lock`)
      check('★ 잠긴 데이터베이스에는 모양 항목이 없다(메뉴의 다른 항목은 그대로)', lockedMenu !== null && lockedMenu.item === null && lockedMenu.count > 3, JSON.stringify(lockedMenu))

      const linked = (await api('POST', `/pages/${page}/databases`, { name: '모양 연결', linkedDataSourceId: db.ds })).body?.database
      await saveBody(page, { blocks: [first, databaseRef(db), databaseRef(linked), after, ...gaps] })
      await send('Page.navigate', { url: `${BASE}${here(page)}` })
      await waitFor(`document.querySelector('[data-frame="page"] .blk-editor')?.getAttribute('contenteditable') === 'true' && !!document.querySelector('${BLOCK(linked.id)} .blk-database-preview[data-state="ready"]')`, 15000)
      const linkedMenu = (await openMenu(linked.id)) ? await menuInfo() : null
      await closeMenu().catch(() => undefined)
      const linkedPatch = await api('PATCH', `/databases/${linked.id}`, { inline: false })
      check('★ 연결된 데이터베이스에는 모양 항목이 없다 — 라우트도 400', linkedMenu !== null && linkedMenu.item === null && linkedPatch.status === 400, JSON.stringify({ linkedMenu, status: linkedPatch.status }))

      await browseAs(reader.token)
      await openPage(page, asTable(db.id))
      const viewerHandle = await evaluate(`!!document.querySelector('.blk-gutter')`)
      const readerPatch = await api('PATCH', `/databases/${db.id}`, { inline: false }, { ...json, cookie: `nc_session=${reader.token}` })
      await api('PATCH', `/databases/${db.id}`, { inline: false }) // 소유자로 — 읽기만 하는 사람 화면의 C 도 본다
      await openPage(page, asLine(db.id))
      const readerLineHandle = await evaluate(`!!document.querySelector('.blk-gutter')`)
      await api('PATCH', `/databases/${db.id}`, { inline: true })
      await browseAs(session)
      check('★ 보기만 하는 사람에게는 손잡이도 메뉴도 없다(펼친 표 · 링크 한 줄 모두) — 라우트는 403', viewerHandle === false && readerLineHandle === false && readerPatch.status === 403, JSON.stringify({ viewerHandle, readerLineHandle, status: readerPatch.status }))

      // ── 사진 — 어두운 화면 · 폭 390 ──
      if (photos !== '') {
        await api('PATCH', `/databases/${db.id}`, { inline: false })
        await evaluate(`document.documentElement.dataset.theme = 'dark'`)
        await openPage(page, asLine(db.id))
        await evaluate(`document.documentElement.dataset.theme = 'dark'`)
        await snap('ti1-line-1280-dark.png')
        await openMenu(db.id)
        await snap('ti1-menu-line-1280-dark.png')
        await closeMenu().catch(() => undefined)
        await evaluate(`document.documentElement.dataset.theme = '${theme ?? 'system'}'`)
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false })
        await openPage(page, asLine(db.id))
        await snap('ti1-line-390.png')
        await api('PATCH', `/databases/${db.id}`, { inline: true })
        await openPage(page, asTable(db.id))
        await snap('ti1-table-390.png')
      }
    } finally {
      if (watch !== null) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watch }).catch(() => undefined)
      await browseAs(session)
      await send('Emulation.clearDeviceMetricsOverride')
      await api('DELETE', `/pages/${page}/publish`)
      await api('POST', `/pages/${page}/trash`, {})
      for (const one of extras) await api('POST', `/pages/${one}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
