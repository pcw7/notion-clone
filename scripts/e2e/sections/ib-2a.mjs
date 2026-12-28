import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, click, clickSelector, clickUntil, createUser, databaseRef, devtoolsPort, evaluate, fulfillPaused, gap, has,
    inlineHeaders, joinAs, key, MOD, openPageEditor, para, pausedCount, rect, releasePaused, releasePausedReversed, same, saveBody,
    sectionIf, sectionThrew, send, session, SHIFT, textOf, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('본문 안의 표 — 뷰 탭 (IB-2a · F-04-14 · F-04-01)')) { try {
    // 정본 §3.5 [보강 IB-1] ⑮ ~ ⑱. 본문 안의 표 위에 데이터베이스 화면의 탭 줄이 선다 — 고르기는 그 자리의 상태(주소 · 본문 · 스크롤 그대로)이고,
    // 만들기 · 이름 · 차례 · 지우기는 그 자리에서 된다. 그리지 않는 뷰(폼)는 탭 아래의 안내다. 뷰 이름 바꾸기(F-04-01)는 데이터베이스 화면에서도 본다.
    // 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const ALT = 1
    const newPage = async (title) => (await api('POST', '/pages', { title: `${title} ${stamp}`, privateTop: true })).body.page.id
    const addView = async (db, name, extra = {}) => (await api('POST', `/databases/${db.id}/views`, { type: 'table', name, ...extra })).body.view.id
    /** 페이지 밑의 인라인 데이터베이스 — 제목과 수량(1, 2, 3 …) · 행 n 개("<이름> 1" …). */
    const inlineDb = async (page, name, n) => {
      const made = (await api('POST', `/pages/${page}/databases`, { name })).body.database
      const qty = (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
      const title = (await api('GET', `/views/${made.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const rows = []
      for (let i = 1; i <= n; i += 1) {
        const cells = [{ propertyId: title, value: { type: 'title', title: [textRun(`${name} ${i}`)] } }, { propertyId: qty, value: { type: 'number', number: i } }]
        rows.push((await api('POST', `/views/${made.defaultViewId}/rows`, { cells })).body.row.id)
      }
      return { id: made.id, view: made.defaultViewId, source: made.dataSourceId, qty, title, rows }
    }
    const viewsOf = async (db) => (await api('GET', `/databases/${db.id}/views`)).body?.views ?? []
    const BOX = (id) => `[data-block-id="${id}"] .blk-database-preview`
    const TABLE = (id) => `${BOX(id)} [data-testid="db-table"]`
    const TABS = (id) => `${BOX(id)} [data-testid="db-view-tab"]`
    const TAB = (id, view) => `${TABS(id)}[data-view-id="${view}"]`
    const INPUT = `.blk-inline-db [data-testid="db-cell-input"]`
    const NAME = '[data-testid="db-view-rename-input"]'
    const PANEL = '[data-testid="db-view-menu-panel"]'
    /** 그 자리의 모양 — 고른 탭 · 탭들의 차례 · 첫 행 · 열 · 바쁨. */
    const SHAPE = (id) => `(() => {
        const box = document.querySelector('${BOX(id)}')
        const tabs = [...box.querySelectorAll('[data-testid="db-view-tab"]')]
        return {
          state: box.dataset.state ?? null,
          current: tabs.filter((t) => t.hasAttribute('aria-current')).map((t) => t.dataset.viewId).join(),
          tabs: tabs.map((t) => t.dataset.viewId),
          names: tabs.map((t) => t.lastChild.data ?? t.textContent),
          first: box.querySelector('[data-testid="db-table"] tbody tr[data-row-id]')?.dataset.rowId ?? null,
          heads: ${inlineHeaders(BOX(id))},
          busy: box.querySelector('[data-testid="inline-db-view"]')?.getAttribute('aria-busy') ?? null,
          preview: !!box.querySelector('.blk-inline-db-preview'),
          failed: !!box.querySelector('[data-testid="inline-db-pick-failed"]'),
        }
      })()`
    const shape = (db) => evaluate(SHAPE(db.id))
    const shapeIs = (db, test, ms = 10000) => waitFor(`(() => { if (!document.querySelector('${BOX(db.id)}')) return false; const s = ${SHAPE(db.id)}; return ${test} })()`, ms)
    const up = (db) => shapeIs(db, `s.state === 'ready' && s.first !== null`, 20000)
    const centered = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({ block: 'center' })`)
    /** 굴리지 않고 그 자리에서 누른다(스크롤이 그대로인지 보려면 누르는 손이 굴리지 않아야 한다). */
    const tap = async (sel) => {
      const r = await rect(sel)
      if (r === null) return false
      await click(r.x + r.w / 2, r.y + r.h / 2)
      return true
    }
    const openMenu = (db) => clickUntil(`${BOX(db.id)} [data-testid="db-view-menu"]`, `!!document.querySelector('${PANEL}')`)
    const openAdd = (db) => clickUntil(`${BOX(db.id)} [data-testid="db-view-add"]`, `!!document.querySelector('[data-testid="db-view-add-panel"]')`)
    /** 이름 칸을 연다 — 지금 이름이 모두 골라진 채 포커스를 가져야 한다. */
    const openRename = async () => {
      await clickSelector('[data-testid="db-view-rename"]')
      return waitFor(`(() => { const i = document.querySelector('${NAME}'); return !!i && document.activeElement === i && i.value.length > 0 && i.selectionStart === 0 && i.selectionEnd === i.value.length })()`, 3000)
    }
    const composingEnter = async () => {
      await send('Input.imeSetComposition', { text: '한', selectionStart: 1, selectionEnd: 1 })
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 })
      await sleep(500)
    }
    const paras = () => evaluate(`JSON.stringify([...document.querySelectorAll('.blk-editor [data-block-id]')].filter((e) => !e.querySelector('.blk-database-ref, .blk-page-ref')).map((e) => e.textContent))`)
    const place = () => evaluate(`({ href: location.href, history: history.length, y: Math.round(scrollY), doc: window.__ibTabDoc ?? null })`)

    const { identifier: watch } = await send('Page.addScriptToEvaluateOnNewDocument', { source: `
        window.__ibTabStreams = []
        window.EventSource = class extends EventSource { constructor(url, init) { super(url, init); window.__ibTabStreams.push(this) } }
      ` })
    const STREAMS = `window.__ibTabStreams.filter((s) => s.readyState !== 2 && /\\/data-sources\\/[^/]+\\/changes/.test(s.url)).map((s) => s.url.split('/data-sources/')[1].split('/')[0]).join()`
    const pages = []
    try {
      const page = await newPage('탭이 있는 본문')
      pages.push(page)
      const db = await inlineDb(page, '가', 3)
      const near = await inlineDb(page, '나', 2)
      const back = await addView(db, '거꾸로')
      await api('PATCH', `/views/${back}`, { sorts: [{ property_id: db.qty, direction: 'desc' }] })
      const bare = await addView(db, '수량 없음')
      await api('PATCH', `/views/${bare}/columns/${db.qty}`, { visible: false })
      const stage = (await api('POST', `/data-sources/${db.source}/properties`, { name: '단계', type: 'select' })).body.property.id
      for (const view of [back, bare]) await api('PATCH', `/views/${view}/columns/${stage}`, { visible: false })
      // 차트는 본문 안에서 그린다(IB-5b) · 폼은 그리지 않는다 — 안내 한 줄과 여는 링크
      const chart = await addView(db, '차트 탭', { type: 'chart', groupBy: { property_id: stage } })
      const form = (await api('POST', `/databases/${db.id}/forms`, { name: '폼 탭' })).body.form.viewId
      await saveBody(page, { blocks: [para('앞 글'), ...gap(12, '위'), databaseRef(db), databaseRef(near), ...gap(25, '아래')] })

      // ── ① 고르기 — 표만 바뀐다 ──
      await openPageEditor(page)
      await up(db)
      await up(near)
      const start = await shape(db)
      check('★ 본문 안의 표 위에 탭 줄 — 그 데이터베이스의 뷰 전부(차례대로) · 첫 뷰가 골라져 있다',
        start.tabs.join() === [db.view, back, bare, chart, form].join() && start.current === db.view && start.first === db.rows[0] && start.heads.includes('수량'), JSON.stringify(start))

      await centered(TAB(db.id, back))
      await sleep(300)
      const typed = await paras()
      await evaluate(`window.__ibTabDoc = 'same'`)
      const before = await place()
      await tap(TAB(db.id, back))
      const turned = await shapeIs(db, `s.current === '${back}' && s.first === '${db.rows[2]}' && s.busy === null`)
      const after = await place()
      check('★ 탭을 누르면 표만 바뀐다 — 고른 뷰의 차례로 · 주소 · 방문 기록 · 스크롤 · 본문의 글은 그대로',
        turned && before.doc === 'same' && same(before, after) && before.y > 0 && (await paras()) === typed, JSON.stringify({ before, after, shape: await shape(db) }))

      // 보조 키와 함께 누르면 새 탭에 데이터베이스 화면 — 본문의 표는 그대로
      const tabTarget = async () => (await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json()).find((t) => t.type === 'page' && t.url.includes(`/db/${db.id}?v=${bare}`)) ?? null
      const spot = await rect(TAB(db.id, bare))
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, x: spot.x + spot.w / 2, y: spot.y + spot.h / 2, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, modifiers: MOD })
      }
      let opened = null
      for (let i = 0; i < 60 && opened === null; i += 1) {
        opened = await tabTarget()
        if (opened === null) await sleep(100)
      }
      const kept = await shape(db)
      if (opened !== null) await send('Target.closeTarget', { targetId: opened.id })
      check('★ Ctrl/Cmd 를 누른 채 누르면 새 탭에 데이터베이스 화면이 그 뷰로 열린다 — 본문의 표는 그대로', opened !== null && kept.current === back && same(await place(), after), JSON.stringify({ opened: opened?.url ?? null, kept }))

      // 답을 붙잡아 둔다 — 바꾸는 동안 · 뒤바뀐 답 · 실패
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: `*/databases/${db.id}/screen*`, requestStage: 'Request' }] })
      const held = async (n) => {
        for (let i = 0; i < 60 && pausedCount() < n; i += 1) await sleep(50)
        return pausedCount()
      }
      try {
        await tap(TAB(db.id, db.view))
        const one = await held(1)
        await tap(TAB(db.id, bare))
        const two = await held(2)
        const waiting = await shape(db)
        check('★ 바꾸는 동안 — 누른 탭이 곧바로 골라지고 전 표는 바쁨으로 남는다', one === 1 && two === 2 && waiting.current === bare && waiting.first === db.rows[2] && waiting.busy === 'true', JSON.stringify({ one, two, waiting }))
        // 나중 것의 답이 먼저 온다 — 앞의 답이 뒤늦게 와도 덮지 않는다
        await releasePausedReversed()
        const latest = await shapeIs(db, `s.current === '${bare}' && !s.heads.includes('수량') && s.busy === null`)
        await sleep(1200)
        const settled = await shape(db)
        check('★ 빠르게 둘을 누르면 나중 것이 선다 — 답이 뒤바뀌어 와도', latest && settled.current === bare && !settled.heads.includes('수량') && settled.first === db.rows[0], JSON.stringify(settled))

        await tap(TAB(db.id, back))
        await held(1)
        await fulfillPaused(500, { error: 'internal' })
        const told = await shapeIs(db, `s.failed && s.busy === null`)
        const fell = await shape(db)
        check('★ 고른 뷰를 못 읽으면 전 뷰로 돌아가고 한 줄로 말한다', told && fell.current === bare && !fell.heads.includes('수량') && fell.first === db.rows[0], JSON.stringify(fell))
      } finally {
        await send('Fetch.disable').catch(() => undefined)
        await releasePaused().catch(() => undefined)
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      }
      await tap(TAB(db.id, db.view))
      check('다시 고르면 안내가 걷힌다', await shapeIs(db, `s.current === '${db.view}' && !s.failed && s.heads.includes('수량')`), JSON.stringify(await shape(db)))

      // ── ② 치던 칸 — 탭을 바꿔도 저장된다 ──
      const cell = `${BOX(db.id)} tr[data-row-id="${db.rows[0]}"] td[data-property-id="${db.title}"]`
      for (let i = 0; i < 5; i += 1) {
        await waitHydrated(cell)
        await clickSelector(cell)
        await key('Enter')
        if (await waitFor(`document.activeElement?.matches('${INPUT}') === true`, 1500)) break
      }
      await key('End')
      await typeText(' 치던 글')
      const draft = await evaluate(`document.activeElement?.value ?? null`)
      await tap(TAB(db.id, back))
      await shapeIs(db, `s.current === '${back}' && s.first === '${db.rows[2]}'`)
      const seenThere = await waitFor(`(document.querySelector('${TABLE(db.id)}')?.textContent ?? '').includes('가 1 치던 글')`, 8000)
      const stored = ((await api('GET', `/views/${db.view}/rows`)).body?.rows ?? []).find((r) => r.id === db.rows[0])?.title ?? null
      check('★ 칸에 치던 글은 탭을 바꿔도 저장된다 — 바뀐 뷰에도 그 값이 선다', draft === '가 1 치던 글' && stored === '가 1 치던 글' && seenThere, JSON.stringify({ draft, stored, seenThere }))

      // ── ③ 구독은 여전히 하나 — 그리지 않는 뷰를 보는 동안은 다른 표가 켜진다 ──
      const onlyStream = (one) => waitFor(`${STREAMS} === '${one.source}'`, 8000)
      const mine = await onlyStream(db)
      await tap(TAB(db.id, chart))
      const drawn = await shapeIs(db, `s.current === '${chart}' && !s.preview && s.first === null && s.busy === null`)
        && await waitFor(`!!document.querySelector('${BOX(db.id)} [data-testid="inline-db-chart"]')`, 10000)
      check('★ 차트 뷰 — 탭 아래에 차트가 서고 구독은 그대로 이 표의 것이다(IB-5b)', mine && drawn && (await onlyStream(db)), JSON.stringify({ mine, drawn, open: await evaluate(STREAMS) }))
      await tap(TAB(db.id, form))
      const formed = await shapeIs(db, `s.current === '${form}' && s.busy === null && !s.preview && s.first === null`)
      const toNear = await onlyStream(near)
      // 닫힌 요청의 소식은 화면의 `close()` 보다 늦게 온다 — 하나로 줄기를 잠깐 기다린다
      for (let i = 0; i < 40 && e2e.cdp.openStreams() !== 1; i += 1) await sleep(50)
      const requests = e2e.cdp.openStreams()
      check('★ 탭을 바꿔도 페이지의 변경 구독은 하나다 — 만진 표의 것 · 그리지 않는 뷰를 고르면 옆 표로 넘어간다', mine && toNear && requests === 1, JSON.stringify({ mine, toNear, open: await evaluate(STREAMS), requests }))

      // ── ④ 그리지 않는 뷰 — 안내와 여는 링크 ──
      const seen = await evaluate(`(() => {
          const box = document.querySelector('${BOX(db.id)}')
          const link = box.querySelector('[data-testid="inline-db-open-view"]')
          return { text: box.querySelector('[data-testid="inline-db-preview"]')?.textContent ?? '', href: link?.getAttribute('href') ?? null, label: link?.textContent ?? null, tabs: box.querySelectorAll('[data-testid="db-view-tab"]').length, path: location.pathname }
        })()`)
      check('★ 폼 뷰 — 탭은 남고 그 아래에 안내 한 줄과 "데이터베이스에서 열기"(그 뷰의 주소)',
        formed && seen.text.includes('본문 안에서는 열지 않습니다') && seen.href === `/w/${workspaceId}/db/${db.id}?v=${form}` && seen.label === '데이터베이스에서 열기' && seen.tabs === 5 && seen.path === `/w/${workspaceId}/${page}`,
        JSON.stringify({ formed, seen }))
      await tap(TAB(db.id, db.view))
      check('★ 되돌아오면 표가 다시 선다', await shapeIs(db, `s.current === '${db.view}' && s.first === '${db.rows[0]}' && !s.preview`), JSON.stringify(await shape(db)))

      // ── ⑤ 만들기 · 이름 · 차례 · 지우기 ──
      const still = await evaluate(`location.href`)
      await openAdd(db)
      await clickSelector('[data-testid="db-view-add-table"]')
      const grown = await shapeIs(db, `s.tabs.length === 6 && s.current === s.tabs[5] && s.first !== null && s.busy === null`)
      const made = (await shape(db)).current
      check('★ "+" 로 만들면 그 뷰가 그 자리에 선다 — 탭이 늘고 골라진다 · 주소는 그대로',
        grown && (await viewsOf(db)).some((v) => v.id === made) && (await evaluate(`location.href`)) === still, JSON.stringify(await shape(db)))

      await openMenu(db)
      const ready = await openRename()
      await evaluate(`(() => { const i = document.querySelector('${NAME}'); i.setSelectionRange(0, i.value.length) })()`)
      await key('Backspace')
      await key('Enter')
      const refused = await waitFor(`!!document.querySelector('${PANEL} [data-testid="db-view-rename-error"]')`, 5000)
      const why = await textOf('[data-testid="db-view-rename-error"]')
      await typeText('본문에서 지은 이름')
      await key('Enter')
      const named = await shapeIs(db, `s.names[5] === '본문에서 지은 이름' && s.current === '${made}'`)
      const saved = (await viewsOf(db)).find((v) => v.id === made)?.name ?? null
      check('★ 이름 바꾸기 — 메뉴의 첫 항목 · 이름이 골라진 채 열리고 Enter 로 저장하면 탭의 글자가 바뀐다 · 빈 이름은 메뉴 안에 까닭을 말한다',
        ready && refused && (why ?? '') !== '' && named && saved === '본문에서 지은 이름' && !(await has(PANEL)), JSON.stringify({ ready, refused, why, named, saved, shape: await shape(db) }))

      await openMenu(db)
      await openRename()
      await typeText('버릴 이름')
      await key('Escape')
      const back1 = await waitFor(`!document.querySelector('${NAME}') && !!document.querySelector('${PANEL}') && !!document.activeElement?.closest('${PANEL}')`, 3000)
      await key('Escape')
      const back2 = await waitFor(`!document.querySelector('${PANEL}') && document.activeElement?.dataset.testid === 'db-view-menu'`, 3000)
      check('★ Esc — 이름 고치기만 그만두고 메뉴는 남는다 · 한 번 더 누르면 메뉴가 닫히고 포커스는 단추로(블록 고르기로 나가지 않는다)',
        back1 && back2 && (await shape(db)).names[5] === '본문에서 지은 이름' && !(await has(`[data-block-id="${db.id}"].blk-selected`)), JSON.stringify({ back1, back2, names: (await shape(db)).names }))

      await openMenu(db)
      await clickSelector('[data-testid="db-view-move-left"]')
      const shifted = await shapeIs(db, `s.tabs[4] === '${made}' && s.tabs[5] === '${form}' && s.current === '${made}'`)
      check('★ 메뉴로 옮기면 그 자리에서 차례가 바뀌고 서버에도', shifted && (await viewsOf(db)).map((v) => v.id)[4] === made, JSON.stringify(await shape(db)))

      await openMenu(db)
      await clickSelector('[data-testid="db-view-delete"]')
      await clickSelector('[data-testid="db-view-delete-confirm"]')
      const gone = await shapeIs(db, `s.tabs.length === 5 && s.current === '${db.view}' && s.first === '${db.rows[0]}' && s.busy === null`)
      check('★ 지우면 첫 뷰로 — 탭이 줄고 주소는 그대로', gone && !(await viewsOf(db)).some((v) => v.id === made) && (await evaluate(`location.href`)) === still, JSON.stringify(await shape(db)))

      // ── ⑥ 다른 사람이 지운 뷰 · 잠금 ──
      const doomed = await addView(db, '곧 지워질 뷰')
      await openPageEditor(page)
      await up(db)
      await centered(TAB(db.id, doomed))
      await tap(TAB(db.id, doomed))
      await shapeIs(db, `s.current === '${doomed}' && s.busy === null`)
      await api('DELETE', `/views/${doomed}`)
      await clickSelector(`${BOX(db.id)} [data-testid="inline-db-lock-toggle"]`)
      const locked = await waitFor(`!!document.querySelector('${BOX(db.id)} [data-testid="inline-db-locked"]')`, 8000)
      const toFirst = await shapeIs(db, `s.current === '${db.view}' && s.tabs.length === 5 && s.first === '${db.rows[0]}'`)
      check('★ 보던 뷰가 그사이 지워졌으면 다음 다시 읽기에서 첫 뷰가 선다', toFirst, JSON.stringify(await shape(db)))
      // OV-2 — 잠겨도 "+" 와 메뉴는 남는다(나만 보는 뷰 · 내 뷰로 복제). 닫히는 것은 모두의 뷰를 더하는 길 — 고르기 · 폼 · 이름 · 지우기가 없다
      const lockedAdd = await openAdd(db)
      const lockedDoor = (await has('[data-testid="db-view-add-personal-note"]')) && !(await has('[data-testid="db-view-add-audience"]')) && !(await has('[data-testid="db-view-add-form"]'))
      await key('Escape')
      check('★ 구조를 잠그면 탭은 남고 "+" 는 나만 보는 뷰만 더한다 — 고르기 · 폼이 없다 · 고르기는 된다', locked && lockedAdd && lockedDoor
        && (await tap(TAB(db.id, back))) && (await shapeIs(db, `s.current === '${back}' && s.first === '${db.rows[2]}'`)), JSON.stringify(await shape(db)))
      await clickSelector(`${BOX(db.id)} [data-testid="inline-db-lock-toggle"]`)
      const freed = await waitFor(`!!document.querySelector('${BOX(db.id)} [data-testid="db-view-add"]')`, 8000)
      for (let i = 0; i < 4 && !(await has('[data-testid="suggestion-mode-pill"]')); i += 1) {
        await key('s', MOD | SHIFT | ALT)
        await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 2000)
      }
      const suggesting = { add: await has(`${BOX(db.id)} [data-testid="db-view-add"]`), menu: await has(`${BOX(db.id)} [data-testid="db-view-menu"]`) }
      // DD-1 — 뷰 메뉴는 남는다("뷰 링크 복사"는 볼 수 있는 모두에게) · 고치는 항목은 없다
      await clickSelector(`${BOX(db.id)} [data-testid="db-view-menu"]`)
      await waitFor(`!!document.querySelector('[data-testid="db-view-menu-panel"]')`, 3000)
      const suggestItems = await evaluate(`[...document.querySelectorAll('[data-testid="db-view-menu-panel"] [role="menuitem"]')].map((e) => e.dataset.testid).join()`)
      await key('Escape')
      await tap(TAB(db.id, bare))
      check('★ 제안 모드 — 고르기만 된다("+" 가 없고 메뉴에는 "뷰 링크 복사"만)', freed && !suggesting.add && suggesting.menu && suggestItems === 'db-view-copy-link' && (await shapeIs(db, `s.current === '${bare}' && !s.heads.includes('수량') && s.busy === null`)), JSON.stringify({ freed, suggesting, suggestItems, shape: await shape(db) }))
      await clickSelector('[data-testid="suggestion-mode-pill"] button[aria-label="제안 모드 끄기"]')

      // ── ⑦ 좁은 폭 · 탭 열 개 ──
      const narrow = await newPage('좁은 본문')
      pages.push(narrow)
      const wide = await inlineDb(narrow, '다', 2)
      for (let i = 2; i <= 10; i += 1) await addView(wide, `열 개의 탭 ${i}`)
      await saveBody(narrow, { blocks: [para('앞'), databaseRef(wide), ...gap(10, '뒤')] })
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await openPageEditor(narrow)
        await up(wide)
        const FIT = `(() => {
            const box = document.querySelector('${BOX(wide.id)}')
            const row = box.querySelector('[data-testid="db-view-tabs"]')
            const edge = (sel) => { const r = box.querySelector(sel)?.getBoundingClientRect(); return r ? [Math.round(r.left), Math.round(r.right)] : null }
            const doc = document.documentElement
            return { inner: innerWidth, doc: doc.scrollWidth - doc.clientWidth, editor: document.querySelector('.blk-editor').scrollWidth - document.querySelector('.blk-editor').clientWidth, rolls: row.scrollWidth > row.clientWidth + 20, left: row.scrollLeft, row: edge('[data-testid="db-view-tabs"]'), current: edge('[data-testid="db-view-tab"][aria-current]'), menu: edge('[data-testid="db-view-menu"]'), add: edge('[data-testid="db-view-add"]') }
          })()`
        const fit = await evaluate(FIT)
        check('★ 390px · 탭 열 개 — 본문에 가로 넘침이 없고 탭만 굴러간다 · 메뉴와 "+" 는 화면 안에 있다',
          fit.doc <= 0 && fit.editor <= 0 && fit.rolls && fit.menu[1] <= fit.inner && fit.add[1] <= fit.inner && fit.row[0] >= 0, JSON.stringify(fit))
        const layerFits = (sel) => evaluate(`(() => { const r = document.querySelector('${sel}')?.getBoundingClientRect(); if (!r) return null
            const hit = [[r.left + 6, r.top + 6], [r.right - 6, r.top + 6], [r.left + 6, r.bottom - 6], [r.right - 6, r.bottom - 6]].every(([x, y]) => !!document.elementFromPoint(x, y)?.closest('${sel}'))
            return { in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, hit, box: [r.left, r.top, r.right, r.bottom].map(Math.round) } })()`)
        await openMenu(wide)
        const menuFit = await layerFits(PANEL)
        await key('Escape')
        await openAdd(wide)
        const addFit = await layerFits('[data-testid="db-view-add-panel"]')
        check('★ 390px — 뷰 메뉴와 "뷰 추가" 가 화면 안에 다 서고 어디에도 가리지 않는다', menuFit?.in && menuFit.hit && addFit?.in && addFit.hit, JSON.stringify({ menuFit, addFit }))
        await clickSelector('[data-testid="db-view-add-list"]')
        const eleven = await shapeIs(wide, `s.tabs.length === 11 && s.current === s.tabs[10] && s.first !== null && s.busy === null`)
        await waitFor(`${FIT}.left > 0`, 3000)
        const rolled = await evaluate(FIT)
        check('★ 고른 탭이 보이게 굴러간다 — 맨 끝에 만든 뷰 · 본문은 그대로 넘치지 않는다',
          eleven && rolled.left > 0 && rolled.current[0] >= rolled.row[0] - 1 && rolled.current[1] <= rolled.row[1] + 1 && rolled.doc <= 0 && rolled.editor <= 0, JSON.stringify(rolled))
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }

      // ── ⑧ 볼 수만 있는 사람 ──
      const mate = await joinAs(workspaceId, await createUser(`본문 탭 동료 ${stamp}`), 'member')
      await api('POST', `/pages/${page}/access`, { action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'view' })
      try {
        await browseAs(mate.token)
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
        await waitFor(`!!document.querySelector('${BOX(near.id)}')`, 15000)
        await centered(BOX(near.id))
        await up(db)
        await up(near)
        const view = await evaluate(`({ tabs: document.querySelectorAll('${TABS(db.id)}').length, add: !!document.querySelector('.blk-editor [data-testid="db-view-add"]'), menu: !!document.querySelector('.blk-editor [data-testid="db-view-menu"]'), alone: !!document.querySelector('${BOX(near.id)} nav[aria-label="뷰"]') })`)
        await centered(TAB(db.id, back))
        await tap(TAB(db.id, back))
        const picked = await shapeIs(db, `s.current === '${back}' && s.first === '${db.rows[2]}'`)
        // OV-2 — 볼 수만 있어도 "+"(나만 보는 뷰)와 메뉴("내 뷰로 복제")가 선다. 뷰가 하나뿐인 표에는 탭 줄이 없다(그 표에는 "+" 도 없다)
        check('★ 볼 수만 있는 사람 — 탭으로 고를 수 있고 "+" 와 메뉴는 나만 보는 뷰의 것이다 · 뷰가 하나뿐인 표에는 탭 줄이 없다', view.tabs === 5 && view.add && view.menu && !view.alone && picked, JSON.stringify({ view, picked }))
      } finally {
        await browseAs(session)
      }

      // ── ⑨ 데이터베이스 화면의 이름 바꾸기 ──
      const SCREEN_TAB = `[data-testid="db-view-tab"][data-view-id="${back}"]`
      const tabNamed = (name, ms = 8000) => waitFor(`document.querySelector('${SCREEN_TAB}')?.lastChild?.data === ${JSON.stringify(name)}`, ms)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${back}` })
      await waitHydrated('[data-testid="db-view-menu"]')
      const screenMenu = () => clickUntil('[data-testid="db-view-menu"]', `!!document.querySelector('${PANEL}')`)
      await screenMenu()
      const firstItem = await evaluate(`document.querySelector('${PANEL} [role="menuitem"]')?.dataset.testid ?? null`)
      const screenReady = await openRename()
      await composingEnter()
      const composing = { open: await has(NAME), name: (await viewsOf(db)).find((v) => v.id === back)?.name ?? null }
      await send('Input.insertText', { text: '한글 이름' })
      await key('Enter')
      const screenNamed = await tabNamed('한글 이름')
      const onServer = (await viewsOf(db)).find((v) => v.id === back)?.name ?? null
      check('★ 데이터베이스 화면 — 이름 바꾸기가 메뉴의 맨 위 · 조합 중의 Enter 는 저장이 아니고 조합이 끝난 Enter 가 저장한다 · 탭의 글자가 바뀐다',
        firstItem === 'db-view-rename' && screenReady && composing.open && composing.name === '거꾸로' && screenNamed && onServer === '한글 이름' && !(await has(PANEL)), JSON.stringify({ firstItem, screenReady, composing, screenNamed, onServer }))
      await screenMenu()
      await openRename()
      await typeText('버릴 이름')
      await key('Escape')
      const onlyName = await waitFor(`!document.querySelector('${NAME}') && !!document.querySelector('${PANEL}')`, 3000)
      await sleep(400)
      check('★ 데이터베이스 화면 — Esc 는 저장하지 않고 메뉴는 남는다', onlyName && (await tabNamed('한글 이름', 500)) && (await viewsOf(db)).find((v) => v.id === back)?.name === '한글 이름', await textOf(SCREEN_TAB))
      await key('Escape')
    } finally {
      await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: watch })
      for (const page of pages) await api('POST', `/pages/${page}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
