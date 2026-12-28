import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, clickUntil, createUser, databaseRef, evaluate, fulfillPaused, gap, joinAs, key, MOD,
    openPageEditor, para, pausedCount, releasePaused, releasePausedReversed, saveBody, sectionIf, sectionThrew, send, session, SHIFT,
    textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('본문 안의 표 — 도구줄 (IB-3 · F-04-09 · F-04-10 · F-04-27)')) { try {
    // 정본 §3.5 [보강 IB-1] ㉔ ~ ㉚. 탭 줄 끝의 "도구" 가 데이터베이스 화면의 도구줄을 편다 — 필터 · 정렬 · 속성 · 그룹 · 검색이 그 자리에서 되고,
    // 저장해 표가 새로 서도 패널과 검색 칸은 남는다. 검색어는 그 자리의 상태다(주소 그대로). 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다.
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
    const addView = async (db, name, extra = {}) => (await api('POST', `/databases/${db.id}/views`, { type: 'table', name, ...extra })).body.view.id
    const staged = (db, option) => ({ propertyId: db.stage, value: { type: 'status', status: { id: db.opt[option] } } })
    /** 페이지 밑의 인라인 데이터베이스 — 제목 · 수량(1, 2, 3 …) · 상태(앞의 셋은 진행 중, 나머지는 완료). */
    const inlineDb = async (page, name, titles) => {
      const made = (await api('POST', `/pages/${page}/databases`, { name })).body.database
      const qty = (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
      const stage = (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '상태', type: 'status' })).body.property.id
      const props = (await api('GET', `/data-sources/${made.dataSourceId}/properties`)).body.schema.properties
      const opt = Object.fromEntries(props.find((p) => p.id === stage).options.map((o) => [o.name, o.id]))
      const db = { id: made.id, view: made.defaultViewId, source: made.dataSourceId, qty, stage, opt, title: props.find((p) => p.type === 'title').id, rows: {} }
      for (const [i, text] of titles.entries()) {
        const cells = [{ propertyId: db.title, value: { type: 'title', title: [textRun(text)] } }, { propertyId: qty, value: { type: 'number', number: i + 1 } }, staged(db, i < 3 ? '진행 중' : '완료')]
        db.rows[text] = (await api('POST', `/views/${db.view}/rows`, { cells })).body.row.id
      }
      return db
    }
    const over = (db, value) => ({ op: 'and', children: [{ property_id: db.qty, operator: 'greater_than', value }] })
    const BOX = (id) => `[data-block-id="${id}"] .blk-database-preview`
    /** 그 표의 자리 안에서 testid 로. */
    const IN = (db, testid, more = '') => `${BOX(db.id)} [data-testid="${testid}"]${more}`
    const TAB = (db, view) => IN(db, 'db-view-tab', `[data-view-id="${view}"]`)
    const CELL = (db, row, prop) => `${BOX(db.id)} tbody tr[data-row-id="${db.rows[row]}"] td[data-property-id="${prop}"]`
    const idsOf = (db, ...names) => names.map((name) => db.rows[name]).join()
    /** 그 자리의 모양 — 행 · 열 · 덩이 · 도구줄(펴짐 · 열린 패널 · 칩 · 검색 칸). */
    const SHAPE = (db) => `(() => {
        const box = document.querySelector('${BOX(db.id)}')
        const all = (id) => [...(box?.querySelectorAll('[data-testid="' + id + '"]') ?? [])]
        const button = all('inline-db-tools')[0]
        return {
          state: box?.dataset.state ?? null,
          current: box?.querySelector('[data-testid="db-view-tab"][aria-current]')?.dataset.viewId ?? null,
          busy: all('inline-db-view')[0]?.getAttribute('aria-busy') ?? null,
          rows: [...(box?.querySelectorAll('tbody tr[data-row-id]') ?? [])].map((r) => r.dataset.rowId),
          heads: [...new Set([...(box?.querySelectorAll('th[data-property-id]') ?? [])].map((h) => h.dataset.propertyId))],
          groups: all('db-group').map((g) => g.dataset.groupKey),
          open: button?.getAttribute('aria-expanded') ?? null,
          label: button?.textContent ?? null,
          bar: all('db-toolbar').length === 1,
          panel: ['filter', 'sort', 'properties', 'group', 'open-mode'].filter((name) => all('db-' + name + '-panel').length > 0).join(),
          chips: all('db-filter-chip').map((e) => e.textContent),
          sorts: all('db-sort-chip').map((e) => e.textContent),
          search: all('db-search-input')[0]?.value ?? null,
          none: all('db-search-empty').length > 0,
        }
      })()`
    const shape = (db) => evaluate(SHAPE(db))
    const shapeIs = (db, test, ms = 10000) => waitFor(`(() => { const s = ${SHAPE(db)}; return ${test} })()`, ms)
    /** 실패를 읽기 쉽게 — 행 · 열의 id 를 이름으로. */
    const told = async (db) => {
      const names = Object.fromEntries([...Object.entries(db.rows), ...Object.entries(db.opt), ['제목', db.title], ['수량', db.qty], ['상태', db.stage]].map(([text, id]) => [id, text]))
      const s = await shape(db)
      return JSON.stringify({ ...s, rows: s.rows.map((id) => names[id] ?? id), heads: s.heads.map((id) => names[id] ?? id), groups: s.groups.map((id) => names[id] ?? id) })
    }
    const centered = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`)
    const setSelect = (selector, value) => evaluate(`(() => {
        const s = document.querySelector(${JSON.stringify(selector)})
        if (!s) return false
        s.value = ${JSON.stringify(value)}
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return s.value === ${JSON.stringify(value)}
      })()`)
    const active = () => evaluate(`document.activeElement?.dataset?.testid ?? (document.activeElement?.classList.contains('ProseMirror') ? 'editor' : document.activeElement?.dataset?.cell ?? document.activeElement?.tagName ?? null)`)
    const chosen = (db) => evaluate(`document.querySelector('[data-block-id="${db.id}"]')?.classList.contains('blk-selected') === true`)
    const openTools = async (db) => (await shape(db)).bar || clickUntil(IN(db, 'inline-db-tools'), `!!document.querySelector('${IN(db, 'db-toolbar')}')`)
    const openSearch = async (db) => {
      if ((await shape(db)).search === null) await clickUntil(IN(db, 'db-search-button'), `!!document.querySelector('${IN(db, 'db-search-input')}')`)
      return waitFor(`document.activeElement === document.querySelector('${IN(db, 'db-search-input')}')`, 3000)
    }
    const retype = async (db, text) => {
      await evaluate(`(() => { const i = document.querySelector('${IN(db, 'db-search-input')}'); i.focus(); i.select() })()`)
      await typeText(text)
    }
    /** 도구줄의 코드를 이 문서가 받았나(그 부품에만 있는 글자를 받은 스크립트에서 찾는다) · 연산자 목록을 몇 번 청했나. */
    const got = () => evaluate(`Promise.all(performance.getEntriesByType('resource').filter((r) => r.name.includes('/_next/static/') && r.name.includes('.js')).map((r) => fetch(r.name).then((x) => x.text(), () => ''))).then((all) => ({ scripts: all.length, toolbar: all.some((text) => text.includes('db-properties-button')), asked: performance.getEntriesByType('resource').filter((r) => r.name.includes('/filter-operators')).length }))`)
    const held = async (n) => {
      for (let i = 0; i < 60 && pausedCount() < n; i += 1) await sleep(50)
      return pausedCount()
    }
    const serverRows = async (view) => ((await api('GET', `/views/${view}/rows`)).body?.rows ?? []).map((r) => r.id)
    const pages = []
    try {
      const page = await newPage('도구 본문')
      pages.push(page)
      const db = await inlineDb(page, '가', [...Array.from({ length: 12 }, (_, i) => `사과 ${i + 1}`), '배 1', '배 2'])
      const near = await inlineDb(page, '나', ['나 1', '나 2'])
      const second = await addView(db, '둘째')
      const narrowed = await addView(db, '거른 뷰')
      await api('PATCH', `/views/${narrowed}`, { filter: over(db, 9) })
      const byStage = await addView(db, '상태별', { groupBy: { property_id: db.stage, hide_empty: true } })
      await saveBody(page, { blocks: [para('앞 글'), ...gap(5, '위'), databaseRef(db), para('사이 글'), databaseRef(near), ...gap(25, '아래')] })
      await openPageEditor(page)
      await shapeIs(db, `s.state === 'ready' && s.rows.length === 10 && s.busy === null`, 20000)
      await shapeIs(near, `s.state === 'ready' && s.rows.length === 2`, 20000)

      // ── ① 접힌 채 — 단추만 · 코드는 처음 펼 때 ──
      const folded = await shape(db)
      const before = await got()
      await openTools(db)
      const unfolded = await shape(db)
      await clickSelector(IN(db, 'inline-db-tools'))
      const again = await shapeIs(db, `s.open === 'false' && !s.bar`, 3000)
      await openTools(near)
      await openTools(db)
      const after = await got()
      check('★ 걸린 조건이 없으면 "도구" 단추뿐이고 도구줄의 코드를 받지 않는다 — 펴면 그때 받고 · 다시 펴거나 옆 표를 펴도 연산자 목록은 한 번이다',
        folded.open === 'false' && !folded.bar && before.scripts > 5 && !before.toolbar && before.asked === 0 && unfolded.open === 'true' && unfolded.bar && again && after.toolbar && after.asked === 1, JSON.stringify({ folded, before, unfolded, again, after }))
      await clickSelector(IN(near, 'inline-db-tools'))

      // ── ② 필터 · 정렬 · 속성 · 그룹 — 저장해 표가 새로 서도 패널은 남는다 ──
      await evaluate(`(() => { window.__tbHref = location.href })()`)
      const PANEL = (name) => IN(db, `db-${name}-panel`)
      const keepPanel = (name) => evaluate(`(() => { window.__tbPanel = document.querySelector('${PANEL(name)}'); window.__tbTable = document.querySelector('${IN(db, 'db-table')}') })()`)
      const samePanel = (name) => evaluate(`window.__tbPanel !== null && window.__tbPanel === document.querySelector('${PANEL(name)}')`)
      await clickUntil(IN(db, 'db-filter-button'), `!!document.querySelector('${IN(db, 'db-filter-add')}')`)
      await clickSelector(IN(db, 'db-filter-add'))
      await waitFor(`!!document.querySelector('${IN(db, 'db-filter-rule')}')`, 3000)
      await setSelect(`${IN(db, 'db-filter-rule')} select[aria-label="필터 속성"]`, db.qty)
      await waitFor(`!!document.querySelector('${IN(db, 'db-filter-rule')} select[aria-label="필터 조건"] option[value="greater_than"]')`, 3000)
      await setSelect(`${IN(db, 'db-filter-rule')} select[aria-label="필터 조건"]`, 'greater_than')
      await clickSelector(IN(db, 'db-filter-value'))
      await keepPanel('filter')
      await typeText('9')
      await key('Enter')
      const filtered = await shapeIs(db, `s.rows.join() === '${idsOf(db, '사과 10', '사과 11', '사과 12', '배 1', '배 2')}' && s.chips.join() === '수량 · 초과 · 9'`)
      const renewed = await evaluate(`window.__tbTable !== document.querySelector('${IN(db, 'db-table')}')`)
      const kept = { same: await samePanel('filter'), focus: await active(), value: await evaluate(`document.querySelector('${IN(db, 'db-filter-value')}')?.value`) }
      check('★ 필터를 저장하면 본문의 행이 그 자리에서 줄고 · 표는 새로 서지만 패널은 열린 채 초안과 포커스를 지킨다 · 서버의 뷰에 걸린다 · 페이지의 주소는 그대로',
        filtered && renewed && kept.same && kept.focus === 'db-filter-value' && kept.value === '9' && (await serverRows(db.view)).length === 5 && (await evaluate(`location.href === window.__tbHref`)), JSON.stringify({ filtered, renewed, kept, shape: await told(db) }))
      await key('Escape')
      const escaped = { closed: await shapeIs(db, `s.panel === '' && s.bar`, 3000), focus: await evaluate(`new Promise((r) => requestAnimationFrame(() => r(document.activeElement?.dataset?.testid ?? null)))`), chosen: await chosen(db) }
      check('★ 패널의 Esc 는 패널만 닫는다 — 포커스는 연 단추로 · 도구줄은 남고 블록 고르기로 나가지 않는다', escaped.closed && escaped.focus === 'db-filter-button' && !escaped.chosen, JSON.stringify(escaped))

      await clickSelector(IN(db, 'db-sort-button'))
      await waitFor(`!!document.querySelector('${IN(db, 'db-sort-add')}')`, 3000)
      await keepPanel('sort')
      await clickSelector(IN(db, 'db-sort-add'))
      await waitFor(`!!document.querySelector('${IN(db, 'db-sort-rule')}')`, 3000)
      await setSelect(`${IN(db, 'db-sort-rule')} select[aria-label="정렬 속성"]`, db.qty)
      await setSelect(`${IN(db, 'db-sort-rule')} select[aria-label="정렬 방향"]`, 'desc')
      const sorted = await shapeIs(db, `s.rows.join() === '${idsOf(db, '배 2', '배 1', '사과 12', '사과 11', '사과 10')}' && s.sorts.length === 1`)
      check('★ 정렬을 걸면 그 자리에서 차례가 바뀌고 패널은 남는다', sorted && (await samePanel('sort')), await told(db))

      await clickSelector(IN(db, 'db-properties-button'))
      const TOGGLE = IN(db, 'db-property-toggle', `[data-property-id="${db.stage}"]`)
      await waitFor(`!!document.querySelector('${TOGGLE}')`, 3000)
      await keepPanel('properties')
      await clickSelector(TOGGLE)
      const hidden = await shapeIs(db, `s.heads.length === 2 && !s.heads.includes('${db.stage}')`)
      const stayed = await samePanel('properties')
      await clickSelector(TOGGLE)
      check('★ 속성을 숨기면 그 열이 빠지고 다시 켜면 돌아온다 — 패널은 남는다', hidden && stayed && (await shapeIs(db, `s.heads.includes('${db.stage}')`)) && (await samePanel('properties')), JSON.stringify({ hidden, stayed, shape: await told(db) }))

      await clickSelector(IN(db, 'db-group-button'))
      await waitFor(`!!document.querySelector('${IN(db, 'db-group-property')}')`, 3000)
      await keepPanel('group')
      await setSelect(IN(db, 'db-group-property'), db.stage)
      const grouped = await shapeIs(db, `s.groups.length > 0 && s.groups.includes('${db.opt['완료']}') && s.rows.length === 5 && s.busy === null`)
      const groupStayed = await samePanel('group')
      await waitFor(`document.querySelector('${IN(db, 'db-group-clear')}')?.disabled === false`, 5000)
      await clickSelector(IN(db, 'db-group-clear'))
      check('★ 그룹을 걸면 본문의 표가 덩이로 · 없애면 평평한 표로 바뀐다 — 패널은 남는다', grouped && groupStayed && (await shapeIs(db, `s.groups.length === 0 && s.rows.length === 5`)) && (await samePanel('group')), JSON.stringify({ grouped, groupStayed, shape: await told(db) }))
      await key('Escape')

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${db.view}` })
      const screen = await waitFor(`document.querySelector('[data-testid="db-filter-chip"]')?.textContent === '수량 · 초과 · 9' && document.querySelectorAll('[data-testid="db-sort-chip"]').length === 1
          && [...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')].map((r) => r.dataset.rowId).join() === '${idsOf(db, '배 2', '배 1', '사과 12', '사과 11', '사과 10')}'`, 15000)
      check('★ 본문에서 건 필터 · 정렬이 데이터베이스 화면에도 걸려 있다', screen, await evaluate(`document.querySelector('[data-testid="db-toolbar"]')?.textContent ?? '(도구줄 없음)'`))

      // ── ③ 걸린 조건이 있으면 처음부터 펴져 있다 ──
      await openPageEditor(page)
      await shapeIs(db, `s.state === 'ready' && s.rows.length === 5`, 20000)
      const up = await shapeIs(db, `s.open === 'true' && s.bar && s.chips.length === 1 && s.sorts.length === 1`)
      const down = (await shape(near)).open === 'false'
      await clickSelector(IN(db, 'inline-db-tools'))
      const hinted = await shapeIs(db, `!s.bar && s.label.includes('조건 걸림')`, 3000)
      await clickSelector(IN(db, 'inline-db-tools'))
      check('★ 걸린 조건이 있으면 처음부터 펴져 칩이 보인다 — 없는 옆 표는 접혀 있다 · 접으면 단추가 "조건 걸림" 이라 말한다', up && down && hinted && (await shapeIs(db, `s.bar`, 3000)), JSON.stringify({ up, down, hinted, shape: await told(db) }))
      await clickUntil(IN(db, 'db-filter-button'), `!!document.querySelector('${IN(db, 'db-filter-remove')}')`)
      await clickSelector(IN(db, 'db-filter-remove'))
      await shapeIs(db, `s.rows.length === 10 && s.chips.length === 0`)
      await clickSelector(IN(db, 'db-sort-button'))
      await waitFor(`!!document.querySelector('${IN(db, 'db-sort-remove')}')`, 3000)
      await clickSelector(IN(db, 'db-sort-remove'))
      check('★ 조건을 모두 지워도 도구줄은 접히지 않는다 — 치던 패널이 남는다', await shapeIs(db, `s.rows[0] === '${db.rows['사과 1']}' && s.sorts.length === 0 && s.bar && s.panel === 'sort'`), await told(db))
      await key('Escape')
      check('★ 누른 × 가 줄째 사라진 뒤에도 Esc 는 패널을 닫고 연 단추로 돌아간다 — 포커스가 문서 처음으로 떨어지지 않는다', (await shapeIs(db, `s.panel === '' && s.bar`, 3000))
        && (await waitFor(`document.activeElement?.dataset?.testid === 'db-sort-button'`, 2000)) && !(await chosen(db)), JSON.stringify({ focus: await active(), shape: await told(db) }))

      // ── ④ 검색 ──
      await evaluate(`(() => { window.__tbHref = location.href })()`)
      const focused = await openSearch(db)
      await evaluate(`(() => { window.__tbInput = document.querySelector('${IN(db, 'db-search-input')}') })()`)
      await typeText('사과')
      const found = await shapeIs(db, `s.rows.length === 10 && document.querySelectorAll('${BOX(db.id)} [data-testid="db-search-mark"]').length === 10`)
      const typing = await evaluate(`document.activeElement === window.__tbInput && window.__tbInput === document.querySelector('${IN(db, 'db-search-input')}') && window.__tbInput.value === '사과' && location.href === window.__tbHref`)
      await clickSelector(IN(db, 'db-load-more'))
      const more = await shapeIs(db, `s.rows.length === 12 && !s.rows.includes('${db.rows['배 1']}')`)
      check('★ 검색어를 치면 행이 좁혀지고 맞은 글자가 칠해진다 — 검색 칸의 글과 커서 · 페이지의 주소는 그대로 · "더 보기" 도 같은 검색어다', focused && found && typing && more, JSON.stringify({ focused, found, typing, more, shape: await told(db) }))

      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: `*/databases/${db.id}/screen*`, requestStage: 'Request' }] })
      try {
        await retype(db, '사과 1')
        const one = await held(1)
        await typeText('2')
        const two = await held(2)
        const waiting = await shape(db)
        await releasePausedReversed()
        const last = await shapeIs(db, `s.rows.join() === '${db.rows['사과 12']}'`)
        await sleep(1000)
        const settled = await shape(db)
        check('★ 빠르게 쳐서 답이 뒤바뀌어 와도 마지막에 친 것이 선다 — 기다리는 동안 앞의 결과가 남는다',
          one === 1 && two === 2 && waiting.rows.length === 12 && waiting.busy === null && last && settled.rows.join() === db.rows['사과 12'] && settled.search === '사과 12', JSON.stringify({ one, two, waiting, last, settled }))
        await retype(db, '배')
        await held(1)
        await fulfillPaused(500, {})
        const alarmed = await waitFor(`!!document.querySelector('${IN(db, 'inline-db-search-failed')}')`, 5000)
        const still = await shape(db)
        await typeText(' 2')
        await held(1)
        await releasePaused()
        check('★ 검색을 읽지 못하면 앞의 결과를 둔 채 한 줄로 말한다 — 이어서 치면 다시 찾는다', alarmed && still.rows.join() === db.rows['사과 12'] && still.search === '배'
          && (await shapeIs(db, `s.rows.join() === '${db.rows['배 2']}'`)) && (await waitFor(`!document.querySelector('${IN(db, 'inline-db-search-failed')}')`, 3000)), JSON.stringify({ alarmed, still, shape: await told(db) }))
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused().catch(() => undefined)
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      }
      await retype(db, '없는 낱말')
      const none = await shapeIs(db, `s.none && s.rows.length === 0`)
      await clickSelector(IN(db, 'db-search-reset'))
      check('★ 맞는 행이 없으면 안내가 서고 "검색어 지우기" 로 모두 돌아온다 — 검색 칸도 닫힌다', none && (await shapeIs(db, `!s.none && s.rows.length === 10 && s.search === null`)), JSON.stringify({ none, shape: await told(db) }))

      // ── ⑤ 키 ──
      await openSearch(db)
      await typeText('배')
      await shapeIs(db, `s.rows.length === 2`)
      await key('Escape')
      const cleared = await shapeIs(db, `s.search === null && s.rows.length === 10`)
      const onButton = await active()
      const inside = !(await chosen(db))
      await key('Escape')
      const left = { focus: await active(), chosen: await chosen(db) }
      await key('Enter')
      await waitFor(`document.activeElement?.dataset?.cell === '0:0'`, 3000)
      const first = await active()
      check('★ 검색 칸의 Esc 는 검색만 지운다(포커스는 검색 단추) · 한 번 더면 블록을 고른다 · 거기서 Enter 는 도구줄이 아니라 첫 칸이다',
        cleared && onButton === 'db-search-button' && inside && left.focus === 'editor' && left.chosen && first === '0:0', JSON.stringify({ cleared, onButton, inside, left, first }))

      // ── ⑥ 뷰를 바꾸면 — 패널은 닫히고 검색어는 비워진다 ──
      await openSearch(db)
      await typeText('배')
      await shapeIs(db, `s.rows.length === 2`)
      await clickUntil(IN(db, 'db-filter-button'), `!!document.querySelector('${IN(db, 'db-filter-panel')}')`)
      await clickSelector(TAB(db, second))
      const moved = await shapeIs(db, `s.current === '${second}' && s.busy === null && s.rows.length === 10 && s.panel === '' && s.search === null`)
      await clickSelector(TAB(db, db.view))
      const back = await shapeIs(db, `s.current === '${db.view}' && s.busy === null && s.rows.length === 10 && s.panel === '' && s.search === null`)
      await clickSelector(TAB(db, narrowed))
      const shown = await shapeIs(db, `s.current === '${narrowed}' && s.busy === null && s.bar && s.chips.length === 1 && s.rows.length === 5`)
      check('★ 뷰를 바꾸면 패널이 닫히고 검색어가 비워진다(돌아와도) — 조건이 걸린 뷰는 펴진 채로 선다', moved && back && shown, JSON.stringify({ moved, back, shown, shape: await told(db) }))
      // 쉬기를 기다리던 글 — 치자마자 탭을 누르면, 새 뷰의 답이 늦어 그 글이 먼저 닿아도 새 뷰에 걸리지 않는다(답을 붙잡아 둔다)
      await openSearch(db)
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: `*/databases/${db.id}/screen*`, requestStage: 'Request' }] })
      let asks = 0
      try {
        await evaluate(`(() => {
            const i = document.querySelector('${IN(db, 'db-search-input')}')
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '사과')
            i.dispatchEvent(new Event('input', { bubbles: true }))
            document.querySelector('${TAB(db, second)}').click()
          })()`)
        await held(1)
        await sleep(800)
        asks = pausedCount()
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused().catch(() => undefined)
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      }
      const clean = await shapeIs(db, `s.current === '${second}' && s.busy === null && s.rows.length === 10`)
      await sleep(500)
      const marks = await evaluate(`document.querySelectorAll('${BOX(db.id)} [data-testid="db-search-mark"]').length`)
      check('★ 치자마자 탭을 누르면 — 쉬기를 기다리던 글이 늦게 닿아도 새 뷰에 걸리지 않는다', asks === 1 && clean && marks === 0, JSON.stringify({ asks, clean, marks, shape: await told(db) }))

      // ── ⑦ 그룹 뷰 — 바뀌지 않는 저장 · 숨긴 그룹 ──
      await clickSelector(TAB(db, byStage))
      await shapeIs(db, `s.current === '${byStage}' && s.groups.length === 2 && s.rows.length === 13 && s.busy === null`)
      // 옆 표를 만져 이 표의 구독을 끈다 — 그사이 남이 고친 것은 구독이 다시 붙어야 안다
      await clickSelector(CELL(near, '나 1', near.title))
      await sleep(500)
      await evaluate(`(() => { window.__tbGroup = document.querySelector('${IN(db, 'db-group', `[data-group-key="${db.opt['완료']}"]`)}') })()`)
      await api('PATCH', `/rows/${db.rows['사과 1']}`, { cells: [staged(db, '완료')] })
      await openTools(db)
      await clickUntil(IN(db, 'db-open-mode-button'), `!!document.querySelector('${IN(db, 'db-open-mode-select')}')`)
      await setSelect(IN(db, 'db-open-mode-select'), 'full_page')
      const stored = await until(async () => (await api('GET', `/views/${byStage}`)).body.view, (view) => view?.openPagesIn === 'full_page')
      const mode = await waitFor(`document.querySelector('${IN(db, 'db-open-mode-select')}')?.value === 'full_page'`, 5000)
      const fresh = await waitFor(`!!document.querySelector('${IN(db, 'db-group', `[data-group-key="${db.opt['완료']}"]`)} tr[data-row-id="${db.rows['사과 1']}"]')`, 8000)
      const stood = await evaluate(`window.__tbGroup !== null && window.__tbGroup === document.querySelector('${IN(db, 'db-group', `[data-group-key="${db.opt['완료']}"]`)}')`)
      check('★ 표를 바꾸지 않는 저장(열기 방식) — 덩이는 새로 서지 않고, 그사이 남이 고친 것도 잃지 않는다 · 구독은 하나', stored.ok && mode && fresh && stood && e2e.cdp.openStreams() === 1, JSON.stringify({ stored: stored.ok, mode, fresh, stood, streams: e2e.cdp.openStreams(), shape: await told(db) }))
      await key('Escape')

      await api('PATCH', `/views/${byStage}`, { groupBy: { property_id: db.stage, hide_empty: true, hidden: [db.opt['완료']] } })
      await openPageEditor(page)
      await shapeIs(db, `s.state === 'ready' && s.rows.length === 10`, 20000)
      await clickSelector(TAB(db, byStage))
      await shapeIs(db, `s.current === '${byStage}' && s.groups.length === 1 && s.busy === null`)
      const note = { open: (await shape(db)).open, button: await evaluate(`!!document.querySelector('${IN(db, 'db-group-hidden-open')}')`) }
      await clickSelector(IN(db, 'db-group-hidden-open'))
      const led = await shapeIs(db, `s.bar && s.panel === 'group'`, 8000)
      const gone = await evaluate(`!!document.querySelector('${IN(db, 'db-group-hidden')}') && !document.querySelector('${IN(db, 'db-group-hidden-open')}')`)
      const SHOW = IN(db, 'db-group-visible', `[data-group-key="${db.opt['완료']}"]`)
      await waitFor(`!!document.querySelector('${SHOW}')`, 3000)
      await clickSelector(SHOW)
      check('★ 접혀 있을 때 "숨긴 그룹" 안내의 단추가 도구줄을 펴고 그룹 패널을 연다 — 거기서 켜면 덩이가 선다', note.open === 'false' && note.button && led && gone && (await shapeIs(db, `s.groups.length === 2 && s.panel === 'group'`)), JSON.stringify({ note, led, gone, shape: await told(db) }))
      await key('Escape')

      // ── ⑧ 제안 모드 ──
      await clickSelector(TAB(db, narrowed))
      await shapeIs(db, `s.current === '${narrowed}' && s.bar && s.busy === null`)
      await clickUntil(IN(db, 'db-sort-button'), `!!document.querySelector('${IN(db, 'db-sort-panel')}')`)
      for (let i = 0; i < 4 && !(await evaluate(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`)); i += 1) {
        await key('s', MOD | SHIFT | ALT)
        await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 2000)
      }
      const BUTTONS = `['filter', 'sort', 'properties', 'open-mode', 'search'].filter((name) => !!document.querySelector('${BOX(db.id)} [data-testid="db-' + name + '-button"]')).join()`
      const suggesting = { closed: await shapeIs(db, `s.panel === ''`, 3000), buttons: await evaluate(BUTTONS), chips: (await shape(db)).chips }
      await openSearch(db)
      await typeText('배')
      const searched = await shapeIs(db, `s.rows.join() === '${idsOf(db, '배 1', '배 2')}'`)
      check('★ 제안 모드 — 필터 · 정렬 단추가 없고 열려 있던 패널도 닫힌다(나만의 것으로도 저장되지 않는다) · 걸린 조건은 보이고 검색은 된다',
        suggesting.closed && suggesting.buttons === 'search' && suggesting.chips.join() === '수량 · 초과 · 9' && searched, JSON.stringify({ suggesting, searched, shape: await told(db) }))
      await clickSelector('[data-testid="suggestion-mode-pill"] button[aria-label="제안 모드 끄기"]')
      const restored = await waitFor(`${BUTTONS}.startsWith('filter,sort,properties')`, 5000)
      check('제안 모드를 끄면 단추가 돌아오고 · 닫힌 패널은 저절로 열리지 않는다', restored && (await shape(db)).panel === '', JSON.stringify({ restored, shape: await told(db) }))

      // ── ⑨ 패널의 자리 — 본문 폭 · 390 ──
      const placed = (sel) => evaluate(`(() => {
          const panel = document.querySelector(${JSON.stringify(sel)})
          const r = panel.getBoundingClientRect()
          const doc = document.documentElement
          const editor = document.querySelector('.blk-editor')
          const points = [[r.left + 4, r.bottom - 4], [r.right - 4, r.bottom - 4], [r.left + r.width / 2, r.top + r.height / 2]]
          return { inner: innerWidth, left: Math.round(r.left), right: Math.round(r.right), doc: doc.scrollWidth - doc.clientWidth, editor: editor.scrollWidth - editor.clientWidth, top: points.every(([x, y]) => panel.contains(document.elementFromPoint(x, y))), size: getComputedStyle(panel.querySelector('button') ?? panel).fontSize }
        })()`)
      // 글자 크기도 — 본문의 글 규칙(16px)이 패널로 새지 않는다
      const fits = (at) => at.left >= 0 && at.right <= at.inner && at.doc <= 0 && at.editor <= 0 && at.top && at.size === '14px'
      await openPageEditor(page)
      await shapeIs(near, `s.state === 'ready' && s.rows.length === 2`, 20000)
      await openTools(near)
      await clickUntil(IN(near, 'db-filter-button'), `!!document.querySelector('${IN(near, 'db-filter-add')}')`)
      await clickSelector(IN(near, 'db-filter-add'))
      await waitFor(`!!document.querySelector('${IN(near, 'db-filter-rule')}')`, 3000)
      await centered(IN(near, 'db-filter-panel'))
      const wide = await placed(IN(near, 'db-filter-panel'))
      await clickUntil(IN(near, 'db-properties-button'), `!!document.querySelector('${IN(near, 'db-property-toggle')}')`)
      const tall = await placed(IN(near, 'db-properties-panel'))
      const below = await evaluate(`document.querySelector('${IN(near, 'db-properties-panel')}').getBoundingClientRect().bottom - document.querySelector('[data-block-id="${near.id}"]').getBoundingClientRect().bottom`)
      check('★ 본문 폭 — 패널이 잘리지 않고 · 짧은 표를 넘어 내려온 패널이 다음 본문 블록에 가려지지 않는다', fits(wide) && fits(tall) && below > 0, JSON.stringify({ wide, tall, below }))
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await openPageEditor(page)
        await shapeIs(near, `s.state === 'ready' && s.rows.length === 2`, 20000)
        await openTools(near)
        const small = {}
        for (const [name, part] of [['filter', 'db-filter-add'], ['sort', 'db-sort-add'], ['properties', 'db-property-toggle'], ['group', 'db-group-property']]) {
          await clickUntil(IN(near, `db-${name}-button`), `!!document.querySelector('${IN(near, part)}')`)
          if (name === 'filter') await clickSelector(IN(near, part))
          await centered(IN(near, `db-${name}-panel`))
          small[name] = await placed(IN(near, `db-${name}-panel`))
        }
        check('★ 390px — 도구줄과 패널 넷이 모두 화면 안에 있고 본문에 가로 넘침이 없다', Object.values(small).length === 4 && Object.values(small).every(fits), JSON.stringify(small))
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }

      // ── ⑩ 볼 수만 있는 사람 ──
      const mate = await joinAs(workspaceId, await createUser(`도구 동료 ${stamp}`), 'member')
      await api('POST', `/pages/${page}/access`, { action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' })
      try {
        await browseAs(mate.token)
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
        await waitFor(`!!document.querySelector('${BOX(near.id)}')`, 15000)
        await centered(BOX(near.id))
        await shapeIs(near, `s.state === 'ready' && s.rows.length === 2 && s.open === 'false'`, 20000)
        const row = await evaluate(`({ tabs: !!document.querySelector('${BOX(near.id)} nav[aria-label="뷰"]') })`)
        await openTools(near)
        const seen = await evaluate(BUTTONS.replace(BOX(db.id), BOX(near.id)))
        await clickUntil(IN(near, 'db-filter-button'), `!!document.querySelector('${IN(near, 'db-filter-add')}')`)
        await clickSelector(IN(near, 'db-filter-add'))
        await waitFor(`!!document.querySelector('${IN(near, 'db-filter-rule')}')`, 3000)
        await setSelect(`${IN(near, 'db-filter-rule')} select[aria-label="필터 속성"]`, near.qty)
        await waitFor(`!!document.querySelector('${IN(near, 'db-filter-rule')} select[aria-label="필터 조건"] option[value="greater_than"]')`, 3000)
        await setSelect(`${IN(near, 'db-filter-rule')} select[aria-label="필터 조건"]`, 'greater_than')
        await clickSelector(IN(near, 'db-filter-value'))
        await typeText('1')
        await key('Enter')
        const mine = await shapeIs(near, `s.rows.join() === '${near.rows['나 2']}' && (document.querySelector('${IN(near, 'db-personal')}')?.textContent ?? '').includes('나만 보는 필터') && s.panel === 'filter'`)
        const everyone = (await serverRows(near.view)).length
        await key('Escape')
        await clickSelector(IN(near, 'db-personal-reset'))
        const reset = await shapeIs(near, `s.rows.length === 2 && !document.querySelector('${IN(near, 'db-personal')}') && s.bar`)
        check('★ 볼 수만 있는 사람 — 탭 줄이 없어도 "도구" 가 서고 · 거르면 "나만 보는" 것이 되어 남의 표는 그대로다 · 초기화로 돌아온다',
          !row.tabs && seen === 'filter,sort,search' && mine && everyone === 2 && reset, JSON.stringify({ row, seen, mine, everyone, reset, shape: await told(near) }))
      } finally {
        await browseAs(session)
      }
    } finally {
      for (const one of pages) await api('POST', `/pages/${one}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
