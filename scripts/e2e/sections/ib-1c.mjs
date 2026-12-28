import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, browseAs, check, clickSelector, createUser, databaseRef, evaluate, gap, joinAs, key, openPageEditor, para, saveBody, sectionIf,
    sectionThrew, send, session, textOf, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('본문 안의 표 — 바로 따라온다 (IB-1c · F-04-24)')) { try {
    // 정본 §3.5 [보강 IB-1] ⑪ ~ ⑬. 한 페이지에 켜진 표 하나만 변경 알림을 구독한다 — 어느 표인가 · 켜질 때 그 사이를 메우는가 · 꺼지면 닫히는가.
    // 구독은 두 곳에서 센다: 화면이 만든 EventSource(주소 · 닫혔나)와 CDP 의 열린 요청. 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const titled = (db, text) => ({ propertyId: db.title, value: { type: 'title', title: [textRun(text)] } })
    const number = (db, n) => ({ propertyId: db.qty, value: { type: 'number', number: n } })
    const newPage = async (title) => (await api('POST', '/pages', { title: `${title} ${stamp}`, privateTop: true })).body.page.id
    const addRow = async (db, text) => (await api('POST', `/views/${db.view}/rows`, { cells: [titled(db, text)] })).body.row.id
    const inlineDb = async (page, name, n) => {
      const made = (await api('POST', `/pages/${page}/databases`, { name })).body.database
      const qty = (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
      const title = (await api('GET', `/views/${made.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const db = { id: made.id, view: made.defaultViewId, source: made.dataSourceId, qty, title, rows: [] }
      for (let i = 1; i <= n; i += 1) db.rows.push(await addRow(db, `${name} ${i}`))
      return db
    }
    const BOX = (id) => `[data-block-id="${id}"] .blk-database-preview`
    const TABLE = (id) => `${BOX(id)} [data-testid="db-table"]`
    const CELL = (db, row, prop) => `${BOX(db.id)} tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
    const INPUT = `.blk-inline-db [data-testid="db-cell-input"]`
    const hasText = (db, text, ms = 8000) => waitFor(`(document.querySelector('${TABLE(db.id)}')?.textContent ?? '').includes(${JSON.stringify(text)})`, ms)
    const tableUp = (id) => waitFor(`document.querySelector('${BOX(id)}')?.dataset.state === 'ready' && !!document.querySelector('${TABLE(id)}')`, 20000)
    const sync = (db) => evaluate(`(() => { const t = document.querySelector('${TABLE(db.id)}'); return t ? { last: t.dataset.sync ?? null, delta: Number(t.dataset.syncDelta), full: Number(t.dataset.syncFull) } : null })()`)
    /** 이 문서가 연 표 구독 — 지금 열린 것의 소스 · 여태 연 횟수 · 켜진 표. */
    const STREAMS = `(() => {
        const all = window.__liStreams.filter((s) => /\\/data-sources\\/[^/]+\\/changes/.test(s.url))
        return {
          open: all.filter((s) => s.readyState !== 2).map((s) => s.url.split('/data-sources/')[1].split('/')[0]),
          opened: all.length,
          live: [...document.querySelectorAll('[data-live]')].map((e) => e.closest('[data-block-id]').dataset.blockId),
        }
      })()`
    const streams = () => evaluate(STREAMS)
    /** 그 표만 켜져 있고 열린 구독도 그 소스 하나다. */
    const onlyLive = (db, ms = 8000) => waitFor(`(() => { const s = ${STREAMS}; return s.live.join() === '${db.id}' && s.open.join() === '${db.source}' })()`, ms)
    const mark = (db, name) => evaluate(`(() => { window['${name}'] = document.querySelector('${TABLE(db.id)}'); return true })()`)
    const sameTable = (db, name) => evaluate(`window['${name}'] !== undefined && window['${name}'] === document.querySelector('${TABLE(db.id)}')`)
    const center = (sel) => evaluate(`(() => { document.querySelector('${sel}').scrollIntoView({ block: 'center' }); return window.scrollY })()`)
    const editCell = async (sel) => {
      for (let i = 0; i < 5; i += 1) {
        await waitHydrated(sel)
        await clickSelector(sel)
        await key('Enter')
        if (await waitFor(`document.activeElement?.matches('${INPUT}') && document.activeElement.closest('td') === document.querySelector(${JSON.stringify(sel)})`, 1500)) return true
      }
      return false
    }
    const typing = () => evaluate(`({ input: !!document.activeElement?.matches('${INPUT}'), value: document.activeElement?.value ?? null })`)

    const { identifier: watch } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        window.__liStreams = []
        window.EventSource = class extends EventSource { constructor(url, init) { super(url, init); window.__liStreams.push(this) } }
      ` })
    const pages = []
    try {
      // 가 · 나는 붙어 있고 다는 멀다(한 화면에 같이 들지 않는다)
      const page = await newPage('따라오는 본문')
      pages.push(page)
      const a = await inlineDb(page, '가', 3)
      const b = await inlineDb(page, '나', 3)
      const c = await inlineDb(page, '다', 2)
      const front = para('앞 글')
      await saveBody(page, { blocks: [front, databaseRef(a), databaseRef(b), ...gap(30, '사이'), databaseRef(c), ...gap(30, '끝')] })

      // ── ① 하나만 · 바로 따라온다 ──
      await openPageEditor(page)
      const up = (await tableUp(a.id)) && (await tableUp(b.id))
      const first = await onlyLive(a)
      await sleep(1000)
      const atFirst = await streams()
      check('★ 표가 여럿이어도 열린 표 변경 구독은 하나다 — 화면에 보이는 것 중 맨 위 · 한 번만 열었다',
        up && first && atFirst.open.length === 1 && atFirst.opened === 1 && e2e.cdp.openStreams() === 1, JSON.stringify({ up, atFirst, cdp: e2e.cdp.openStreams() }))

      await mark(a, '__liA')
      await mark(b, '__liB')
      await api('PATCH', `/rows/${a.rows[0]}`, { cells: [titled(a, '남이 고친 가')] })
      const changed = await hasText(a, '남이 고친 가')
      await addRow(a, '남이 더한 가')
      const added = await hasText(a, '남이 더한 가')
      await api('POST', `/pages/${a.rows[1]}/trash`, {})
      const removed = await waitFor(`!!document.querySelector('${TABLE(a.id)}') && !document.querySelector('${BOX(a.id)} tr[data-row-id="${a.rows[1]}"]')`, 8000)
      const followed = await sync(a)
      check('★ 켜진 표 — 다른 요청이 고친 칸 · 더한 행 · 지운 행이 새로고침 없이 선다(바뀐 행만 받고 · 표는 새로 서지 않았다)',
        changed && added && removed && followed?.last === 'delta' && (await sameTable(a, '__liA')), JSON.stringify({ changed, added, removed, followed, text: await textOf(TABLE(a.id)) }))

      // ── ② 꺼진 표를 누르면 그 사이가 메워진다 ──
      await api('PATCH', `/rows/${b.rows[0]}`, { cells: [titled(b, '꺼진 동안 고친 나')] })
      await addRow(b, '꺼진 동안 더한 나')
      await api('POST', `/pages/${b.rows[1]}/trash`, {})
      await sleep(1500)
      const stale = await textOf(TABLE(b.id))
      const base = await sync(b)
      await clickSelector(CELL(b, b.rows[0], b.qty))
      const moved = await onlyLive(b)
      const caught = (await hasText(b, '꺼진 동안 고친 나')) && (await hasText(b, '꺼진 동안 더한 나')) && (await waitFor(`!document.querySelector('${BOX(b.id)} tr[data-row-id="${b.rows[1]}"]')`, 5000))
      const afterMove = await evaluate(`({ ...${STREAMS}, closed: window.__liStreams.filter((s) => s.readyState === 2).map((s) => s.url.split('/data-sources/')[1].split('/')[0]), after: window.__liStreams.at(-1).url.includes('after='), inB: !!document.activeElement?.closest('${BOX(b.id)}') })`)
      check('전제 — 꺼진 표는 그 사이의 변경을 모른다', !(stale ?? '').includes('꺼진 동안') && (stale ?? '').includes('나 2'), stale)
      check('★ 꺼진 표를 누르면 구독이 옮겨 가고(앞 표의 것은 닫힌다) 그 사이의 고친 칸 · 더한 행 · 지운 행이 메워진다 — 표는 새로 서지 않고 고른 칸도 그대로',
        moved && caught && afterMove.closed.join() === a.source && afterMove.opened === 2 && e2e.cdp.openStreams() === 1 && afterMove.after && afterMove.inB && (await sameTable(b, '__liB')),
        JSON.stringify({ moved, caught, afterMove, cdp: e2e.cdp.openStreams(), base, sync: await sync(b), text: await textOf(TABLE(b.id)) }))

      // ── ③ 치는 중 — 본문에서 · 칸에서 ──
      // 표는 포커스가 떠나도 고른 칸을 기억하고 켜져 있다 — 맞추기가 그 칸에 포커스를 되가져가면 본문에 치던 글이 표로 샌다
      for (let i = 0; i < 20; i += 1) {
        await clickSelector(`[data-block-id="${front.id}"] p`)
        await key('End')
        if (await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${front.id}"]')?.contains(getSelection()?.anchorNode ?? null)`, 500)) break
      }
      await typeText(' 본문에')
      await addRow(b, '본문에 치는 중에 온 나')
      const arrived = await hasText(b, '본문에 치는 중에 온 나')
      await sleep(300)
      // 포커스를 직접 본다 — CDP 의 글 넣기는 포커스를 뺏겨도 본문의 선택 자리에 들어가 글만 보면 놓친다(진짜 키보드는 포커스가 든 칸으로 간다)
      const writing = await evaluate(`({ body: document.activeElement?.classList.contains('ProseMirror') === true, active: String(document.activeElement?.tagName) + ' ' + String(document.activeElement?.className).slice(0, 60) })`)
      await typeText(' 이어 친다')
      check('★ 본문에 글을 치는 동안 켜진 표에 온 변경이 캐럿을 표로 가져가지 않는다',
        arrived && writing.body && (await onlyLive(b)) && (await textOf(`[data-block-id="${front.id}"] p`)) === '앞 글 본문에 이어 친다', JSON.stringify({ arrived, writing, front: await textOf(`[data-block-id="${front.id}"] p`) }))
      const opening = await editCell(CELL(b, b.rows[0], b.title))
      await typeText(' 초안')
      await api('PATCH', `/rows/${b.rows[0]}`, { cells: [number(b, 77)] })
      await addRow(b, '치는 중에 온 나')
      const others = await hasText(b, '치는 중에 온 나')
      await sleep(600)
      const during = await typing()
      await key('Enter')
      const landed = await waitFor(`(document.querySelector('${CELL(b, b.rows[0], b.qty)}')?.textContent ?? '').includes('77') && (document.querySelector('${CELL(b, b.rows[0], b.title)}')?.textContent ?? '').includes('꺼진 동안 고친 나 초안')`, 8000)
      check('★ 칸에 치는 중에 온 변경이 초안을 지우지 않고 · 다른 행은 곧 서고 · 치던 행의 것은 끝나면 들어온다',
        opening && others && during.input && during.value === '꺼진 동안 고친 나 초안' && landed, JSON.stringify({ opening, others, during, landed, text: await textOf(TABLE(b.id)) }))

      // ── ④ 굴리기 ──
      await editCell(CELL(b, b.rows[0], b.title))
      await center(BOX(c.id))
      const cUp = await tableUp(c.id)
      await sleep(1200)
      const held = await streams()
      const still = await typing()
      check('★ 치고 있는 표는 화면 밖으로 나가도 켜져 있다', cUp && held.live.join() === b.id && held.open.join() === b.source && still.input, JSON.stringify({ held, still }))
      await evaluate(`document.activeElement.blur()`)
      await center(BOX(c.id))
      check('★ 치기가 끝났고 화면 밖이면 다음 표로 옮겨 간다', await onlyLive(c), JSON.stringify(await streams()))
      const bottom = await center(BOX(c.id))
      // 두 자리를 80ms 마다 오간다(끝은 다의 자리) — 부하로 한 자리에 오래 섰으면 이 물음이 아니므로 다시 한다
      let flick = null
      for (let i = 0; i < 4 && (flick === null || flick.gap > 300); i += 1) {
        await onlyLive(c)
        const before = (await streams()).opened
        const widest = await evaluate(`new Promise((resolve) => {
            let n = 0
            let last = performance.now()
            let widest = 0
            const step = () => {
              const now = performance.now()
              widest = Math.max(widest, now - last)
              last = now
              if (n === 16) return resolve(widest)
              window.scrollTo(0, n % 2 === 0 ? 0 : ${bottom})
              n += 1
              setTimeout(step, 80)
            }
            step()
          })`)
        await sleep(1000)
        flick = { gap: Math.round(widest), before, ...(await streams()) }
      }
      check('★ 빠르게 굴리는 동안 구독을 여닫지 않는다(연 횟수가 그대로)', flick.gap <= 300 && flick.opened === flick.before && flick.live.join() === c.id, JSON.stringify(flick))
      await evaluate(`window.scrollTo(0, 0)`)
      const back = await onlyLive(b)
      check('멈추면 옮겨 간다 — 마지막으로 든 표가 다시 들면 그 표(맨 위가 아니다)', back && (await streams()).opened === flick.opened + 1, JSON.stringify(await streams()))

      // ── ⑤ 커서가 너무 낡았다 — 지운 기록의 경계(보관 정리)가 화면의 커서를 넘었다 ──
      // 꺼진 표는 15초가 지나 화면에 다시 들면 저절로 다시 읽어 새로 선다(`inline-database.tsx` — 정상). 느린 판에서는 앞의 단계들이 그만큼 걸린다 —
      // 그것이 끝나 가만히 선 표를 표시하고 본다
      for (let i = 0; i < 10; i += 1) {
        await mark(a, '__liA')
        await sleep(1000)
        if (await sameTable(a, '__liA')) break
      }
      await api('PATCH', `/rows/${a.rows[0]}`, { cells: [titled(a, '낡은 커서 뒤의 가')] })
      await dbQuery(
        `INSERT INTO data_source_change_floor (data_source_id, purged_through) VALUES ($1, pg_current_xact_id())
           ON CONFLICT (data_source_id) DO UPDATE SET purged_through = EXCLUDED.purged_through`,
        [a.source],
      )
      const oldBase = await sync(a)
      const keptUntil = await sameTable(a, '__liA') // 떨어지면 — 이 앞에서 이미 새로 섰는가
      await clickSelector(CELL(a, a.rows[0], a.qty))
      const refilled = (await onlyLive(a)) && (await hasText(a, '낡은 커서 뒤의 가'))
      const oldNow = await sync(a)
      check('★ 커서가 너무 낡았으면 처음부터 다시 읽어 메운다(표는 새로 서지 않는다)', refilled && oldNow.full > oldBase.full && (await sameTable(a, '__liA')), JSON.stringify({ refilled, oldBase, oldNow, keptUntil, keptNow: await sameTable(a, '__liA') }))

      // ── ⑥ 떠나면 닫힌다(같은 문서 안의 이동) ──
      const leaving = await streams()
      await clickSelector('[data-testid="sidebar-home"]')
      await waitFor(`!document.querySelector('.blk-inline-db')`, 15000)
      const left = await waitFor(`Array.isArray(window.__liStreams) && window.__liStreams.length > 0 && window.__liStreams.every((s) => s.readyState === 2)`, 5000)
      // 닫힌 요청의 소식은 화면의 `close()` 보다 늦게 올 수 있다(아래 IB-2a 절과 같은 까닭) — 0 으로 줄기를 잠깐 기다린다
      const atOnce = e2e.cdp.openStreams()
      for (let i = 0; i < 40 && e2e.cdp.openStreams() !== 0; i += 1) await sleep(50)
      check('페이지를 떠나면 구독이 닫힌다', leaving.open.length === 1 && left && e2e.cdp.openStreams() === 0, JSON.stringify({ leaving, left, atOnce, cdp: e2e.cdp.openStreams() }))

      // ── ⑦ 같은 소스를 보는 표 둘(인라인 + 연결) ──
      const twin = await newPage('같은 소스')
      pages.push(twin)
      const d = await inlineDb(twin, '라', 2)
      const linkedRaw = (await api('POST', `/pages/${twin}/databases`, { linkedDataSourceId: d.source })).body.database
      const linked = { ...d, id: linkedRaw.id, view: linkedRaw.defaultViewId }
      await openPageEditor(twin)
      const bothUp = (await tableUp(d.id)) && (await tableUp(linked.id)) && (await onlyLive(d))
      await api('PATCH', `/rows/${d.rows[0]}`, { cells: [titled(d, '남이 고친 라')] })
      const both = (await hasText(d, '남이 고친 라')) && (await hasText(linked, '남이 고친 라'))
      const oneStream = await streams()
      await editCell(CELL(linked, d.rows[1], d.title))
      await typeText(' 여기서')
      await key('Enter')
      const across = await hasText(d, '라 2 여기서')
      check('★ 같은 소스를 보는 표 둘 — 구독은 하나인데 남의 변경도 · 이 탭에서 한쪽을 고친 것도 다른 쪽에 바로 선다',
        bothUp && both && oneStream.open.length === 1 && across && (await onlyLive(linked)), JSON.stringify({ bothUp, both, oneStream, across, streams: await streams(), d: await textOf(TABLE(d.id)), linked: await textOf(TABLE(linked.id)) }))

      // ── ⑧ 행 페이지 — 행의 속성이 이미 구독 하나를 연다 ──
      const inRow = await inlineDb(d.rows[0], '행 안의 표', 1)
      await openPageEditor(d.rows[0])
      const rowUp = await tableUp(inRow.id)
      const pair = await waitFor(`(() => { const s = ${STREAMS}; return s.live.join() === '${inRow.id}' && s.open.length === 2 })()`, 8000)
      const onRow = await streams()
      check('행 페이지의 본문에 표가 있으면 구독은 둘(행의 속성 · 본문의 표)', rowUp && pair && onRow.open.includes(d.source) && onRow.open.includes(inRow.source) && e2e.cdp.openStreams() === 2, JSON.stringify({ onRow, cdp: e2e.cdp.openStreams() }))

      // ── ⑨ 권한 회수 — 켜진 표에서 · 꺼져 있던 표를 켤 때 ──
      const mate = await joinAs(workspaceId, await createUser(`따라오는 동료 ${stamp}`), 'member')
      const shared = await newPage('거둘 본문')
      const secretRaw = (await api('POST', '/databases', { name: `거둘 원본 ${stamp}`, privateTop: true })).body.database
      pages.push(shared, secretRaw.id)
      const secret = { view: secretRaw.defaultViewId, title: (await api('GET', `/views/${secretRaw.defaultViewId}`)).body.view.columns.find((x) => x.type === 'title').propertyId }
      const secretRow = await addRow(secret, '거둘 행')
      const gone = { ...secret, id: (await api('POST', `/pages/${shared}/databases`, { linkedDataSourceId: secretRaw.dataSourceId })).body.database.id, source: secretRaw.dataSourceId }
      const stays = await inlineDb(shared, '남는 표', 2)
      const access = (block, action) => api('POST', `/pages/${block}/access`, { action, principal: { type: 'user', id: mate.userId }, ...(action === 'grant' ? { level: 'view' } : {}) })
      await access(shared, 'grant')
      await access(secretRaw.id, 'grant')
      try {
        await browseAs(mate.token)
        const asMate = async () => (await openPageEditor(shared).catch(() => false), (await tableUp(gone.id)) && (await tableUp(stays.id)))
        const dropped = () => waitFor(`!document.querySelector('${TABLE(gone.id)}') && !document.querySelector('.blk-editor').textContent.includes('거둘 행')`, 10000)
        const mateUp = (await asMate()) && (await onlyLive(gone))
        await access(secretRaw.id, 'revoke')
        const fell = await dropped()
        check('★ 켜진 표의 권한을 거두면 그 표가 안내로 바뀌고(행이 남지 않는다) 다음 표가 이어받는다', mateUp && fell && (await onlyLive(stays)), JSON.stringify({ mateUp, fell, streams: await streams(), box: await textOf(BOX(gone.id)) }))

        await access(secretRaw.id, 'grant')
        const again = await asMate()
        await clickSelector(CELL(stays, stays.rows[0], stays.title))
        const onStays = await onlyLive(stays)
        await access(secretRaw.id, 'revoke')
        await sleep(800)
        const keeps = await evaluate(`!!document.querySelector('${TABLE(gone.id)}')`)
        await clickSelector(CELL(gone, secretRow, gone.title))
        const refused = await dropped()
        check('★ 꺼져 있는 사이 권한을 잃은 표를 누르면 — 구독이 거절되고(404) 그 표가 안내로 바뀐다', again && onStays && keeps && refused && (await onlyLive(stays)), JSON.stringify({ again, onStays, keeps, refused, streams: await streams() }))
      } finally {
        await browseAs(session)
      }
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watch })
      for (const one of pages) await api('POST', `/pages/${one}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
