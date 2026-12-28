import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, databaseRef, evaluate, gap, key, move, openPageEditor, para, pausedCount, press, rect, release,
    releasePaused, releasePausedReversed, saveBody, sectionIf, sectionThrew, send, textOf, textRun, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('본문 안의 표 — 그룹 (IB-2b · F-04-14 · F-04-11)')) { try {
    // 정본 §3.5 [보강 IB-1] ⑲ ~ ㉓. 그룹이 걸린 표 · 목록이면 데이터베이스 화면의 덩이들이 본문 안에 그대로 선다 — 칸 · 새 행 · 덩이 사이의 끌기 ·
    // 접기. 구독은 여전히 하나이고, 꺼진 덩이는 델타 한 번으로 제자리에서 맞는다. 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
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
    const addView = async (db, name, extra = {}) => (await api('POST', `/databases/${db.id}/views`, { type: 'table', name, ...extra })).body.view.id
    const titled = (db, text) => ({ propertyId: db.title, value: { type: 'title', title: [textRun(text)] } })
    const staged = (db, option) => ({ propertyId: db.stage, value: { type: 'status', status: { id: db.opt[option] } } })
    /** 페이지 밑의 인라인 데이터베이스 — 제목 · 수량 · 상태. `rows` 는 [제목, 상태] 들이고 수량은 1, 2, 3 …. */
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
    const onServer = async (db, row) => ((await api('GET', `/views/${db.flat ?? db.view}/rows`)).body?.rows ?? []).find((r) => r.id === row || r.title === row) ?? null
    const stageOf = (db, row) => row?.properties?.[db.stage]?.status?.id ?? null
    const BOX = (id) => `[data-block-id="${id}"] .blk-database-preview`
    const GROUP = (db, option) => `${BOX(db.id)} [data-testid="db-group"][data-group-key="${db.opt[option]}"]`
    const ROW = (db, row) => `${BOX(db.id)} tbody tr[data-row-id="${row}"]`
    const CELL = (db, row, prop) => `${ROW(db, row)} td[data-property-id="${prop}"]`
    const TAB = (db, view) => `${BOX(db.id)} [data-testid="db-view-tab"][data-view-id="${view}"]`
    const INPUT = `.blk-inline-db [data-testid="db-cell-input"]`
    /** 그 자리의 모양 — 덩이마다 열쇠 · 개수 · 접힘 · 행(그룹이 없으면 `groups` 는 비고 `flat` 에 행). */
    const SHAPE = (db) => `(() => {
        const box = document.querySelector('${BOX(db.id)}')
        const rowsIn = (el) => [...el.querySelectorAll('tbody tr[data-row-id]')].map((r) => r.dataset.rowId)
        const groups = [...(box?.querySelectorAll('[data-testid="db-group"]') ?? [])]
        return {
          state: box?.dataset.state ?? null,
          current: box?.querySelector('[data-testid="db-view-tab"][aria-current]')?.dataset.viewId ?? null,
          busy: box?.querySelector('[data-testid="inline-db-view"]')?.getAttribute('aria-busy') ?? null,
          preview: !!box?.querySelector('.blk-database-table'),
          groups: groups.map((g) => ({ key: g.dataset.groupKey, count: g.querySelector('[data-testid="db-group-count"]')?.textContent ?? null, folded: g.hasAttribute('data-collapsed'), rows: rowsIn(g) })),
          flat: groups.length === 0 && box !== null ? rowsIn(box) : [],
          variant: [...new Set([...(box?.querySelectorAll('[data-testid="db-table"]') ?? [])].map((t) => t.dataset.variant))].join(),
        }
      })()`
    const shape = (db) => evaluate(SHAPE(db))
    const shapeIs = (db, test, ms = 10000) => waitFor(`(() => { const s = ${SHAPE(db)}; const g = Object.fromEntries(s.groups.map((x) => [x.key, x])); return ${test} })()`, ms)
    const at = (db, option) => `g['${db.opt[option]}']`
    const grouped = (db) => shapeIs(db, `s.state === 'ready' && s.groups.length > 0 && s.busy === null`, 20000)
    /** 실패를 읽기 쉽게 — 행 id 를 제목으로. */
    const told = async (db) => {
      const names = Object.fromEntries(Object.entries(db.rows).map(([text, id]) => [id, text]))
      const s = await shape(db)
      return JSON.stringify({ ...s, groups: s.groups.map((g) => ({ ...g, key: Object.keys(db.opt).find((k) => db.opt[k] === g.key) ?? g.key, rows: g.rows.map((id) => names[id] ?? id) })), flat: s.flat.map((id) => names[id] ?? id) })
    }
    const centered = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`)
    const editCell = async (sel) => {
      for (let i = 0; i < 5; i += 1) {
        await waitHydrated(sel)
        await clickSelector(sel)
        await key('Enter')
        if (await waitFor(`document.activeElement?.matches('${INPUT}') && document.activeElement.closest('td') === document.querySelector(${JSON.stringify(sel)})`, 1500)) return true
      }
      return false
    }
    // 계수기는 뷰마다 하나인데 화면의 값은 **적은 부품만** 새로 그린다 — 바빠서 미룬 덩이가 나중에 제 그룹을 다시 읽으면 안쪽 표만 오르고 바깥 상자는 다음
    // 신호까지 옛 값이다. 바깥만 보면 멈춘 줄 알고 기준을 잡았다가 깨울 때 그 하나가 얹힌다(전체 판 ca395ed) — 가장 앞선 것을 읽는다
    const sync = (db) => evaluate(`(() => { const box = document.querySelector('${BOX(db.id)} [data-testid="db-grouped"]'); if (!box) return null
        return [box, ...box.querySelectorAll('[data-sync-full]')].map((e) => ({ last: e.dataset.sync ?? null, delta: Number(e.dataset.syncDelta), full: Number(e.dataset.syncFull) }))
          .reduce((a, b) => (b.delta + b.full > a.delta + a.full ? b : a)) })()`)
    const blockIds = () => evaluate(`[...document.querySelectorAll('.blk-editor [data-block-id]')].map((e) => e.dataset.blockId).join()`)

    const { identifier: watch } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        window.__igStreams = []
        window.EventSource = class extends EventSource { constructor(url, init) { super(url, init); window.__igStreams.push(this) } }
        window.__igNow = 0
        const realNow = Date.now.bind(Date)
        Date.now = () => realNow() + window.__igNow
      ` })
    const STREAMS = `window.__igStreams.filter((s) => s.readyState !== 2 && /\\/data-sources\\/[^/]+\\/changes/.test(s.url)).map((s) => s.url.split('/data-sources/')[1].split('/')[0]).join()`
    const onlyStream = (db) => waitFor(`${STREAMS} === '${db.source}'`, 8000)
    /** 그룹 덩이의 코드를 이 문서가 받았나 — 그 부품에만 있는 글자를 받은 스크립트에서 찾는다. */
    const gotGroupCode = () => evaluate(`Promise.all(performance.getEntriesByType('resource').filter((r) => r.name.includes('/_next/static/') && r.name.includes('.js')).map((r) => fetch(r.name).then((x) => x.text(), () => ''))).then((all) => ({ scripts: all.length, group: all.some((text) => text.includes('db-group-count')) }))`)
    const pages = []
    try {
      // ── ① 평평한 표만 있는 본문 → 그룹 탭 ──
      const plain = await newPage('평평한 본문')
      pages.push(plain)
      const lone = await inlineDb(plain, '다', [['다 1', '진행 중'], ['다 2', '완료'], ['다 3', '완료']])
      const loneGrouped = await addView(lone, '상태별', { groupBy: { property_id: lone.stage, hide_empty: true } })
      await openPageEditor(plain)
      await shapeIs(lone, `s.state === 'ready' && s.flat.length === 3 && s.busy === null`, 20000)
      const before = await gotGroupCode()
      await clickSelector(TAB(lone, loneGrouped))
      const turned = await shapeIs(lone, `s.current === '${loneGrouped}' && s.busy === null && s.groups.map((x) => x.rows.length).join() === '1,2'`)
      const after = await gotGroupCode()
      check('★ 평평한 표만 있는 본문은 그룹의 코드를 받지 않는다 — 그룹이 걸린 탭을 고르면 그때 받고 덩이가 선다',
        before.scripts > 5 && !before.group && turned && after.group, JSON.stringify({ before, after, shape: await told(lone) }))

      // 답을 붙잡아 둔다 — 바꾸는 동안 앞의 것 · 늦은 답
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: `*/databases/${lone.id}/screen*`, requestStage: 'Request' }] })
      const held = async (n) => {
        for (let i = 0; i < 60 && pausedCount() < n; i += 1) await sleep(50)
        return pausedCount()
      }
      try {
        await clickSelector(TAB(lone, lone.view), { settle: false })
        const one = await held(1)
        const waiting = await shape(lone)
        await clickSelector(TAB(lone, loneGrouped), { settle: false })
        const two = await held(2)
        await releasePausedReversed()
        const latest = await shapeIs(lone, `s.current === '${loneGrouped}' && s.busy === null && s.groups.length === 2`)
        await sleep(1000)
        const settled = await shape(lone)
        check('★ 그룹 ↔ 평평한 뷰 — 바꾸는 동안 앞의 덩이가 바쁨으로 남고 · 늦게 온 앞의 답은 버린다',
          one === 1 && two === 2 && waiting.busy === 'true' && waiting.current === lone.view && waiting.groups.length === 2 && latest && settled.groups.length === 2 && settled.current === loneGrouped,
          JSON.stringify({ one, two, waiting, settled }))
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused().catch(() => undefined)
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      }
      // 없던 그룹 — 델타로는 덩이를 세울 수 없어 화면을 다시 읽는다(데이터베이스 화면은 서버 화면, 여기서는 이 묶음만)
      await onlyStream(lone)
      await evaluate(`(() => { window.__igDoc = 'same' })()`)
      await api('POST', `/views/${lone.view}/rows`, { cells: [titled(lone, '다 4'), staged(lone, '시작 전')] })
      const born = await shapeIs(lone, `s.groups.map((x) => x.key + x.count).join() === '${[`${lone.opt['시작 전']}1`, `${lone.opt['진행 중']}1`, `${lone.opt['완료']}2`].join()}' && s.groups[0].rows.length === 1 && s.busy === null`)
      check('★ 다른 요청이 없던 그룹에 행을 넣으면 그 덩이가 제자리에 생긴다', born && (await evaluate(`window.__igDoc`)) === 'same', await told(lone))
      await clickSelector(TAB(lone, lone.view))
      check('★ 평평한 뷰로 돌아가면 덩이가 없고 표 하나다', await shapeIs(lone, `s.current === '${lone.view}' && s.groups.length === 0 && s.flat.length === 4`), await told(lone))

      // ── ② 덩이가 선다 · 칸 · 새 행 ──
      const page = await newPage('묶인 본문')
      pages.push(page)
      const db = await inlineDb(page, '가', [['가 1', '진행 중'], ['가 2', '진행 중'], ...Array.from({ length: 12 }, (_, i) => [`끝 ${i + 1}`, '완료'])])
      const near = await inlineDb(page, '나', [['나 1', '진행 중'], ['나 2', '완료']])
      await api('PATCH', `/views/${db.view}`, { groupBy: { property_id: db.stage, hide_empty: true } })
      db.flat = await addView(db, '평평')
      const list = await addView(db, '목록', { type: 'list', groupBy: { property_id: db.stage, hide_empty: true } })
      const front = para('앞 글')
      await saveBody(page, { blocks: [front, ...gap(6, '위'), databaseRef(db), databaseRef(near), ...gap(25, '아래')] })
      await openPageEditor(page)
      await grouped(db)
      await shapeIs(near, `s.state === 'ready' && s.flat.length === 2`)
      const first = await shape(db)
      check('★ 본문 안의 표가 그룹마다 한 덩이로 선다 — 그룹의 차례 · 머리의 개수는 전부의 것 · 행은 그룹마다 처음 열 줄(미리보기가 아니다)',
        first.groups.map((g) => g.key).join() === [db.opt['진행 중'], db.opt['완료']].join() && first.groups.map((g) => g.count).join() === '2,12' && first.groups.map((g) => g.rows.length).join() === '2,10' && !first.preview && first.variant === 'table', await told(db))

      // 값(1) 뒤에 이어 친다
      const edited = await editCell(CELL(db, db.rows['가 1'], db.qty))
      await key('End')
      await typeText('41')
      await key('Enter')
      const saved = await until(() => onServer(db, db.rows['가 1']), (row) => row?.properties?.[db.qty]?.number === 141)
      check('★ 덩이 안의 칸을 고치면 서버에 남는다', edited && saved.ok, JSON.stringify({ edited, number: saved.value?.properties?.[db.qty] }))
      check('★ 덩이가 둘이어도 이 페이지의 변경 구독은 하나다 — 만진 표의 것', (await onlyStream(db)) && e2e.cdp.openStreams() === 1, JSON.stringify({ open: await evaluate(STREAMS), cdp: e2e.cdp.openStreams() }))

      await clickSelector(`${GROUP(db, '진행 중')} [data-testid="db-add-row"]`)
      const opened = await waitFor(`document.activeElement?.matches('${INPUT}') && !!document.activeElement.closest('${GROUP(db, '진행 중')}')`, 8000)
      await typeText('덩이에서 만든 행')
      await key('Enter')
      const made = await until(() => onServer(db, '덩이에서 만든 행'), (row) => row !== null && stageOf(db, row) !== null)
      db.rows['새 행'] = made.value?.id ?? ''
      check('★ 덩이의 "새로 만들기" — 제목이 그 덩이에서 열리고 그 그룹의 값이 채워진다', opened && stageOf(db, made.value) === db.opt['진행 중']
        && (await shapeIs(db, `${at(db, '진행 중')}.rows.length === 3 && ${at(db, '진행 중')}.count === '3'`)), JSON.stringify({ opened, stage: stageOf(db, made.value), shape: await told(db) }))

      // ── ③ 다른 요청이 고친 것 — 치던 칸은 그대로 ──
      await editCell(CELL(db, db.rows['가 1'], db.title))
      await key('End')
      await typeText(' 치던 글')
      await api('PATCH', `/rows/${db.rows['가 2']}`, { cells: [staged(db, '완료')] })
      const followed = await shapeIs(db, `${at(db, '완료')}.rows[0] === '${db.rows['가 2']}' && ${at(db, '진행 중')}.count === '2' && ${at(db, '완료')}.count === '13'`)
      const typing = await evaluate(`document.activeElement?.matches('${INPUT}') ? document.activeElement.value : null`)
      check('★ 다른 요청이 행의 그룹을 바꾸면 그 덩이에 바로 선다 — 머리의 개수도 · 치던 칸은 그대로 · 구독은 하나',
        followed && typing === '가 1 치던 글' && (await evaluate(STREAMS)) === db.source, JSON.stringify({ followed, typing, streams: await evaluate(STREAMS), shape: await told(db) }))
      await key('Enter')
      const kept = (await until(() => onServer(db, db.rows['가 1']), (row) => row?.title === '가 1 치던 글')).ok
      check('치던 칸이 저장되고 · 치느라 미룬 덩이가 그 뒤에 맞는다(옮겨 간 행이 앞 덩이에서 빠진다)',
        kept && (await shapeIs(db, `${at(db, '진행 중')}.rows.join() === '${[db.rows['가 1'], db.rows['새 행']].join()}'`)), JSON.stringify({ kept, shape: await told(db) }))

      // ── ④ 덩이 사이의 끌기 ──
      await key('Escape')
      const blocks = await blockIds()
      const GRIP = `${ROW(db, db.rows['가 1'])} [data-testid="db-row-grip"]`
      await centered(GROUP(db, '진행 중'))
      await waitHydrated(GRIP)
      await move(5, 5)
      const from = await rect(GRIP)
      const to = await rect(CELL(db, db.rows['끝 1'], db.title))
      const fx = from.x + from.w / 2
      const fy = from.y + from.h / 2
      await move(fx, fy)
      await press(fx, fy)
      for (let i = 1; i <= 12; i += 1) {
        await move(fx, fy + ((to.y + 3) - fy) * i / 12, true)
        await sleep(16)
      }
      const line = await waitFor(`!!document.querySelector('${GROUP(db, '완료')} [data-testid="db-row-drop-line"]')`, 3000)
      await release(fx, to.y + 3)
      const dropped = await shapeIs(db, `${at(db, '완료')}.rows.slice(0, 3).join() === '${[db.rows['가 2'], db.rows['가 1'], db.rows['끝 1']].join()}' && ${at(db, '진행 중')}.rows.join() === '${db.rows['새 행']}'`)
      const moved = await until(() => onServer(db, db.rows['가 1']), (row) => stageOf(db, row) === db.opt['완료'])
      check('★ 덩이 사이로 행을 끌면 그 그룹의 값이 되고 놓은 자리에 선다 — 본문의 블록은 그대로다(블록 끌기가 되지 않는다)',
        line && dropped && moved.ok && (await blockIds()) === blocks, JSON.stringify({ line, dropped, stage: stageOf(db, moved.value), blocks: (await blockIds()) === blocks, shape: await told(db) }))

      // ── ⑤ 꺼진 덩이 — 델타 한 번으로 제자리에서 ──
      await waitHydrated(`${GROUP(db, '완료')} [data-testid="db-load-more"]`)
      await clickSelector(`${GROUP(db, '완료')} [data-testid="db-load-more"]`)
      const more = await shapeIs(db, `${at(db, '완료')}.rows.length === 14`)
      await evaluate(`(() => { window.__igTable = document.querySelector('${GROUP(db, '완료')} [data-testid="db-table"]') })()`)
      await clickSelector(CELL(near, near.rows['나 1'], near.title))
      const off = await onlyStream(near)
      // 앞의 끌기가 부른 다시 읽기는 꺼진 뒤에도 늦게 끝날 수 있다(전체 판 936c4ab) — 계수기가 멈춘 뒤의 값을 기준으로 삼는다
      // 행은 멈춘 **다음에** 고친다 — 먼저 고치면 늦은 읽기가 그 값까지 가져가 깨울 때 맞출 것이 남지 않는다(전체 판 44b6857 — 답을 3초 늦추면 그대로 난다)
      // (한 번 멈춘 것으로는 모자랐다 — 전체 판 b5cef3b 에서 1.2초 뒤에 또 왔다. 세 번 잇달아 그대로일 때)
      let quiet = await sync(db)
      for (let i = 0, still = 0; i < 16 && still < 3; i += 1) {
        await sleep(1200)
        const now = await sync(db)
        still = now.delta === quiet.delta && now.full === quiet.full ? still + 1 : 0
        quiet = now
      }
      await api('PATCH', `/rows/${db.rows['끝 12']}`, { cells: [titled(db, '남이 고친 끝')] })
      await api('PATCH', `/rows/${db.rows['끝 11']}`, { cells: [staged(db, '진행 중')] })
      const early = await shape(db)
      await evaluate(`(() => { window.__igNow = 16000; document.dispatchEvent(new Event('visibilitychange')) })()`)
      const fresh = await shapeIs(db, `${at(db, '완료')}.rows.length === 13 && ${at(db, '완료')}.count === '13' && ${at(db, '진행 중')}.rows.includes('${db.rows['끝 11']}') && (document.querySelector('${CELL(db, db.rows['끝 12'], db.title)}')?.textContent ?? '').includes('남이 고친 끝')`)
      const woke = await sync(db)
      const stood = await evaluate(`window.__igTable !== null && window.__igTable === document.querySelector('${GROUP(db, '완료')} [data-testid="db-table"]')`)
      check('★ 꺼진 덩이는 다시 읽을 때 델타 한 번으로 맞는다 — 불러 둔 행이 줄지 않고 덩이도 새로 서지 않는다 · 구독은 옆 표의 것 하나',
        more && off && early.groups[1]?.rows.length === 14 && fresh && woke.delta === quiet.delta + 1 && woke.full === quiet.full && stood && (await evaluate(STREAMS)) === near.source,
        JSON.stringify({ more, off, early: early.groups.map((x) => x.rows.length), fresh, quiet, woke, stood, streams: await evaluate(STREAMS), shape: await told(db) }))

      // 꺼진 사이 남이 고쳤고, 구독이 붙기 전에 묶음을 다시 읽는다(잠금 단추) — 새 묶음의 커서가 덩이보다 앞서 나가도 그 변경을 잃지 않는다
      await api('PATCH', `/rows/${db.rows['끝 10']}`, { cells: [titled(db, '놓치면 안 되는 글')] })
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: `*/data-sources/${db.source}/changes?*`, requestStage: 'Request' }] })
      let reread = false
      let waited = 0
      try {
        await clickSelector(`${BOX(db.id)} [data-testid="inline-db-lock-toggle"]`, { settle: false })
        reread = await waitFor(`!!document.querySelector('${BOX(db.id)} [data-testid="inline-db-locked"]')`, 8000)
        waited = await held(1)
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused().catch(() => undefined)
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      }
      const late = await waitFor(`(document.querySelector('${CELL(db, db.rows['끝 10'], db.title)}')?.textContent ?? '').includes('놓치면 안 되는 글')`, 8000)
      check('★ 꺼진 사이의 변경은 구독이 붙기 전에 묶음을 다시 읽어도 잃지 않는다', reread && waited === 1 && late, JSON.stringify({ reread, waited, late, sync: await sync(db), cell: await textOf(CELL(db, db.rows['끝 10'], db.title)) }))
      await clickSelector(`${BOX(db.id)} [data-testid="inline-db-lock-toggle"]`)
      await waitFor(`!document.querySelector('${BOX(db.id)} [data-testid="inline-db-locked"]')`, 8000)

      // ── ⑥ 접기 · 키 ──
      await clickSelector(`${GROUP(db, '진행 중')} [data-testid="db-group-toggle"]`)
      const folded = await shapeIs(db, `${at(db, '진행 중')}.folded && !${at(db, '완료')}.folded`)
      await openPageEditor(page)
      await grouped(db)
      const stays = await shapeIs(db, `${at(db, '진행 중')}.folded && !${at(db, '완료')}.folded`)
      const hiddenBody = await evaluate(`document.querySelector('${GROUP(db, '진행 중')} [data-testid="db-group-body"]').getClientRects().length === 0`)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${db.view}` })
      const there = await waitFor(`document.querySelector('[data-testid="db-group"][data-group-key="${db.opt['진행 중']}"]')?.hasAttribute('data-collapsed') === true`, 15000)
      check('★ 접은 덩이는 새로고침 뒤에도 접혀 있다 — 이 기기의 기억은 데이터베이스 화면과 하나다', folded && stays && hiddenBody && there, JSON.stringify({ folded, stays, hiddenBody, there }))

      await openPageEditor(page)
      await grouped(db)
      /** 앞 글에서 화살표로 내려가 블록을 고르고 Enter. */
      const enterBlock = async () => {
        const above = await evaluate(`document.querySelector('[data-block-id="${db.id}"]').previousElementSibling.dataset.blockId`)
        for (let i = 0; i < 20; i += 1) {
          await clickSelector(`[data-block-id="${above}"] p`)
          await key('End')
          if (await waitFor(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${above}"]')?.contains(window.getSelection()?.anchorNode ?? null)`, 500)) break
        }
        for (let i = 0; i < 4 && !(await evaluate(`document.querySelector('[data-block-id="${db.id}"]')?.classList.contains('blk-selected') || !!document.querySelector('[data-block-id="${db.id}"] .ProseMirror-selectednode')`)); i += 1) {
          await key('ArrowDown')
          await sleep(80)
        }
        await key('Enter')
      }
      const active = () => evaluate(`({ testid: document.activeElement?.dataset?.testid ?? null, cell: document.activeElement?.dataset?.cell ?? null, group: document.activeElement?.closest('[data-testid="db-group"]')?.dataset.groupKey ?? null, tag: document.activeElement?.tagName ?? null })`)
      const leaves = async () => {
        for (let i = 0; i < 3 && !(await evaluate(`document.activeElement?.classList.contains('ProseMirror') === true`)); i += 1) {
          await key('Escape')
          await sleep(60)
        }
        return evaluate(`document.activeElement?.classList.contains('ProseMirror') && document.querySelector('[data-block-id="${db.id}"]')?.classList.contains('blk-selected')`)
      }
      await enterBlock()
      await waitFor(`document.activeElement?.dataset?.testid === 'db-group-toggle'`, 3000)
      const onToggle = await active()
      const left = await leaves()
      check('★ 블록을 고르고 Enter — 첫 덩이가 접혀 있으면 그 머리 단추 · Esc 로 나와 블록이 골라진다',
        onToggle.testid === 'db-group-toggle' && onToggle.group === db.opt['진행 중'] && left, JSON.stringify({ onToggle, left, now: await active() }))
      await clickSelector(`${GROUP(db, '진행 중')} [data-testid="db-group-toggle"]`)
      await shapeIs(db, `!${at(db, '진행 중')}.folded`)
      await enterBlock()
      await waitFor(`document.activeElement?.dataset?.cell === '0:0'`, 3000)
      const onCell = await active()
      const out = await leaves()
      check('★ 펼쳐져 있으면 첫 덩이의 첫 칸 · Esc 로 나온다', onCell.cell === '0:0' && onCell.group === db.opt['진행 중'] && out, JSON.stringify({ onCell, out, now: await active() }))

      // ── ⑦ 목록 모양 · 폭 390 ──
      await clickSelector(TAB(db, list))
      check('★ 목록에도 덩이가 선다', await shapeIs(db, `s.current === '${list}' && s.busy === null && s.variant === 'list' && s.groups.map((x) => x.count).join() === '2,13' && s.groups[0].rows.length === 2`), await told(db))
      await clickSelector(TAB(db, db.view))
      await shapeIs(db, `s.current === '${db.view}' && s.busy === null && s.variant === 'table'`)
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await openPageEditor(page)
        await grouped(db)
        await centered(GROUP(db, '완료'))
        const fit = await evaluate(`(() => {
            const doc = document.documentElement
            const editor = document.querySelector('.blk-editor')
            const box = document.querySelector('${BOX(db.id)}').getBoundingClientRect()
            const heads = [...document.querySelectorAll('${BOX(db.id)} [data-testid="db-group"] h3')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.height)] })
            const frames = [...document.querySelectorAll('${BOX(db.id)} [data-testid="db-group"]')].map((e) => Math.round(e.getBoundingClientRect().right))
            return { inner: innerWidth, doc: doc.scrollWidth - doc.clientWidth, editor: editor.scrollWidth - editor.clientWidth, box: [Math.round(box.left), Math.round(box.right)], heads, frames }
          })()`)
        check('★ 390px — 본문에 가로 넘침이 없고 덩이의 머리가 화면 안에 있다(넓은 표는 덩이 안에서 굴러간다)',
          fit.doc <= 0 && fit.editor <= 0 && fit.heads.length === 2 && fit.heads.every(([l, r]) => l >= 0 && r <= fit.inner) && fit.frames.every((r) => r <= fit.inner), JSON.stringify(fit))
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watch })
      for (const one of pages) await api('POST', `/pages/${one}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
