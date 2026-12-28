import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, clickUntil, createUser, databaseRef, evaluate, gap, has, joinAs, key, MOD, move,
    openPageEditor, para, press, rect, release, same, saveBody, sectionIf, sectionThrew, send, session, SHIFT, textOf, textRun, typeText,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('본문 안의 보드 · 갤러리 (IB-5a · F-04-03 · F-04-05)')) { try {
    // 정본 §3.5 [보강 IB-1] ㉞ ~ ㊳. 보드 · 갤러리 뷰도 미리보기가 아니라 데이터베이스 화면의 카드 그대로 본문 안에 선다 — 끌기 · 속성 고치기 · 새로 만들기 ·
    // 옆 창이 그 자리에서 되고, 구독은 여전히 하나이며 꺼진 보드는 제자리에서 맞는다. 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const ALT = 1
    const until = async (read, ok, ms = 8000) => {
      let value = null
      for (let t = 0; t < ms; t += 200) {
        value = await read()
        if (ok(value)) return { ok: true, value }
        await sleep(200)
      }
      return { ok: false, value }
    }
    const newPage = async (title) => (await api('POST', '/pages', { title: `${title} ${stamp}`, privateTop: true })).body.page.id
    const addView = async (db, name, extra = {}) => (await api('POST', `/databases/${db.id}/views`, { name, ...extra })).body.view.id
    const titled = (db, text) => ({ propertyId: db.title, value: { type: 'title', title: [textRun(text)] } })
    const staged = (db, option) => ({ propertyId: db.stage, value: { type: 'status', status: { id: db.opt[option] } } })
    /** 페이지 밑의 인라인 데이터베이스 — 제목 · 수량(1, 2, 3 …) · 상태. `rows` 는 [제목, 상태] 들. */
    const inlineDb = async (page, name, rows) => {
      const made = (await api('POST', `/pages/${page}/databases`, { name })).body.database
      const qty = (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
      const stage = (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '상태', type: 'status' })).body.property.id
      const props = (await api('GET', `/data-sources/${made.dataSourceId}/properties`)).body.schema.properties
      const opt = Object.fromEntries(props.find((p) => p.id === stage).options.map((o) => [o.name, o.id]))
      const db = { id: made.id, view: made.defaultViewId, source: made.dataSourceId, qty, stage, opt, title: props.find((p) => p.type === 'title').id, rows: {} }
      for (const [i, [text, option]] of rows.entries()) {
        const cells = [titled(db, text), { propertyId: qty, value: { type: 'number', number: i + 1 } }, staged(db, option)]
        db.rows[text] = (await api('POST', `/views/${db.view}/rows`, { cells })).body.row.id
      }
      return db
    }
    const onServer = async (db, row) => ((await api('GET', `/views/${db.view}/rows`)).body?.rows ?? []).find((r) => r.id === row || r.title === row) ?? null
    const stageOf = (db, row) => row?.properties?.[db.stage]?.status?.id ?? null
    const PEEK = '[data-testid="row-peek"]'
    const BOX = (db) => `[data-block-id="${db.id}"] .blk-database-preview`
    const IN = (db, testid, more = '') => `${BOX(db)} [data-testid="${testid}"]${more}`
    const TAB = (db, view) => IN(db, 'db-view-tab', `[data-view-id="${view}"]`)
    const COLUMN = (db, option) => IN(db, 'db-board-column', `[data-group-key="${db.opt[option]}"]`)
    const CARD = (db, row) => IN(db, 'db-board-card', `[data-row-id="${db.rows[row]}"]`)
    const TILE = (db, row) => IN(db, 'db-gallery-card', `[data-row-id="${db.rows[row]}"]`)
    /** 그 자리의 모양 — 열마다 개수 · 카드(가로줄이 있으면 `lanes` 에 칸마다) · 갤러리의 카드 · 덩이 · 표의 행. */
    const SHAPE = (db) => `(() => {
        const box = document.querySelector('${BOX(db)}')
        const all = (id, at = box) => [...(at?.querySelectorAll('[data-testid="' + id + '"]') ?? [])]
        const ids = (els) => els.map((e) => e.dataset.rowId)
        const columns = (at) => all('db-board-column', at).map((c) => ({ key: c.dataset.groupKey, count: all('db-board-count', c)[0]?.textContent ?? null, rows: ids(all('db-board-card', c)), more: all('db-board-load-more', c).length > 0 }))
        const lanes = all('db-lane')
        return {
          state: box?.dataset.state ?? null,
          current: box?.querySelector('[data-testid="db-view-tab"][aria-current]')?.dataset.viewId ?? null,
          busy: all('inline-db-view')[0]?.getAttribute('aria-busy') ?? null,
          preview: !!box?.querySelector('.blk-inline-db-preview, .blk-database-table'),
          columns: lanes.length === 0 ? columns(box) : [],
          lanes: lanes.map((l) => ({ key: l.dataset.laneKey, folded: l.hasAttribute('data-collapsed'), columns: columns(l) })),
          tiles: ids(all('db-gallery-card')),
          groups: all('db-group').map((g) => ({ key: g.dataset.groupKey, tiles: ids(all('db-gallery-card', g)) })),
          flat: [...(box?.querySelectorAll('tbody tr[data-row-id]') ?? [])].map((r) => r.dataset.rowId),
        }
      })()`
    const shape = (db) => evaluate(SHAPE(db))
    /** `c` 는 열쇠로 찾는 보드의 열. */
    const shapeIs = (db, test, ms = 10000) => waitFor(`(() => { const s = ${SHAPE(db)}; const c = Object.fromEntries(s.columns.map((x) => [x.key, x])); return ${test} })()`, ms)
    const at = (db, option) => `c['${db.opt[option]}']`
    /** 읽어 온 모양에서 그 열. */
    const columnOf = (db, seen, option) => seen.columns.find((c) => c.key === db.opt[option])
    const boardUp = (db, view) => shapeIs(db, `s.state === 'ready' && s.current === '${view}' && s.busy === null && s.columns.length > 0`, 20000)
    const galleryUp = (db, view) => shapeIs(db, `s.state === 'ready' && s.current === '${view}' && s.busy === null && s.tiles.length > 0`, 20000)
    /** 실패를 읽기 쉽게 — 행 · 그룹의 id 를 이름으로. */
    const told = async (db) => {
      const names = Object.fromEntries([...Object.entries(db.rows), ...Object.entries(db.opt)].map(([text, id]) => [id, text]))
      return JSON.stringify(await shape(db), (_, value) => (typeof value === 'string' ? (names[value] ?? value) : value))
    }
    const centered = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center', inline: 'nearest' })`)
    const sync = (db) => evaluate(`(() => { const e = document.querySelector('${IN(db, 'db-board')}'); return e ? { delta: Number(e.dataset.syncDelta), full: Number(e.dataset.syncFull) } : null })()`)
    /** 앞의 일이 부른 다시 읽기는 늦게 끝날 수 있다 — 계수기가 멈춘 뒤의 값을 기준으로 삼는다. */
    const quietSync = async (db) => {
      let quiet = await sync(db)
      for (let i = 0; i < 12; i += 1) {
        await sleep(1200)
        const now = await sync(db)
        if (same(now, quiet)) break
        quiet = now
      }
      return quiet
    }
    const blockIds = () => evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id]')].map((e) => e.dataset.blockId).join()`)
    const chosen = (db) => evaluate(`document.querySelector('[data-block-id="${db.id}"]')?.classList.contains('blk-selected') === true`)
    /** 포커스 — 부품의 testid 와 그 카드의 행. */
    const active = () => evaluate(`({ testid: document.activeElement?.dataset?.testid ?? (document.activeElement?.classList.contains('ProseMirror') ? 'editor' : document.activeElement?.tagName ?? null), row: document.activeElement?.closest('[data-row-id]')?.dataset.rowId ?? null })`)
    /** (sx, sy) 를 눌러 (tx, ty) 까지 — 놓기 전에 `before` 를 본다(그것이 놓을 자리 `drop` 을 줄 수 있다). */
    const dragFrom = async (sx, sy, tx, ty, before = async () => null) => {
      await move(sx, sy)
      await press(sx, sy)
      for (let i = 1; i <= 12; i += 1) {
        await move(sx + ((tx - sx) * i) / 12, sy + ((ty - sy) * i) / 12, true)
        await sleep(16)
      }
      const seen = await before()
      const end = seen?.drop ?? { x: tx, y: ty }
      await release(end.x, end.y)
      return seen
    }
    const { identifier: watch } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        window.__icStreams = []
        window.EventSource = class extends EventSource { constructor(url, init) { super(url, init); window.__icStreams.push(this) } }
        window.__icNow = 0
        performance.setResourceTimingBufferSize(5000)
        const realNow = Date.now.bind(Date)
        Date.now = () => realNow() + window.__icNow
      ` })
    const STREAMS = `window.__icStreams.filter((s) => s.readyState !== 2 && /\\/data-sources\\/[^/]+\\/changes/.test(s.url)).map((s) => s.url.split('/data-sources/')[1].split('/')[0]).join()`
    const onlyStream = (db) => waitFor(`${STREAMS} === '${db.source}'`, 8000)
    /** 16초가 지난 뒤 탭이 다시 보인 것처럼 — 꺼진 자리가 저절로 다시 읽는다. */
    const wakeUp = () => evaluate(`(() => { window.__icNow += 16000; document.dispatchEvent(new Event('visibilitychange')) })()`)
    /** 그 부품의 코드를 이 문서가 받았나 — 그 부품에만 있는 글자를 받은 스크립트에서 찾는다. */
    const gotCode = () => evaluate(`Promise.all(performance.getEntriesByType('resource').filter((r) => r.name.includes('/_next/static/') && r.name.includes('.js')).map((r) => fetch(r.name).then((x) => x.text(), () => ''))).then((all) => ({ scripts: all.length, board: all.some((text) => text.includes('db-board-load-more')), gallery: all.some((text) => text.includes('db-gallery-drop-mark')) }))`)
    const pages = []
    try {
      // ── ① 표 ↔ 보드 ↔ 갤러리 — 코드는 처음 볼 때 ──
      const plain = await newPage('표만 있는 본문')
      pages.push(plain)
      const lone = await inlineDb(plain, '다', [['다 1', '진행 중'], ['다 2', '완료'], ['다 3', '완료']])
      const loneBoard = await addView(lone, '보드', { type: 'board', groupBy: { property_id: lone.stage } })
      const loneGallery = await addView(lone, '갤러리', { type: 'gallery' })
      await openPageEditor(plain)
      await shapeIs(lone, `s.state === 'ready' && s.flat.length === 3 && s.busy === null`, 20000)
      const codeTable = await gotCode()
      await clickSelector(TAB(lone, loneBoard))
      const toBoard = (await boardUp(lone, loneBoard)) && (await shapeIs(lone, `${at(lone, '완료')}.rows.length === 2 && s.flat.length === 0 && !s.preview`))
      const codeBoard = await gotCode()
      await clickSelector(TAB(lone, loneGallery))
      const toGallery = (await galleryUp(lone, loneGallery)) && (await shapeIs(lone, `s.tiles.length === 3 && s.columns.length === 0 && !s.preview`))
      const codeGallery = await gotCode()
      await clickSelector(TAB(lone, lone.view))
      const toTable = await shapeIs(lone, `s.current === '${lone.view}' && s.flat.length === 3 && s.tiles.length === 0 && s.busy === null`)
      check('★ 탭으로 표 ↔ 보드 ↔ 갤러리 — 카드가 그 자리에 선다(미리보기가 아니다) · 표만 있는 본문은 보드 · 갤러리의 코드를 받지 않고 고르면 그 종류의 것만 받는다',
        toBoard && toGallery && toTable && codeTable.scripts > 5 && !codeTable.board && !codeTable.gallery && codeBoard.board && !codeBoard.gallery && codeGallery.gallery, JSON.stringify({ toBoard, toGallery, toTable, codeTable, codeBoard, codeGallery }))

      // 그룹 속성이 지워진 보드 — 안내와 그룹을 다시 고르는 길
      await api('DELETE', `/data-sources/${lone.source}/properties/${lone.stage}`)
      await openPageEditor(plain)
      await shapeIs(lone, `s.state === 'ready' && s.flat.length === 3 && s.busy === null`, 20000)
      await clickSelector(TAB(lone, loneBoard))
      const needs = await waitFor(`!!document.querySelector('${IN(lone, 'db-board-needs-group')} [data-testid="db-group-hidden-open"]')`, 8000)
      await clickSelector(`${IN(lone, 'db-board-needs-group')} [data-testid="db-group-hidden-open"]`)
      check('그룹 속성이 지워진 보드 — 화면과 같은 안내가 서고 그 단추가 도구줄의 그룹 패널을 연다', needs && (await waitFor(`!!document.querySelector('${IN(lone, 'db-group-panel')}')`, 8000)), await textOf(IN(lone, 'db-board-needs-group')))

      // ── ② 보드가 선다 ──
      const page = await newPage('보드 본문')
      pages.push(page)
      const db = await inlineDb(page, '가', [['가 1', '진행 중'], ['가 2', '진행 중'], ...Array.from({ length: 12 }, (_, i) => [`끝 ${i + 1}`, '완료'])])
      const near = await inlineDb(page, '나', [['나 1', '진행 중'], ['나 2', '완료']])
      const board = await addView(db, '보드', { type: 'board', groupBy: { property_id: db.stage } })
      const level = (await api('POST', `/data-sources/${db.source}/properties`, { name: '우선순위', type: 'select' })).body.property.id
      const high = (await api('POST', `/data-sources/${db.source}/properties/${level}/options`, { name: '높음' })).body.option.id
      const lanes = await addView(db, '가로줄', { type: 'board', groupBy: { property_id: db.stage, hide_empty: true } })
      await api('PATCH', `/views/${lanes}`, { subGroupBy: { property_id: level } })
      const gallery = await addView(db, '갤러리', { type: 'gallery' })
      await api('PATCH', `/views/${gallery}`, { gallery: { cover: 'page_cover' } })
      const byStage = await addView(db, '상태별 갤러리', { type: 'gallery', groupBy: { property_id: db.stage, hide_empty: true } })
      await api('PATCH', `/rows/${db.rows['가 1']}`, { cells: [{ propertyId: level, value: { type: 'select', select: { id: high } } }] })
      await api('PATCH', `/pages/${db.rows['가 2']}`, { cover: { type: 'gallery', gallery: 'gradient_6' } })
      // 옆의 것은 처음부터 보드다(첫 뷰가 보드) · 보드를 첫 탭으로
      await api('PATCH', `/views/${near.view}`, { type: 'board', groupBy: { property_id: near.stage } })
      const front = para('앞 글')
      await saveBody(page, { blocks: [front, ...gap(4, '위'), databaseRef(db), para('사이 글'), databaseRef(near), ...gap(25, '아래')] })
      await openPageEditor(page)
      await shapeIs(db, `s.state === 'ready' && s.flat.length === 10 && s.busy === null`, 20000)
      await clickSelector(TAB(db, board))
      await boardUp(db, board)
      await boardUp(near, near.view)
      const first = await shape(db)
      check('★ 본문 안에 데이터베이스 화면의 보드가 선다 — 열은 그룹의 차례 · 머리의 개수는 전부의 것 · 카드는 열마다 처음 열 장',
        first.columns.map((c) => c.key).join() === ['', ...['시작 전', '진행 중', '완료'].map((name) => db.opt[name])].join() && first.columns.map((c) => `${c.rows.length}/${c.count}/${c.more}`).join() === '0/0/false,0/0/false,2/2/false,10/12/true' && !first.preview, await told(db))

      // ── ③ 카드를 다른 열로 끈다 — 오른쪽 끝에서는 보드가 굴러간다(AS-1) · 블록은 그대로 ──
      const blocks = await blockIds()
      await centered(CARD(db, '가 1'))
      await waitHydrated(CARD(db, '가 1'))
      await evaluate(`(() => { window.__icDrag = 0; document.addEventListener('dragstart', () => { window.__icDrag += 1 }, true); document.querySelector('${IN(db, 'db-board')}').scrollLeft = 0 })()`)
      await sleep(200)
      const held = await rect(CARD(db, '가 1'))
      const frame = await rect(IN(db, 'db-board'))
      const before = await evaluate(`({ y: Math.round(scrollY), x: Math.round(scrollX) })`)
      const dragged = await dragFrom(held.x + held.w / 2, held.y + held.h / 2, frame.x + frame.w - 6, held.y + held.h / 2, async () => {
        const rolled = await waitFor(`document.querySelector('${IN(db, 'db-board')}').scrollLeft >= document.querySelector('${IN(db, 'db-board')}').scrollWidth - document.querySelector('${IN(db, 'db-board')}').clientWidth - 2`, 6000)
        const to = await rect(CARD(db, '끝 1'))
        const drop = { x: to.x + to.w / 2, y: to.y + 4 }
        await move(drop.x, drop.y, true)
        const line = await waitFor(`!!document.querySelector('${COLUMN(db, '완료')} [data-testid="db-board-drop"]')`, 3000)
        return { rolled, line, drop }
      })
      const moved = await shapeIs(db, `${at(db, '완료')}.rows[0] === '${db.rows['가 1']}' && ${at(db, '완료')}.count === '13' && ${at(db, '진행 중')}.rows.join() === '${db.rows['가 2']}'`)
      const stored = await until(() => onServer(db, db.rows['가 1']), (row) => stageOf(db, row) === db.opt['완료'])
      const after = await evaluate(`({ y: Math.round(scrollY), x: Math.round(scrollX) })`)
      check('★ 카드를 다른 열로 끌면 값이 바뀌고 놓은 자리에 선다 — 오른쪽 끝에 대면 보드만 굴러간다(본문은 그 자리) · 블록은 끌리지도 골라지지도 않는다',
        dragged.rolled && dragged.line && moved && stored.ok && same(before, after) && (await blockIds()) === blocks && !(await chosen(db)) && (await evaluate('window.__icDrag')) === 0,
        JSON.stringify({ dragged, moved, stored: stored.ok, before, after, native: await evaluate('window.__icDrag'), shape: await told(db) }))

      // ── ④ 카드에서 속성을 고친다 ──
      const PENCIL = `${CARD(db, '가 1')} [data-testid="db-card-edit"]`
      const POP = '[data-testid="db-card-edit-popover"]'
      await waitHydrated(PENCIL)
      await clickUntil(PENCIL, `!!document.querySelector('${POP}')`)
      const cell = `${POP} td[data-property-id="${db.qty}"]`
      await clickUntil(cell, `document.querySelector('${cell}')?.contains(document.activeElement) === true`)
      await key('Enter')
      await waitFor(`!!document.querySelector('${cell} input')`, 3000)
      await evaluate(`document.querySelector('${cell} input')?.select()`)
      await typeText('77')
      await key('Enter')
      const badge = await waitFor(`(document.querySelector('${CARD(db, '가 1')}')?.textContent ?? '').includes('77')`, 8000)
      const edited = await until(() => onServer(db, db.rows['가 1']), (row) => row?.properties?.[db.qty]?.number === 77)
      // 팝오버는 칸을 저장하고 한 틱 뒤에 닫힌다 — 누를 때마다 닫히기를 기다린다(세 번을 15ms 안에 누르면 아직 서 있다)
      for (let i = 0; i < 3 && (await has(POP)); i += 1) {
        await key('Escape')
        await waitFor(`!document.querySelector('${POP}')`, 1000)
      }
      check('★ 카드의 연필로 속성을 고치면 카드와 서버가 바뀐다 — 그동안의 Esc 는 팝오버의 것이다(블록을 고르지 않는다)', badge && edited.ok && !(await has(POP)) && !(await chosen(db)), JSON.stringify({ badge, edited: edited.value?.properties?.[db.qty], chosen: await chosen(db) }))

      // ── ⑤ 열의 "새로 만들기" ──
      await clickSelector(`${COLUMN(db, '시작 전')} [data-testid="db-board-add"]`)
      const naming = await waitFor(`document.activeElement?.dataset?.testid === 'db-board-title-input' && !!document.activeElement.closest('${COLUMN(db, '시작 전')}')`, 8000)
      await typeText('보드에서 만든 행')
      await key('Enter')
      const made = await until(() => onServer(db, '보드에서 만든 행'), (row) => row !== null)
      db.rows['새 행'] = made.value?.id ?? ''
      const onCard = await active()
      await key('Escape')
      await waitFor(`document.activeElement?.classList.contains('ProseMirror')`, 3000)
      check('★ 열의 "새로 만들기" — 그 열의 값이 채워진 카드가 서고 제목을 바로 받는다 · Enter 뒤 포커스는 그 카드에 남아 Esc 로 나오면 블록이 골라진다',
        naming && stageOf(db, made.value) === db.opt['시작 전'] && onCard.testid === 'db-board-card' && onCard.row === db.rows['새 행'] && (await chosen(db)), JSON.stringify({ naming, stage: stageOf(db, made.value), onCard, now: await active(), shape: await told(db) }))

      // "더 보기"가 남은 열 — 새 카드의 자리는 서버에서는 아직 읽지 않은 범위다. 맞추기(델타)가 지나가도 화면에 남는다
      await quietSync(db)
      const passed = await sync(db)
      await clickSelector(`${COLUMN(db, '완료')} [data-testid="db-board-add"]`)
      await waitFor(`document.activeElement?.dataset?.testid === 'db-board-title-input' && !!document.activeElement.closest('${COLUMN(db, '완료')}')`, 8000)
      await typeText('끝에 만든 행')
      await key('Enter')
      const atEnd = await until(() => onServer(db, '끝에 만든 행'), (row) => row !== null)
      db.rows['끝 행'] = atEnd.value?.id ?? ''
      const merged = await until(() => sync(db), (now) => now.delta > passed.delta, 8000)
      await quietSync(db)
      const remains = await shape(db)
      const onEnd = await active()
      check('★ "더 보기"가 남은 열에서 만든 카드 — 서버의 자리가 아직 읽지 않은 범위여도 이름을 지은 뒤 사라지지 않는다 · 포커스도 그 카드에',
        merged.ok && same(merged.value.full, passed.full) && columnOf(db, remains, '완료').more && columnOf(db, remains, '완료').rows.at(-1) === db.rows['끝 행'] && onEnd.row === db.rows['끝 행'], JSON.stringify({ passed, merged: merged.value, onEnd, shape: await told(db) }))
      await api('POST', `/pages/${db.rows['끝 행']}/trash`, {})
      await shapeIs(db, `!${at(db, '완료')}.rows.includes('${db.rows['끝 행']}')`)

      // ── ⑥ 다른 요청이 고치면 따라온다 · 구독은 하나 ──
      await clickSelector(`${CARD(db, '새 행')}`)
      const mine = await onlyStream(db)
      await api('PATCH', `/rows/${db.rows['가 2']}`, { cells: [staged(db, '시작 전'), titled(db, '남이 옮긴 카드')] })
      const followed = await shapeIs(db, `${at(db, '시작 전')}.rows.includes('${db.rows['가 2']}') && ${at(db, '진행 중')}.count === '0'`)
      check('★ 다른 요청이 카드를 다른 열로 옮기면 바로 따라온다 — 보드가 둘이어도 이 페이지의 변경 구독은 만진 것의 하나다',
        mine && followed && (await textOf(CARD(db, '가 2'))).includes('남이 옮긴 카드') && (await evaluate(STREAMS)) === db.source && e2e.cdp.openStreams() === 1, JSON.stringify({ mine, followed, streams: await evaluate(STREAMS), cdp: e2e.cdp.openStreams(), shape: await told(db) }))

      // ── ⑦ 꺼진 보드 ──
      await clickSelector(`${COLUMN(db, '완료')} [data-testid="db-board-load-more"]`)
      const more = await shapeIs(db, `${at(db, '완료')}.rows.length === 13`)
      await clickSelector(CARD(near, '나 1'))
      const off = await onlyStream(near)
      const quiet = await quietSync(db)
      await evaluate(`(() => { window.__icBoard = document.querySelector('${IN(db, 'db-board')}'); window.__icNear = document.querySelector('${IN(near, 'db-board')}') })()`)
      await api('PATCH', `/rows/${db.rows['끝 12']}`, { cells: [titled(db, '꺼진 사이 고친 끝')] })
      await api('PATCH', `/rows/${db.rows['끝 11']}`, { cells: [staged(db, '진행 중')] })
      await sleep(800)
      const early = await shape(db)
      await wakeUp()
      const fresh = await shapeIs(db, `${at(db, '완료')}.rows.length === 12 && ${at(db, '완료')}.count === '12' && ${at(db, '진행 중')}.rows.join() === '${db.rows['끝 11']}'`)
      const woke = await until(() => sync(db), (now) => now.delta === quiet.delta + 1, 3000)
      const stood = await evaluate(`window.__icBoard === document.querySelector('${IN(db, 'db-board')}')`)
      check('★ 꺼진 보드는 다시 읽을 때 제자리에서 맞는다 — "더 보기"로 불러 둔 카드가 줄지 않고(델타 한 번) 보드도 새로 서지 않는다 · 구독은 옆의 것 하나',
        more && off && columnOf(db, early, '완료').rows.length === 13 && fresh && (await textOf(CARD(db, '끝 12'))).includes('꺼진 사이 고친 끝') && woke.ok && woke.value.full === quiet.full && stood && (await evaluate(STREAMS)) === near.source,
        JSON.stringify({ more, off, fresh, quiet, woke: woke.value, stood, streams: await evaluate(STREAMS), shape: await told(db) }))

      await api('PATCH', `/rows/${db.rows['끝 11']}`, { cells: [staged(db, '완료')] })
      await sleep(800)
      const stale = columnOf(db, await shape(db), '진행 중').rows.length === 1
      await clickSelector(CARD(db, '끝 1'))
      const filled = await shapeIs(db, `${at(db, '진행 중')}.count === '0' && ${at(db, '완료')}.rows.includes('${db.rows['끝 11']}')`)
      check('★ 꺼진 보드를 누르면 켜지고 꺼져 있던 사이의 변경이 메워진다', stale && (await onlyStream(db)) && filled, JSON.stringify({ stale, filled, streams: await evaluate(STREAMS), shape: await told(db) }))

      // 더 불러 둔 것이 없는 꺼진 보드 — 새 카드와 새 커서를 함께 받아들인다(새로 서지 않는다). 그 뒤 켜도 잃지 않는다
      // (화면에 든 것만 다시 읽는다 — 켜진 보드의 끝과 옆 보드가 함께 보이는 자리에서)
      await centered(BOX(near))
      await quietSync(near)
      await api('PATCH', `/rows/${near.rows['나 1']}`, { cells: [staged(near, '완료')] })
      await sleep(800)
      const nearStale = columnOf(near, await shape(near), '진행 중').rows.length === 1 && (await evaluate(STREAMS)) === db.source
      await wakeUp()
      const nearFresh = await shapeIs(near, `${at(near, '완료')}.rows.length === 2 && ${at(near, '진행 중')}.count === '0'`)
      const nearStood = await evaluate(`window.__icNear === document.querySelector('${IN(near, 'db-board')}')`)
      await api('PATCH', `/rows/${near.rows['나 2']}`, { cells: [titled(near, '둘째로 고친 것')] })
      await sleep(800)
      const lateBefore = { sync: await sync(near), streams: await evaluate(STREAMS) }
      const lateHit = await evaluate(`(() => { const r = document.querySelector('${CARD(near, '나 1')}').getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return [Math.round(r.x), Math.round(r.y), e?.tagName, e?.closest('[data-row-id]')?.dataset.rowId ?? null] })()`)
      await clickSelector(CARD(near, '나 1'))
      const nearLate = await waitFor(`(document.querySelector('${CARD(near, '나 2')}')?.textContent ?? '').includes('둘째로 고친 것')`, 8000)
      check('★ 저절로 다시 읽은 꺼진 보드 — 새 카드를 제자리에 받아들이고 · 그 뒤의 변경도 켜면 메워진다(커서가 카드보다 앞서지 않는다)', nearStale && nearFresh && nearStood && nearLate, JSON.stringify({ nearStale, nearFresh, nearStood, nearLate, lateBefore, lateHit, source: near.source, lateAfter: { sync: await sync(near), streams: await evaluate(STREAMS), card: await textOf(CARD(near, '나 2')), asked: await evaluate(`performance.getEntriesByType('resource').filter((r) => /changes|delta/.test(r.name)).slice(-8).map((r) => Math.round(r.startTime) + ' ' + r.name.replace(/.*data-sources/, '').slice(0, 120))`), now: await evaluate('Math.round(performance.now())') }, shape: await told(near) }))

      // ── ⑧ 옆 창 ── 본문의 보드에서 카드를 연다 · 이전 · 다음은 보이는 차례(열마다 위에서 아래로)
      const OPEN = (row) => `${CARD(db, row)} [data-testid="db-row-open"]`
      const peekUp = (row) => waitFor(`!!document.querySelector('${PEEK} [data-frame-page="${db.rows[row]}"]') && document.querySelector('${PEEK} .blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      const steps = () => evaluate(`['peek-prev', 'peek-next'].map((id) => { const e = document.querySelector('${PEEK} [data-testid="' + id + '"]'); return e?.getAttribute('href') ? new URL(e.href).searchParams.get('peek') : null })`)
      await centered(CARD(db, '가 1'))
      await waitHydrated(OPEN('가 1'))
      const drawn = (await shape(db)).columns.flatMap((c) => c.rows)
      const beside = (row) => [drawn[drawn.indexOf(db.rows[row]) - 1] ?? null, drawn[drawn.indexOf(db.rows[row]) + 1] ?? null]
      await evaluate(`document.querySelector('${OPEN('가 1')}').click()`)
      const opened = await peekUp('가 1')
      const url = await evaluate('location.pathname + location.search')
      const sides = await steps()
      check('★ 카드의 "열기" 는 본문 위의 옆 창이다 — 이전 · 다음은 보드가 보여 주는 차례(앞 열의 마지막 카드 → 이 카드 → 아래 카드)',
        opened && url === `/w/${workspaceId}/${page}?peek=${db.rows['가 1']}` && same(sides, beside('가 1')) && sides[0] !== null && sides[1] !== null, JSON.stringify({ opened, url, sides, beside: beside('가 1'), shape: await told(db) }))
      await evaluate(`document.querySelector('${PEEK} [data-testid="peek-next"]').click()`)
      await waitFor(`!!document.querySelector('${PEEK} [data-frame-page="${sides[1]}"]')`, 15000)
      await evaluate(`document.querySelector('${PEEK} [data-testid="peek-close"]').click()`)
      const closedOn = await until(active, (now) => now.testid === 'db-row-open' && now.row === sides[1], 5000)
      check('★ 다음으로 옮겨 갔다 닫으면 포커스는 보던 카드의 "열기" 로 — 그 단추가 보인다', closedOn.ok && (await evaluate(`getComputedStyle(document.activeElement).opacity`)) === '1' && (await shapeIs(db, `s.current === '${board}'`)), JSON.stringify(closedOn.value))

      // ── ⑨ 하위 그룹이 있는 보드 ──
      await clickSelector(TAB(db, lanes))
      const laneUp = await shapeIs(db, `s.current === '${lanes}' && s.busy === null && s.lanes.map((x) => x.key).join() === ',${high}' && s.lanes[0].columns.some((x) => x.rows.length === 10 && x.more) && s.lanes[1].columns.some((x) => x.rows.join() === '${db.rows['가 1']}')`)
      const LANE = IN(db, 'db-lane', `[data-lane-key="${high}"]`)
      await centered(LANE)
      await clickSelector(`${LANE} [data-testid="db-board-column"][data-group-key="${db.opt['완료']}"] [data-testid="db-board-add"]`)
      await waitFor(`document.activeElement?.dataset?.testid === 'db-board-title-input'`, 8000)
      await typeText('칸에서 만든 행')
      await key('Enter')
      const inCell = await until(() => onServer(db, '칸에서 만든 행'), (row) => row !== null)
      check('★ 하위 그룹이 있는 보드 — 가로줄마다 보드가 서고, 칸의 "새로 만들기" 는 두 값을 함께 채운다',
        laneUp && stageOf(db, inCell.value) === db.opt['완료'] && inCell.value?.properties?.[level]?.select?.id === high, JSON.stringify({ laneUp, cell: inCell.value?.properties, shape: await told(db) }))
      // "더 보기" 로 읽은 카드는 다른 가로줄을 접어도 남는다(다시 그릴 때 첫 묶음으로 줄지 않는다). 가로줄은 신호마다 묶음을 다시 읽어 첫 묶음으로
      // 맞추므로(정본 X-5 ㉓) 방금 만든 카드의 신호가 다 지나간 뒤에 본다
      const reads = () => evaluate(`performance.getEntriesByType('resource').filter((r) => r.name.includes('/screen?')).length`)
      for (let i = 0, seen = await reads(); i < 10; i += 1) {
        await sleep(1500)
        const now = await reads()
        if (now === seen) break
        seen = now
      }
      const FIRST_LANE = IN(db, 'db-lane', '[data-lane-key=""]')
      await clickSelector(`${FIRST_LANE} [data-testid="db-board-load-more"]`)
      const grown = await shapeIs(db, `s.lanes[0].columns.some((x) => x.rows.length > 10)`)
      await clickSelector(`${LANE} [data-testid="db-lane-toggle"]`)
      const foldedLane = await shapeIs(db, `s.lanes[1].folded && s.lanes[0].columns.some((x) => x.rows.length > 10)`, 5000)
      check('★ 가로줄을 접어도 옆 가로줄의 "더 보기" 로 읽은 카드는 남는다', grown && foldedLane, await told(db))

      // ── ⑩ 키 — 블록에서 Enter · Esc ──
      /** 앞 글에서 화살표로 내려가 블록을 고르고 Enter. */
      const enterBlock = async () => {
        const above = await evaluate(`document.querySelector('[data-block-id="${db.id}"]').previousElementSibling.dataset.blockId`)
        for (let i = 0; i < 20; i += 1) {
          await clickSelector(`[data-block-id="${above}"] p`)
          await key('End')
          if (await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${above}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 500)) break
        }
        // (화살표로 고른 블록은 편집기의 노드 선택이고, Esc 로 나와 고른 블록은 블록 선택이다)
        for (let i = 0; i < 4 && !(await evaluate(`!!document.querySelector('[data-block-id="${db.id}"] .ProseMirror-selectednode, [data-block-id="${db.id}"].blk-selected')`)); i += 1) {
          await key('ArrowDown')
          await sleep(80)
        }
        await key('Enter')
      }
      const entersOn = async (testid) => {
        await enterBlock()
        const ok = await waitFor(`document.activeElement?.dataset?.testid === '${testid}'`, 3000)
        const seen = await active()
        await key('Escape')
        return { ok: ok && (await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${db.id}"]')?.classList.contains('blk-selected')`, 3000)), seen }
      }
      await clickSelector(`${FIRST_LANE} [data-testid="db-lane-toggle"]`)
      await shapeIs(db, `s.lanes[0].folded`, 5000)
      const toToggle = await entersOn('db-lane-toggle')
      for (const lane of [FIRST_LANE, LANE]) await clickSelector(`${lane} [data-testid="db-lane-toggle"]`)
      await clickSelector(TAB(db, board))
      await boardUp(db, board)
      const toCard = await entersOn('db-board-card')
      const firstCard = (await shape(db)).columns.flatMap((c) => c.rows)[0]
      await clickSelector(TAB(db, gallery))
      await galleryUp(db, gallery)
      const toTile = await entersOn('db-gallery-open')
      check('★ 블록을 고르고 Enter — 보드는 첫 카드 · 첫 가로줄이 접혀 있으면 그 단추 · 갤러리는 첫 카드의 제목 · Esc 로 나와 블록이 골라진다',
        toToggle.ok && toCard.ok && toCard.seen.row === firstCard && toTile.ok && toTile.seen.row === (await shape(db)).tiles[0], JSON.stringify({ toToggle, toCard, toTile }))

      // ── ⑪ 갤러리 ──
      const tiles = await shape(db)
      const cover = await evaluate(`(() => { const e = document.querySelector('${TILE(db, '가 2')} [data-testid="db-gallery-cover"]'); return { gradient: e?.style.background.includes('linear-gradient') ?? false, rows: new Set([...document.querySelectorAll('${IN(db, 'db-gallery-card')}')].map((c) => Math.round(c.getBoundingClientRect().top))).size } })()`)
      check('★ 갤러리 — 처음 열한 장(새로 만들기 칸까지 열둘이라 세 칸 격자의 넉 줄이 꽉 찬다) · 카드의 표지 그림이 화면과 같은 길로 선다', tiles.tiles.length === 11 && cover.gradient && cover.rows === 4, JSON.stringify({ count: tiles.tiles.length, cover, shape: await told(db) }))
      // 앞의 Esc 로 골라 둔 블록을 푼다 — 끌기가 블록을 고르는지 보려고
      await clickUntil(`[data-block-id="${front.id}"] p`, `!document.querySelector('[data-block-id="${db.id}"]').classList.contains('blk-selected')`)
      await centered(TILE(db, '가 1'))
      const grip = `${TILE(db, '가 1')} [data-testid="db-gallery-grip"]`
      await waitHydrated(grip)
      const gripAt = await rect(grip)
      const target = await rect(TILE(db, '끝 1'))
      const marked = await dragFrom(gripAt.x + gripAt.w / 2, gripAt.y + gripAt.h / 2, target.x + target.w - 12, target.y + target.h / 2, () => waitFor(`!!document.querySelector('${IN(db, 'db-gallery-drop-mark')}')`, 3000))
      const reordered = await shapeIs(db, `s.tiles.indexOf('${db.rows['가 1']}') === s.tiles.indexOf('${db.rows['끝 1']}') + 1`)
      check('★ 갤러리의 카드를 끌어 차례를 바꾼다 — 블록은 그대로다', marked && reordered && (await blockIds()) === blocks && !(await chosen(db)), JSON.stringify({ marked, reordered, shape: await told(db) }))
      await clickSelector(`${TILE(db, '가 1')} [data-testid="db-gallery-open"]`)
      const tileOpened = await peekUp('가 1')
      const tileSteps = await steps()
      const order = (await shape(db)).tiles
      const spot = order.indexOf(db.rows['가 1'])
      await evaluate(`document.querySelector('${PEEK} [data-testid="peek-close"]').click()`)
      const tileFocus = await until(active, (now) => now.testid === 'db-gallery-open' && now.row === db.rows['가 1'], 5000)
      check('★ 갤러리 카드의 제목도 옆 창을 연다 — 이전 · 다음은 카드의 차례 · 닫으면 그 카드로', tileOpened && same(tileSteps, [order[spot - 1] ?? null, order[spot + 1] ?? null]) && tileFocus.ok, JSON.stringify({ tileOpened, tileSteps, focus: tileFocus.value }))
      await clickSelector(IN(db, 'db-gallery-add'))
      const tileNaming = await waitFor(`document.activeElement?.dataset?.testid === 'db-gallery-title-input'`, 8000)
      await typeText('갤러리에서 만든 행')
      await key('Enter')
      const tileMade = await until(() => onServer(db, '갤러리에서 만든 행'), (row) => row !== null)
      db.rows['갤러리 행'] = tileMade.value?.id ?? ''
      const onTile = await until(active, (now) => now.testid === 'db-gallery-open' && now.row === db.rows['갤러리 행'], 3000)
      check('갤러리의 "새로 만들기" — 제목을 바로 받고 Enter 뒤 포커스는 그 카드의 제목에 남는다', tileNaming && tileMade.ok && onTile.ok, JSON.stringify({ tileNaming, made: tileMade.ok, onTile: onTile.value }))
      await clickSelector(TAB(db, byStage))
      const inGroups = await shapeIs(db, `s.current === '${byStage}' && s.busy === null && s.groups.length >= 2 && s.groups.find((g) => g.key === '${db.opt['시작 전']}')?.tiles.includes('${db.rows['새 행']}') && s.groups.find((g) => g.key === '${db.opt['완료']}')?.tiles.length === 10`)
      check('★ 그룹이 걸린 갤러리 — 그룹마다 한 덩이의 카드 격자(덩이마다 처음 열 장)', inGroups, await told(db))

      // ── ⑫ 도구줄 — 데이터베이스 화면과 같은 단추 · 카드 설정이 그 자리에서 ──
      const BUTTONS = (root) => `[...document.querySelectorAll('${root} button[data-testid^="db-"][data-testid$="-button"]')].map((e) => e.dataset.testid + ':' + e.textContent).join()`
      const openTools = (target) => clickUntil(IN(target, 'inline-db-tools'), `!!document.querySelector('${IN(target, 'db-toolbar')}')`)
      await clickSelector(TAB(db, board))
      await boardUp(db, board)
      await openTools(db)
      const boardTools = await evaluate(BUTTONS(IN(db, 'db-toolbar')))
      await clickUntil(IN(db, 'db-gallery-layout-button'), `!!document.querySelector('${IN(db, 'db-gallery-size-select')}')`)
      await evaluate(`(() => { const s = document.querySelector('${IN(db, 'db-gallery-size-select')}'); s.value = 'small'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      const small = await waitFor(`document.querySelector('${IN(db, 'db-board-column')}')?.dataset.cardSize === 'small' && !!document.querySelector('${IN(db, 'db-gallery-size-select')}')`, 8000)
      await key('Escape')
      await clickSelector(TAB(db, gallery))
      await galleryUp(db, gallery)
      await openTools(db)
      const galleryTools = await evaluate(BUTTONS(IN(db, 'db-toolbar')))
      check('★ 도구줄의 카드 크기를 바꾸면 보드가 그 자리에서 바뀌고 패널은 남는다', small, JSON.stringify({ size: await evaluate(`document.querySelector('${IN(db, 'db-board-column')}')?.dataset.cardSize ?? null`) }))

      // ── ⑬ 제안 모드 · 볼 수만 있는 사람 ──
      await clickSelector(TAB(db, board))
      await boardUp(db, board)
      const doors = () => evaluate(`Object.fromEntries(['db-board-add', 'db-board-hide', 'db-card-edit', 'db-gallery-add', 'db-gallery-grip'].map((id) => [id, document.querySelectorAll('.blk-editor [data-testid="' + id + '"]').length]))`)
      const openDoors = await doors()
      for (let i = 0; i < 4 && !(await has('[data-testid="suggestion-mode-pill"]')); i += 1) {
        await key('s', MOD | SHIFT | ALT)
        await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 2000)
      }
      await waitFor(`!!document.querySelector('${IN(db, 'inline-db-suggesting')}')`, 3000)
      const suggestDoors = await doors()
      const stays = columnOf(db, await shape(db), '완료').rows.length > 0
      await clickSelector('[data-testid="suggestion-mode-pill"] button[aria-label="제안 모드 끄기"]')
      const mate = await joinAs(workspaceId, await createUser(`본문 보드 동료 ${stamp}`), 'member')
      await api('POST', `/pages/${page}/access`, { action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' })
      const shut = { 'db-board-add': 0, 'db-board-hide': 0, 'db-card-edit': 0, 'db-gallery-add': 0, 'db-gallery-grip': 0 }
      try {
        await browseAs(mate.token)
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
        await waitFor(`!!document.querySelector('${BOX(db)}')`, 15000)
        await shapeIs(db, `s.state === 'ready' && s.flat.length === 10`, 20000)
        await clickSelector(TAB(db, board))
        await boardUp(db, board)
        const mateDoors = await doors()
        await centered(CARD(db, '끝 1'))
        const fixed = await rect(CARD(db, '끝 1'))
        const tried = await dragFrom(fixed.x + fixed.w / 2, fixed.y + fixed.h / 2, fixed.x + fixed.w / 2, fixed.y + fixed.h * 2.5, () => has('[data-dragging]'))
        const mateBoard = await shape(db)
        await clickSelector(TAB(db, gallery))
        const mateGallery = (await galleryUp(db, gallery)) && same(await doors(), shut)
        check('★ 제안 모드 · 볼 수만 있는 사람 — 카드는 보이고 만들기 · 숨기기 · 연필 · 손잡이가 없다 · 끌리지 않는다',
          openDoors['db-board-add'] > 0 && openDoors['db-card-edit'] > 0 && same(suggestDoors, shut) && stays && same(mateDoors, shut) && columnOf(db, mateBoard, '완료').rows.length === 10 && tried === false && mateGallery, JSON.stringify({ openDoors, suggestDoors, stays, mateDoors, tried, mateGallery }))
      } finally {
        await browseAs(session)
      }

      // ── ⑭ 폭 390 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await openPageEditor(page)
        await shapeIs(db, `s.state === 'ready' && s.flat.length === 10`, 20000)
        const fits = {}
        for (const [name, view, up, frameOf] of [['board', board, boardUp, 'db-board'], ['gallery', gallery, galleryUp, 'db-gallery-card']]) {
          await centered(TAB(db, view))
          await clickSelector(TAB(db, view))
          await up(db, view)
          fits[name] = await evaluate(`(() => {
              const doc = document.documentElement
              const editor = document.querySelector('.blk-editor')
              const e = document.querySelector('${IN(db, frameOf)}')
              const r = e.getBoundingClientRect()
              return { doc: doc.scrollWidth - doc.clientWidth, editor: editor.scrollWidth - editor.clientWidth, inside: r.left >= 0 && r.right <= innerWidth, rolls: e.scrollWidth > e.clientWidth + 20 }
            })()`)
        }
        check('★ 390px — 본문에 가로 넘침이 없다 · 보드는 자기 틀 안에서 굴러가고 갤러리의 카드는 화면 안에 선다',
          Object.values(fits).every((f) => f.doc <= 0 && f.editor <= 0 && f.inside) && fits.board.rolls && !fits.gallery.rolls, JSON.stringify(fits))
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }

      // 데이터베이스 화면의 같은 뷰와 견준다 — 카드의 꼴 · 도구줄의 단추(마지막에 — 이 절의 나머지는 본문에 있다)
      /**
       * 카드(보드면 열의 머리도) 안의 모든 것의 꼴 — 편집기의 목록 · 링크 · 글 규칙이 새면 다르다. 갤러리의 폭은 격자가 정하니 재지 않는다.
       * `overflow-wrap` 은 뺀다 — 편집기의 것(`break-word`)을 물려받아 띄어쓰기 없는 긴 글이 카드 안에서 꺾인다(넘치는 것보다 낫다).
       */
      const STYLES = (name) => `(() => {
          const card = document.querySelector('${name === 'board' ? '[data-testid="db-board-card"]' : '[data-testid="db-gallery-card"]'}[data-row-id="${db.rows['끝 1']}"]')
          if (!card) return null
          const head = [...document.querySelectorAll('[data-testid="db-board-column"][data-group-key="${db.opt['완료']}"] > :first-child')]
          const props = ['display', 'position', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'color', 'textDecorationLine', 'whiteSpace', 'wordBreak', 'userSelect','listStyleType', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginBottom', 'borderTopWidth', 'backgroundColor', 'cursor']
          return [card.parentElement, ...[card, ...head].flatMap((e) => [e, ...e.querySelectorAll('*')])].map((e) => {
            const style = getComputedStyle(e)
            const size = ${name === 'board'} && e !== card.parentElement ? [Math.round(e.getBoundingClientRect().width), Math.round(e.getBoundingClientRect().height)] : []
            return [e.tagName, e.dataset?.testid ?? '', ...props.map((p) => style[p]), ...size].join('|')
          })
        })()`
      const inBody = {}
      const inScreen = {}
      const screenTools = {}
      const CARD_OF = { board: 'db-board-card', gallery: 'db-gallery-card' }
      await openPageEditor(page)
      for (const [name, view, up] of [['board', board, boardUp], ['gallery', gallery, galleryUp]]) {
        await waitHydrated(TAB(db, view), 20000)
        await clickSelector(TAB(db, view))
        await up(db, view)
        await waitFor(`!!document.querySelector('[data-testid="${CARD_OF[name]}"][data-row-id="${db.rows['끝 1']}"]')`, 10000)
        await move(3, 3)
        inBody[name] = await evaluate(STYLES(name))
      }
      for (const [name, view] of [['board', board], ['gallery', gallery]]) {
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
        await waitFor(`!!document.querySelector('[data-testid="${CARD_OF[name]}"]') && !!document.querySelector('[data-testid="db-toolbar"]')`, 15000)
        await waitHydrated(`[data-testid="${CARD_OF[name]}"]`)
        screenTools[name] = await evaluate(BUTTONS('[data-testid="db-toolbar"]'))
        inScreen[name] = await evaluate(STYLES(name))
      }
      const leaks = Object.keys(inBody).flatMap((name) => (inBody[name] ?? []).flatMap((line, i) => (line === inScreen[name]?.[i] ? [] : [`${name} ${line} ≠ ${inScreen[name]?.[i]}`])))
      check('★ 카드의 꼴이 데이터베이스 화면과 같다 — 편집기의 글 · 목록 · 링크 규칙이 카드로 새지 않는다',
        inBody.board?.length > 8 && inBody.gallery?.length > 8 && same(inBody.board.length, inScreen.board?.length) && same(inBody.gallery.length, inScreen.gallery?.length) && leaks.length === 0, JSON.stringify({ sizes: [inBody.board?.length, inScreen.board?.length, inBody.gallery?.length, inScreen.gallery?.length], leaks: leaks.slice(0, 12) }))
      check('★ 본문의 보드 · 갤러리의 도구줄은 데이터베이스 화면의 것과 같은 단추다(그룹 · 카드까지)',
        boardTools.includes('db-group-button') && boardTools.includes('db-gallery-layout-button') && boardTools === screenTools.board && galleryTools === screenTools.gallery, JSON.stringify({ boardTools, galleryTools, screenTools }))
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watch })
      for (const one of pages) await api('POST', `/pages/${one}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
