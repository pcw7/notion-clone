import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickSelector, clickUntil, COLLAB_URL, createUser, ctx, databaseRef, evaluate, gap, joinAs, key, MOD, para,
    readBody, saveBody, sectionIf, sectionThrew, send, SHIFT, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('본문 안의 표 — 행을 옆 창으로 (IB-4 · F-04-14 · F-02-20)')) { try {
    // 정본 §3.5 [보강 IB-1] ㉛ ~ ㉝ · §3.6 [보강] 페이지 열기 모드 ⑧. 본문의 표에서 행을 열면 페이지를 떠나지 않고 그 위에 피크가 뜬다 — 본문의 편집기 · 치던 글 ·
    // 고른 탭은 그대로이고, 한 화면에 선 편집기 둘은 단축키 · 접속자 줄 · 코멘트 패널을 섞지 않는다. 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const ALT = 1
    const until = async (read, ok, ms = 10000) => {
      let value = null
      for (let t = 0; t < ms; t += 200) {
        value = await read()
        if (ok(value)) return { ok: true, value }
        await sleep(200)
      }
      return { ok: false, value }
    }
    const inlineDb = async (pageOf, name, titles) => {
      const made = (await api('POST', `/pages/${pageOf}/databases`, { name })).body.database
      const qty = (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
      const props = (await api('GET', `/data-sources/${made.dataSourceId}/properties`)).body.schema.properties
      const db = { id: made.id, view: made.defaultViewId, qty, title: props.find((p) => p.type === 'title').id, rows: {} }
      for (const [i, text] of titles.entries()) {
        const cells = [{ propertyId: db.title, value: { type: 'title', title: [textRun(text)] } }, { propertyId: qty, value: { type: 'number', number: i + 1 } }]
        db.rows[text] = (await api('POST', `/views/${db.view}/rows`, { cells })).body.row.id
      }
      return db
    }
    const OUT = '[data-frame="page"]'
    const PEEK = '[data-testid="row-peek"]'
    const BOX = (db) => `[data-block-id="${db.id}"] .blk-database-preview`
    const ROW = (db, row) => `${BOX(db)} tbody tr[data-row-id="${db.rows[row]}"]`
    const OPEN = (db, row) => `${ROW(db, row)} [data-testid="db-row-open"]`
    const TEXT = (frame, id) => `${frame} .blk-editor [data-block-id="${id}"] .blk`
    /** 지금 화면 — 주소 · 피크(방식 · 행 · 이전 · 다음) · 바깥 본문의 표식 · 굴린 자리 · 고른 탭 · 포커스가 든 여는 단추의 행. */
    const look = () => evaluate(`(() => {
        const peek = document.querySelector('${PEEK}')
        const go = (id) => { const e = peek?.querySelector('[data-testid="' + id + '"]'); return e?.getAttribute('href') ? new URL(e.href).searchParams.get('peek') : null }
        return {
          at: location.pathname + location.search,
          mode: peek?.dataset.mode ?? null,
          row: peek?.querySelector('[data-frame="peek"]')?.dataset.framePage ?? null,
          prev: go('peek-prev'), next: go('peek-next'),
          kept: document.querySelector('${OUT} .ProseMirror')?.__kept === true && document.querySelector('${BOX(near)} table')?.__kept === true,
          y: Math.round(scrollY),
          tab: document.querySelector('${BOX(near)} [data-testid="db-view-tab"][aria-current]')?.dataset.viewId ?? null,
          focus: document.activeElement?.dataset?.testid === 'db-row-open' ? document.activeElement.closest('tr').dataset.rowId : null,
          live: document.querySelector('[data-live]')?.closest('[data-block-id]')?.dataset.blockId ?? null,
        }
      })()`)
    /** 그 이름의 부품이 어느 틀(바깥 page · 피크 peek)에 서 있나. */
    const framesOf = (selector) => evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.closest('[data-frame]')?.dataset.frame ?? null).join()`)
    const tableUp = (db, n, ms = 20000) => waitFor(`document.querySelector('${BOX(db)}')?.dataset.state === 'ready' && document.querySelectorAll('${BOX(db)} tbody tr[data-row-id]').length === ${n}`, ms)
    const openAt = async (url, db, n) => {
      await send('Page.navigate', { url: `${BASE}${url}` })
      await waitFor(`document.querySelector('${OUT} .blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitFor(`!!document.querySelector('${BOX(db)}')`, 15000)
      await evaluate(`document.querySelector('${BOX(db)}').scrollIntoView({ block: 'center' })`)
      return tableUp(db, n)
    }
    const peekUp = (rowId, ms = 15000) => waitFor(`!!document.querySelector('${PEEK} [data-frame-page="${rowId}"]') && document.querySelector('${PEEK} .blk-editor')?.getAttribute('contenteditable') === 'true'`, ms)
    const peekGone = (ms = 10000) => waitFor(`!document.querySelector('${PEEK}')`, ms)
    const openRow = async (db, row) => {
      await clickSelector(OPEN(db, row))
      return peekUp(db.rows[row])
    }
    const closePeek = async () => {
      await clickSelector(`${PEEK} [data-testid="peek-close"]`)
      return peekGone()
    }
    /** 저장된 본문의 글 — 블록마다 한 줄. */
    const savedText = async (id) => (await readBody(id)).doc.blocks.map((b) => (b.title ?? []).map((t) => t.text?.content ?? '').join('')).join(' | ')

    const page = (await api('POST', '/pages', { title: `피크 본문 ${stamp}`, privateTop: true })).body.page.id
    // 위의 표가 함께 보인다 — 아무도 누르지 않으면 이 표가 켜진다(맨 위)
    const above = await inlineDb(page, '위의 표', ['위 1'])
    const near = await inlineDb(page, '가까운 표', ['가 1', '가 2', '가 3', '가 4', '가 5'])
    const second = (await api('POST', `/databases/${near.id}/views`, { type: 'table', name: '둘째' })).body.view.id
    const inner = await inlineDb(near.rows['가 2'], '속 표', ['속 1', '속 2'])
    const first = para('바깥 글')
    const deep = para('안쪽 글')
    await saveBody(page, { blocks: [first, ...gap(4, '앞'), databaseRef(above), databaseRef(near), ...gap(30, '뒤')] })
    await saveBody(near.rows['가 2'], { blocks: [deep, databaseRef(inner)] })
    const { loadDocState } = await import(new URL('../../../src/lib/collab/doc-store.ts', import.meta.url).href)
    const { textRangeAnchor } = await import(new URL('../../../src/lib/comment/anchor.ts', import.meta.url).href)
    const anchor = textRangeAnchor((await loadDocState(ctx, page)).value.ydoc, first.id, 0, 2)
    await api('POST', `/pages/${page}/discussions`, { action: 'open', blockId: first.id, anchor, richText: [textRun('바깥 코멘트')] })
    const here = `/w/${workspaceId}/${page}`
    const mate = await joinAs(workspaceId, await createUser(`피크 동료 ${stamp}`), 'member')
    let provider = null
    try {
      // 옆 보기는 오른쪽 720px 를 덮는다 — 뒤의 본문도 함께 누르려면 넓은 창이어야 한다
      await send('Emulation.setDeviceMetricsOverride', { width: 1900, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── ① 열기 — 본문은 그대로 ──
      const up = await openAt(here, near, 5)
      await clickUntil(`${BOX(near)} [data-testid="db-view-tab"][data-view-id="${second}"]`, `document.querySelector('${BOX(near)} [data-testid="db-view-tab"][aria-current]')?.dataset.viewId === '${second}' && !document.querySelector('${BOX(near)} [aria-busy]')`)
      await clickSelector(TEXT(OUT, first.id))
      await key('End')
      await typeText(' 치던 글')
      await evaluate(`document.querySelector('${OPEN(near, '가 2')}').scrollIntoView({ block: 'center' })`)
      await evaluate(`(() => { document.querySelector('${OUT} .ProseMirror').__kept = true; document.querySelector('${BOX(near)} table').__kept = true })()`)
      const streams = e2e.cdp.openStreams()
      const before = await look()
      const opened = await openRow(near, '가 2')
      const side = await look()
      const typed = () => evaluate(`document.querySelector('${OUT} [data-block-id="${first.id}"]')?.textContent.includes('바깥 글 치던 글') === true`)
      check('★ 본문의 표에서 행을 열면 주소에 peek 이 실리고 옆에 뜬다 — 본문의 편집기 · 표는 같은 DOM · 치던 글 · 굴린 자리 · 고른 탭이 그대로다',
        up && opened && side.at === `${here}?peek=${near.rows['가 2']}` && side.mode === 'side' && side.kept && side.y === before.y && side.y > 0 && side.tab === second && (await typed()),
        JSON.stringify({ up, opened, before, side }))
      await evaluate('history.back()')
      const backed = await peekGone()
      const after = await until(look, (s) => s.focus === near.rows['가 2'], 3000)
      check('★ 뒤로 가기로 닫힌다 — 본문은 그대로이고 포커스는 그 행의 여는 단추로',
        backed && after.ok && after.value.at === here && after.value.kept && after.value.y === before.y && (await typed()), JSON.stringify({ backed, after: after.value }))

      // ── ② 값의 왕복 ──
      await openRow(near, '가 2')
      await waitHydrated(`${PEEK} [data-testid="row-title"]`)
      await evaluate(`(() => { const i = document.querySelector('${PEEK} [data-testid="row-title"]'); i.focus(); i.select() })()`)
      await typeText('가 둘')
      await key('Enter')
      const qtyCell = `${PEEK} [data-testid="row-properties"] td[data-property-id="${near.qty}"]`
      await clickUntil(qtyCell, `document.querySelector('${qtyCell}')?.contains(document.activeElement) === true`)
      await key('Enter')
      await waitFor(`!!document.querySelector('${qtyCell} input')`, 3000)
      await evaluate(`document.querySelector('${qtyCell} input')?.select()`)
      await typeText('77')
      await key('Enter')
      const came = await waitFor(`(() => { const r = document.querySelector('${ROW(near, '가 2')}'); return !!r && r.textContent.includes('가 둘') && r.textContent.includes('77') })()`, 10000)
      const streamsOpen = e2e.cdp.openStreams()
      check('★ 피크에서 고친 제목 · 속성이 뒤의 본문 표에 선다 — 표는 새로 서지 않고 · 구독은 피크의 속성 묶음 것 하나만 는다',
        came && (await look()).kept && streamsOpen === streams + 1, JSON.stringify({ came, streams, streamsOpen, row: await evaluate(`document.querySelector('${ROW(near, '가 2')}')?.textContent ?? null`) }))
      await clickSelector(TEXT(PEEK, deep.id))
      await key('End')
      await typeText(' 옆에서 친 글')
      const rowText = await until(() => savedText(near.rows['가 2']), (text) => text.includes('안쪽 글 옆에서 친 글'))
      const pageText = await until(() => savedText(page), (text) => text.includes('바깥 글 치던 글'))
      check('★ 피크의 본문에 친 글은 그 행에만 저장된다 — 바깥 본문에 섞이지 않는다',
        rowText.ok && pageText.ok && !pageText.value.includes('옆에서') && !rowText.value.includes('치던 글'), JSON.stringify({ row: rowText.value, page: pageText.value.slice(0, 80) }))

      // ── ③ 편집기 둘이 함께 듣던 것 ──
      const FIND = '[data-testid="find-bar"]'
      /** 그 부품의 왼쪽 · 오른쪽 끝이 다른 것에 덮이지 않았나. */
      const uncovered = (selector) => evaluate(`(() => {
          const e = document.querySelector(${JSON.stringify(selector)})
          const r = e?.getBoundingClientRect()
          return !!r && [r.left + 4, r.right - 4].every((x) => e.contains(document.elementFromPoint(x, r.top + r.height / 2)))
        })()`)
      const find = async () => {
        await key('f', MOD)
        await waitFor(`!!document.querySelector('${FIND}')`, 3000)
        const where = `${await framesOf(FIND)}${(await uncovered(FIND)) ? '' : ' 가려짐'}`
        await clickSelector(`${FIND} [data-testid="find-close"]`)
        await waitFor(`!document.querySelector('${FIND}')`, 3000)
        return where
      }
      const finds = { peek: await find() }
      await clickSelector(TEXT(OUT, first.id))
      finds.outer = await find()
      await closePeek()
      await openRow(near, '가 2')
      const left = await evaluate(`document.activeElement?.closest('${ROW(near, '가 2')}') !== null`)
      finds.justOpened = await find()
      check('★ Ctrl+F 는 찾기 줄을 하나만 연다 — 포커스가 든 본문(바깥 것은 피크에 가려지지 않는다) · 막 열었으면(포커스가 표의 그 행에 남아 있다) 피크',
        finds.peek === 'peek' && finds.outer === 'page' && left && finds.justOpened === 'peek', JSON.stringify({ finds, left }))
      await clickSelector(TEXT(PEEK, deep.id))
      await key('s', MOD | SHIFT | ALT)
      await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 3000)
      const pills = await framesOf('[data-testid="suggestion-mode-pill"]')
      await key('s', MOD | SHIFT | ALT)
      check('제안 모드 단축키도 하나만 켠다 — 포커스가 든 피크', pills === 'peek' && (await waitFor(`!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 3000)), pills)
      await clickSelector(`${OUT} .blk-comment`)
      await waitFor(`!!document.querySelector('[role="dialog"][aria-label="코멘트"]')`, 5000)
      const panels = await framesOf('[role="dialog"][aria-label="코멘트"]')
      const panelSeen = await uncovered('[role="dialog"][aria-label="코멘트"]')
      // 바깥 머리의 단추는 피크가 덮는다 — 화면에서 누르면 피크가 눌린다
      await evaluate(`document.querySelector('${OUT} [data-testid="comment-panel-toggle"]').click()`)
      check('바깥 본문의 코멘트를 누르면 바깥의 코멘트 패널만 열린다 — 피크에 가려지지 않는다', panels === 'page' && panelSeen, JSON.stringify({ panels, panelSeen }))

      const { HocuspocusProvider } = await import('@hocuspocus/provider')
      const Y = await import('yjs')
      const { collabDocumentName } = await import(new URL('../../../src/lib/collab/collab-protocol.ts', import.meta.url).href)
      await api('POST', `/pages/${page}/access`, { action: 'grant', principal: { type: 'user', id: mate.userId }, level: 'edit' })
      class HeaderSocket extends WebSocket {
        constructor(address) {
          super(address, { headers: { cookie: `nc_session=${mate.token}`, origin: BASE } })
        }
      }
      // 피크의 행에 들어온 사람 — 바깥 머리(문서에서 먼저 나온다)에 서면 안 된다
      provider = new HocuspocusProvider({ url: COLLAB_URL, name: collabDocumentName(workspaceId, near.rows['가 2']), document: new Y.Doc(), WebSocketPolyfill: HeaderSocket })
      for (let i = 0; i < 100 && !provider.isSynced; i += 1) await sleep(100)
      provider.awareness.setLocalState({ user: { user_id: mate.userId, name: '' }, cursor: { block_id: deep.id }, block_selection: [], mode: 'edit', ts: Date.now() })
      const AVATAR = `[data-testid="presence-avatar"][data-user-id="${mate.userId}"]`
      await waitFor(`!!document.querySelector('${AVATAR}')`, 10000)
      const avatars = await framesOf(AVATAR)
      const doubled = await evaluate(`(() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return ids.filter((id, i) => ids.indexOf(id) !== i).join() })()`)
      check('★ 접속자 줄은 머리마다 제 페이지의 것 하나 — 피크의 행에 들어온 사람은 피크의 머리에만 서고 · 겹치는 id 도 없다',
        avatars === 'peek' && (await framesOf('[data-testid="presence-slot"]')) === 'page,peek' && doubled === '', JSON.stringify({ avatars, doubled }))
      provider.destroy()
      provider = null

      // ── ④ 이전 · 다음 · 닫기 ──
      const names = Object.fromEntries(Object.entries(near.rows).map(([text, id]) => [id, text]))
      const mid = await look()
      await clickSelector(`${PEEK} [data-testid="peek-next"]`)
      await peekUp(near.rows['가 3'])
      await closePeek()
      const moved = await until(look, (s) => s.focus === near.rows['가 3'], 3000)
      check('★ 이전 · 다음은 본문의 표가 보여 주는 차례 — 다음으로 옮겨 갔다 닫으면 포커스는 보던 행의 여는 단추로',
        names[mid.prev] === '가 1' && names[mid.next] === '가 3' && moved.ok, JSON.stringify({ prev: names[mid.prev], next: names[mid.next], focus: names[moved.value.focus] }))
      await openRow(near, '가 3')
      await key('Escape')
      const escaped = await peekGone()
      const chosen = await evaluate(`document.querySelector('[data-block-id="${near.id}"]')?.classList.contains('blk-selected') === true`)
      await openRow(near, '가 2')
      await clickSelector(TEXT(PEEK, deep.id))
      await key('Escape')
      await sleep(500)
      const stays = (await look()).mode
      check('★ 막 연 자리에서 Esc 는 피크를 닫는다(표를 나가 블록을 고르지 않는다) · 피크의 본문에서 Esc 는 편집기의 것이다',
        escaped && !chosen && stays === 'side', JSON.stringify({ escaped, chosen, stays }))

      // ── ⑤ 되돌아갈 때 — 그사이 다른 곳에서 고친 제목 · 닫은 뒤의 굴린 자리 ──
      const renamed = `고친 본문 ${stamp}`
      await closePeek()
      // 다른 곳에서(남이 · 다른 탭에서) 고쳤다 — 이 탭은 피크를 여는 렌더에서야 새 제목을 받는다
      await api('PATCH', `/pages/${page}`, { title: renamed })
      await openRow(near, '가 2')
      const settled = await waitFor(`document.title.includes('${renamed}')`, 10000)
      await evaluate('history.back()')
      await peekGone()
      await sleep(500)
      const named = await evaluate(`({ tab: document.title, input: document.querySelector('${OUT} [aria-label="페이지 제목"]').value })`)
      check('★ 피크를 열며 새로 받은 바깥의 제목은 뒤로 가기로 닫아도 남는다(라우터가 받아 둔 옛 렌더로 돌아가지 않는다)',
        settled && named.input === renamed && named.tab.includes(renamed) && (await look()).kept, JSON.stringify({ settled, named }))
      await openRow(near, '가 1')
      await closePeek()
      await evaluate('window.scrollTo(0, 600)')
      await sleep(300)
      await evaluate(`document.querySelector('[data-testid="page-topbar"] nav[aria-label="상위 경로"] a[href="/w/${workspaceId}"]')?.click()`)
      const gone = await waitFor(`location.pathname === '/w/${workspaceId}'`, 10000)
      await waitHydrated('section[aria-label="최근"]', 15000)
      await evaluate('history.back()')
      const restored = await until(() => evaluate(`location.pathname === '${here}' ? Math.round(scrollY) : null`), (y) => y !== null && Math.abs(y - 600) <= 2)
      check('피크를 닫은 뒤 굴린 자리도 다른 화면에 갔다 되돌아오면 그대로다', gone && restored.ok, JSON.stringify({ gone, y: restored.value }))

      // ── ⑥ 열기 방식 ── 도구줄에서 바꾸면 다음 열기부터
      await openAt(here, near, 5)
      await clickUntil(`${BOX(near)} [data-testid="inline-db-tools"]`, `!!document.querySelector('${BOX(near)} [data-testid="db-open-mode-button"]')`)
      const setMode = async (mode) => {
        await clickUntil(`${BOX(near)} [data-testid="db-open-mode-button"]`, `!!document.querySelector('[data-testid="db-open-mode-select"]')`)
        await evaluate(`(() => { const s = document.querySelector('[data-testid="db-open-mode-select"]'); s.value = '${mode}'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      }
      const hrefOf = (row) => evaluate(`document.querySelector('${OPEN(near, row)}')?.getAttribute('href') ?? null`)
      await setMode('center_peek')
      const centerHref = await until(() => hrefOf('가 2'), (href) => href?.includes('pm=center') === true)
      await openRow(near, '가 2')
      const center = await look()
      const modal = await evaluate(`document.querySelector('${PEEK}')?.getAttribute('aria-modal')`)
      const centerFind = await find()
      await closePeek()
      const centerFocus = await until(look, (s) => s.focus === near.rows['가 2'], 3000)
      check('★ 도구줄에서 가운데 보기로 바꾸면 다음 열기부터 가운데로 뜬다 — 주소에 방식이 실리고 · Ctrl+F 는 피크 · 닫으면 여는 단추로',
        centerHref.ok && center.mode === 'center' && center.at.includes('pm=center') && modal === 'true' && centerFind === 'peek' && centerFocus.ok, JSON.stringify({ href: centerHref.value, center, modal, centerFind }))
      await setMode('full_page')
      const fullHref = await until(() => hrefOf('가 3'), (href) => href === `/w/${workspaceId}/${near.rows['가 3']}`)
      await clickSelector(OPEN(near, '가 3'))
      const full = await waitFor(`location.pathname === '/w/${workspaceId}/${near.rows['가 3']}' && location.search === ''`, 15000)
      check('전체 페이지로 바꾸면 행 화면으로 간다', fullHref.ok && full, JSON.stringify({ href: fullHref.value, at: await evaluate('location.pathname') }))
      await api('PATCH', `/views/${near.view}`, { openPagesIn: 'side_peek' })

      // ── ⑦ 주소로 바로 ──
      const direct = await openAt(`${here}?peek=${near.rows['가 5']}`, near, 5)
      await peekUp(near.rows['가 5'])
      const aboveUp = await tableUp(above, 1)
      const lit = await until(look, (s) => s.prev !== null && s.live === near.id, 5000)
      await sleep(600)
      const still = (await look()).live === near.id
      const streamsDirect = e2e.cdp.openStreams()
      check('★ 피크 주소로 바로 열어도 같은 화면 — 표가 서면 이전 행이 켜지고(끝 행이라 다음은 없다) 그 행의 표가 구독한다(맨 위의 표가 아니다)',
        direct && aboveUp && lit.ok && still && names[lit.value.prev] === '가 4' && lit.value.next === null && streamsDirect === streams + 1, JSON.stringify({ direct, aboveUp, still, lit: lit.value, near: near.id, streams, streamsDirect }))
      const answers = {}
      const hidden = (await api('POST', '/pages', { title: `남의 쪽 ${stamp}`, privateTop: true }, { ...authed, cookie: `nc_session=${mate.token}` })).body.page.id
      for (const [name, value] of [['missing', randomUUID()], ['hidden', hidden], ['self', page], ['junk', 'x']]) {
        await openAt(`${here}?peek=${value}`, near, 5)
        answers[name] = await evaluate(`(() => { const p = document.querySelector('${PEEK}'); return p === null ? 'none' : p.querySelector('[data-testid="peek-missing"]') ? 'missing' : p.querySelector('[data-testid="no-access"]') ? 'no-access' : 'open' })()`)
      }
      check('★ 없는 행 · 볼 수 없는 행은 창 안에서 안내하고 · 페이지 자신 · id 가 아닌 주소는 무시한다',
        answers.missing === 'missing' && answers.hidden === 'no-access' && answers.self === 'none' && answers.junk === 'none', JSON.stringify(answers))

      // ── ⑧ 피크 안의 표 · 행 페이지의 본문 ──
      await openAt(`${here}?peek=${near.rows['가 2']}`, near, 5)
      await evaluate(`document.querySelector('${PEEK} ${BOX(inner)}')?.scrollIntoView({ block: 'center' })`)
      await tableUp(inner, 2)
      const innerHref = await evaluate(`document.querySelector('${OPEN(inner, '속 1')}')?.getAttribute('href') ?? null`)
      await clickSelector(OPEN(inner, '속 1'))
      const toRow = await waitFor(`location.pathname === '/w/${workspaceId}/${inner.rows['속 1']}' && !document.querySelector('${PEEK}')`, 15000)
      check('★ 피크 안의 본문에 있는 표의 행은 행 화면으로 간다 — 피크 위에 피크를 쌓지 않는다', toRow && innerHref === `/w/${workspaceId}/${inner.rows['속 1']}`, JSON.stringify({ innerHref, toRow }))
      const rowUrl = `/w/${workspaceId}/${near.rows['가 2']}`
      await openAt(rowUrl, inner, 2)
      await clickSelector(OPEN(inner, '속 1'))
      const onRow = await peekUp(inner.rows['속 1'])
      const rowSide = await evaluate(`({ at: location.pathname + location.search, props: document.querySelectorAll('[data-testid="row-properties"]').length })`)
      check('행 페이지의 본문에서도 옆에 뜬다', onRow && rowSide.at === `${rowUrl}?peek=${inner.rows['속 1']}` && rowSide.props === 2, JSON.stringify({ onRow, rowSide }))

      // ── ⑨ 좁은 폭 ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await openAt(`${here}?peek=${near.rows['가 1']}`, near, 5)
      await peekUp(near.rows['가 1'])
      const narrow = await evaluate(`(() => {
          const r = document.querySelector('${PEEK}').getBoundingClientRect()
          const c = document.querySelector('${PEEK} [data-testid="peek-close"]').getBoundingClientRect()
          // 창의 세로 막대(데스크톱 모양)는 화면에서 뺀다
          return { over: r.left <= 0 && r.top <= 0 && r.right >= document.documentElement.clientWidth && r.bottom >= innerHeight, close: c.left >= 0 && c.right <= r.right && c.top >= 0 && c.bottom <= innerHeight, wide: document.documentElement.scrollWidth > innerWidth }
        })()`)
      const bare = (await uncovered(`${PEEK} [data-testid="peek-prev"]`)) && (await uncovered(`${PEEK} [data-testid="peek-close"]`))
      const shut = await closePeek()
      check('★ 390px — 피크가 화면을 덮고 · 닫기가 화면 안에 있어 닫힌다 · 사이드바 단추가 머리의 단추를 덮지 않는다', narrow.over && narrow.close && !narrow.wide && bare && shut, JSON.stringify({ narrow, bare, shut }))
      await send('Emulation.setDeviceMetricsOverride', { width: 1900, height: 900, deviceScaleFactor: 1, mobile: false })

      // ── ⑩ 피크에서 휴지통으로 ──
      await openAt(`${here}?peek=${near.rows['가 5']}`, near, 5)
      await peekUp(near.rows['가 5'])
      await waitHydrated(`${PEEK} [data-testid="page-menu"]`)
      await clickSelector(`${PEEK} [data-testid="page-delete"]`)
      const trashed = await waitFor(`location.pathname + location.search === '${here}' && !document.querySelector('${PEEK}')`, 10000)
      const dropped = await tableUp(near, 4, 10000)
      check('피크에서 휴지통으로 보내면 창만 닫히고 그 본문에 남는다 — 표에서도 빠진다', trashed && dropped, JSON.stringify({ trashed, dropped, look: await look() }))
    } finally {
      provider?.destroy()
      await send('Emulation.clearDeviceMetricsOverride')
      await api('POST', `/pages/${page}/trash`, {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
