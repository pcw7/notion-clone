import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, HOOK_PORT, key, pressEnter, sectionIf, sectionThrew, saveBody, send, setDark, setSelect, snap, typeText,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('버튼이 실행하기 전에 묻는다 (CQ-1 · F-08-07)')) { try {
    // 버튼 블록에 물음을 만든다(맨 앞에) → 누르면 창 → 취소 · Esc · 바깥 누르기는 아무 행도 만들지 않고 단추로 돌아온다 → 확인하면 행이 선다 ·
    // 버튼 속성의 칸 · 주소 열기(BO-1)는 확인 뒤 새 탭 · 375px · 긴 글. 자기 데이터를 만든다.
    const stamp = Date.now()
    const receiver = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<p>cq-1</p>'))
    await new Promise((r) => receiver.listen(HOOK_PORT, '127.0.0.1', r))
    try {
      const SETTINGS = '[data-testid="button-block-settings"]'
      const DIALOG = '[data-testid="button-confirm"]'
      const db = (await api('POST', '/databases', { name: `받는 표 ${stamp}` })).body.database
      const rowCount = async () => (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows?.length ?? -1
      const line = randomUUID()
      const page = (await api('POST', '/pages', { title: `묻는 버튼 ${stamp}` })).body.page.id
      await saveBody(page, { blocks: [{ id: line, type: 'button', title: [], properties: { label: '보내기' }, format: {}, children: [] }] })
      const BLOCK = `[data-block-id="${line}"] div.blk-button`
      const PRESS = `${BLOCK} .blk-button-press`
      const actionsOf = async () => (await api('GET', `/pages/${page}/buttons/${line}`)).body?.actions ?? []

      const dialogState = () => evaluate(`(() => { const d = document.querySelector('${DIALOG}'); if (!d) return null
        const q = (s) => d.querySelector('[data-testid="' + s + '"]')
        const r = d.getBoundingClientRect()
        return { open: d.open, title: q('button-confirm-title').textContent, text: q('button-confirm-text').innerText,
          ok: q('button-confirm-ok').textContent, cancel: q('button-confirm-cancel').textContent,
          focus: document.activeElement?.getAttribute('data-testid') ?? null,
          inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
          scrolls: q('button-confirm-text').scrollHeight > q('button-confirm-text').clientHeight } })()`)
      const opened = () => waitFor(`!!document.querySelector('${DIALOG}[open]') && document.activeElement?.getAttribute('data-testid') === 'button-confirm-cancel'`, 15000)
      const closed = () => waitFor(`!document.querySelector('${DIALOG}')`, 5000)
      /** 닫힌 뒤 — 결과 글 · 포커스가 누른 단추에 있는가. */
      const after = (press, resultSel) => evaluate(`({ result: document.querySelector('${resultSel}')?.textContent ?? '',
        back: document.activeElement === document.querySelector('${press}') })`)
      const RESULT = `${BLOCK} [data-testid="blk-button-result"]`

      // ① 설정 — 행 추가를 먼저 넣고 "실행 전에 묻기"를 더하면 맨 앞에 선다 · 빈 글은 까닭
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitHydrated(`${BLOCK} [data-testid="blk-button-settings"]`, 15000)
      await clickSelector(`${BLOCK} [data-testid="blk-button-settings"]`)
      await waitFor(`document.querySelector('${SETTINGS} [data-testid="button-block-add-row-action"]')?.disabled === false`, 8000)
      await clickSelector(`${SETTINGS} [data-testid="button-block-add-row-action"]`)
      await waitFor(`[...(document.querySelector('${SETTINGS} [data-testid="button-block-target"]')?.options ?? [])].some((o) => o.value === '${db.dataSourceId}')`, 8000)
      await setSelect(`${SETTINGS} [data-testid="button-block-target"]`, db.dataSourceId)
      await clickSelector(`${SETTINGS} [data-testid="button-block-add-confirm-action"]`)
      await waitFor(`!!document.querySelector('${SETTINGS} [data-testid="button-block-confirm-text"]')`, 8000)
      const order = await evaluate(`({ kinds: [...document.querySelectorAll('${SETTINGS} [data-testid="button-block-action"]')].map((x) => x.dataset.kind),
        again: !!document.querySelector('${SETTINGS} [data-testid="button-block-add-confirm-action"]') })`)
      check('★ 묻기는 맨 앞에 서고 하나뿐이다(더하기 단추가 사라진다)', order.kinds.join() === 'confirm,add' && !order.again, JSON.stringify(order))
      await clickSelector(`${SETTINGS} [data-testid="button-block-save"]`)
      const refused = await waitFor(`(document.querySelector('${SETTINGS} [data-testid="button-block-error"]')?.textContent ?? '').includes('묻는 글을 적으세요')`, 8000)
      const beside = await evaluate(`!!document.querySelector('${SETTINGS} [data-testid="button-block-confirm-text-note"]')`)
      check('★ 빈 글은 저장되지 않고 칸 옆에 까닭이 선다', refused && beside && (await actionsOf()).length === 0, JSON.stringify([refused, beside]))
      await evaluate(`document.querySelector('${SETTINGS} [data-testid="button-block-confirm-text"]').focus()`)
      await typeText('정말 보낼까요?')
      await pressEnter()
      await typeText('되돌릴 수 없습니다.')
      await snap('cq1-editor-light.png')
      await setDark(true)
      await snap('cq1-editor-dark.png')
      await setDark(false)
      await clickSelector(`${SETTINGS} [data-testid="button-block-save"]`)
      await waitFor(`!document.querySelector('${SETTINGS}')`, 8000)
      const saved = await actionsOf()
      check('★ 저장하면 물음이 맨 앞에 — 줄바꿈이 남고 비운 단추 글은 "계속" · "취소"',
        saved.length === 2 && saved[0].type === 'show_confirmation' && saved[0].config.text === '정말 보낼까요?\n되돌릴 수 없습니다.' &&
          saved[0].config.confirmLabel === '계속' && saved[0].config.cancelLabel === '취소',
        JSON.stringify(saved))

      // ② 취소 · Esc · 바깥 누르기 — 아무 행도 생기지 않고 단추로 돌아온다
      const before = await rowCount()
      await waitHydrated(PRESS)
      await clickSelector(PRESS)
      const shown = await opened()
      const state = await dialogState()
      check('★ 누르면 창 — 제목은 버튼 이름 · 글의 줄바꿈 · 처음 포커스는 취소',
        shown && state.open && state.title === '보내기' && state.text === '정말 보낼까요?\n되돌릴 수 없습니다.' && state.focus === 'button-confirm-cancel' && state.inside,
        JSON.stringify(state))
      await snap('cq1-dialog-light.png')
      await setDark(true)
      await snap('cq1-dialog-dark.png')
      await setDark(false)
      await clickSelector('[data-testid="button-confirm-cancel"]')
      const byCancel = { closed: await closed(), ...(await after(PRESS, RESULT)) }
      check('★ 취소 — 창이 닫히고 결과 글도 행도 없다 · 포커스는 누른 단추', byCancel.closed && byCancel.result === '' && byCancel.back && (await rowCount()) === before,
        JSON.stringify(byCancel))

      await pressEnter()
      await opened()
      await key('Escape')
      const byEscape = { closed: await closed(), ...(await after(PRESS, RESULT)) }
      check('★ 키보드로 누르고 Esc — 아무 일도 없다 · 포커스는 누른 단추', byEscape.closed && byEscape.result === '' && byEscape.back && (await rowCount()) === before,
        JSON.stringify(byEscape))

      await pressEnter()
      await opened()
      for (const type of ['mousePressed', 'mouseReleased']) {
        await send('Input.dispatchMouseEvent', { type, x: 8, y: 8, button: 'left', clickCount: 1 })
      }
      const outside = { closed: await closed(), ...(await after(PRESS, RESULT)) }
      check('★ 바깥(가림막) 누르기 — 아무 일도 없다', outside.closed && outside.result === '' && outside.back && (await rowCount()) === before, JSON.stringify(outside))

      // ③ 확인 — 행이 생긴다
      await clickSelector(PRESS)
      await opened()
      await clickSelector('[data-testid="button-confirm-ok"]')
      const done = await waitFor(`document.querySelector('${RESULT}')?.textContent === '완료'`, 15000)
      const byOk = await after(PRESS, RESULT)
      check('★ 확인 — 행이 생기고 "완료" · 포커스는 누른 단추', done && byOk.back && (await rowCount()) === before + 1, JSON.stringify([done, byOk, await rowCount()]))

      // ④ 버튼 속성의 칸 — Enter · 화살표가 표와 섞이지 않는다
      const table = (await api('POST', '/databases', { name: `묻는 표 ${stamp}` })).body.database
      const prop = (await api('POST', `/data-sources/${table.dataSourceId}/properties`, { name: '지급', type: 'button' })).body.property.id
      const row = (await api('POST', `/views/${table.defaultViewId}/rows`, { cells: [] })).body.row.id
      await api('PUT', `/data-sources/${table.dataSourceId}/properties/${prop}/actions`, {
        actions: [{ type: 'show_confirmation', config: { v: 1, text: '지급할까요?', confirmLabel: '지급', cancelLabel: '아니오' } },
          { type: 'add_page_to', config: { v: 1, dataSourceId: db.dataSourceId, cells: [] } }],
      })
      const CELL = `tr[data-row-id="${row}"] [data-testid="db-button-cell"]`
      const CELL_RESULT = `tr[data-row-id="${row}"] [data-testid="db-button-result"]`
      const rowsBefore = await rowCount()
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${table.id}` })
      await waitHydrated(CELL, 15000)
      await clickSelector(CELL)
      await opened()
      const cellState = await dialogState()
      await key('ArrowDown')
      await key('ArrowRight')
      const still = await evaluate(`({ focus: document.activeElement?.getAttribute('data-testid'), open: !!document.querySelector('${DIALOG}[open]') })`)
      await pressEnter()
      const cellCancel = { closed: await closed(), ...(await after(CELL, CELL_RESULT)) }
      check('★ 버튼 칸 — 같은 창(제목 · 단추 글) · 화살표는 창에 머물고 Enter 는 취소 · 아무 일도 없다',
        cellState.title === '지급' && cellState.cancel === '아니오' && cellState.ok === '지급' && still.open && still.focus === 'button-confirm-cancel' &&
          cellCancel.closed && cellCancel.result === '' && cellCancel.back && (await rowCount()) === rowsBefore,
        JSON.stringify([cellState, still, cellCancel]))
      await clickSelector(CELL)
      await opened()
      await clickSelector('[data-testid="button-confirm-ok"]')
      const cellDone = await waitFor(`document.querySelector('${CELL_RESULT}')?.textContent === '완료'`, 15000)
      const cellBack = await waitFor(`document.activeElement === document.querySelector('${CELL}')`, 3000)
      check('★ 버튼 칸 — 확인하면 행이 생기고 포커스가 칸의 단추로', cellDone && cellBack && (await rowCount()) === rowsBefore + 1, JSON.stringify([cellDone, cellBack]))

      // ④-2 갤러리 카드 — 묻는 동안에도 취소한 뒤에도 카드가 열리지 않는다
      const gallery = (await api('POST', `/databases/${table.id}/views`, { type: 'gallery', name: `묻는 카드 ${stamp}` })).body.view.id
      const CARD = '[data-testid="db-gallery-badge"] [data-testid="db-button-cell"]'
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${table.id}?v=${gallery}` })
      await waitHydrated(CARD, 15000)
      const cardUrl = await evaluate('location.href')
      const cardRows = await rowCount()
      await clickSelector(CARD)
      const cardShown = await opened()
      await clickSelector('[data-testid="button-confirm-text"]') // 창 안의 누르기가 카드로 새지 않는다
      await clickSelector('[data-testid="button-confirm-cancel"]')
      const cardClosed = await closed()
      await sleep(300)
      const cardStill = await evaluate(`({ here: location.href === ${JSON.stringify(cardUrl)}, peek: !!document.querySelector('[data-testid="row-peek"]') })`)
      check('★ 갤러리 카드의 버튼 — 물음에서 취소해도 카드가 열리지 않고 아무 일도 없다',
        cardShown && cardClosed && cardStill.here && !cardStill.peek && (await rowCount()) === cardRows, JSON.stringify([cardShown, cardClosed, cardStill]))

      // ④-3 가운데 미리보기의 본문에 있는 버튼 — Tab 은 창 안에서 돌고, Esc 는 창만 닫는다(미리보기는 남는다)
      const inner = randomUUID()
      await saveBody(row, { blocks: [{ id: inner, type: 'button', title: [], properties: { label: '안에서' }, format: {}, children: [] }] })
      await api('PUT', `/pages/${row}/buttons/${inner}`, {
        actions: [{ type: 'show_confirmation', config: { v: 1, text: '안에서 물을까요?' } }, { type: 'add_page_to', config: { v: 1, dataSourceId: db.dataSourceId, cells: [] } }],
      })
      await api('PATCH', `/views/${table.defaultViewId}`, { openPagesIn: 'center_peek' })
      const INNER = `[data-testid="row-peek"] [data-block-id="${inner}"] .blk-button-press`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${table.id}?v=${table.defaultViewId}&peek=${row}` })
      await waitHydrated(INNER, 15000)
      const peekMode = await evaluate(`document.querySelector('[data-testid="row-peek"]')?.dataset.mode`)
      await clickSelector(INNER)
      const innerShown = await opened()
      await key('Tab')
      const tabbed = await evaluate(`document.activeElement?.getAttribute('data-testid')`)
      await key('Escape')
      const innerClosed = await closed()
      await sleep(300)
      const peekStill = await evaluate(`({ peek: !!document.querySelector('[data-testid="row-peek"]'), back: document.activeElement === document.querySelector('${INNER}') })`)
      check('★ 가운데 미리보기 안 — Tab 은 창 안에 머물고 Esc 는 창만 닫는다(미리보기는 남고 포커스는 누른 단추)',
        peekMode === 'center' && innerShown && tabbed === 'button-confirm-ok' && innerClosed && peekStill.peek && peekStill.back && (await rowCount()) === cardRows,
        JSON.stringify([peekMode, innerShown, tabbed, innerClosed, peekStill]))
      // 창이 떠 있는 채 화면을 떠나면 창도 사라진다
      await pressEnter()
      await opened()
      await evaluate(`document.querySelector('[data-testid="peek-close"]').click()`)
      const left = await waitFor(`!document.querySelector('[data-testid="row-peek"]') && !document.querySelector('${DIALOG}')`, 8000)
      check('★ 물음이 떠 있는 채 미리보기가 닫히면 창도 함께 사라진다 — 아무 일도 없다', left && (await rowCount()) === cardRows, String(left))

      // ⑤ 주소 열기와 함께 — 확인 뒤에 새 탭 · 375px 의 긴 글은 창 안에서 구른다
      const ADDRESS = `http://127.0.0.1:${HOOK_PORT}/cq1-${stamp}`
      const long = Array.from({ length: 40 }, (_, i) => `${i + 1}번째 줄`).join('\n')
      await api('PUT', `/pages/${page}/buttons/${line}`, {
        actions: [{ type: 'show_confirmation', config: { v: 1, text: long } }, { type: 'open_page_or_url', config: { v: 1, target: { kind: 'url', url: ADDRESS } } }],
      })
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 700, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitHydrated(PRESS, 15000)
      await clickSelector(PRESS)
      await opened()
      const narrow = await dialogState()
      check('★ 375px — 창이 화면 안에 있고 긴 글은 창 안에서 구른다', narrow.inside && narrow.scrolls, JSON.stringify({ ...narrow, text: undefined }))
      await snap('cq1-dialog-375.png')
      await setDark(true)
      await snap('cq1-dialog-375-dark.png')
      await setDark(false)
      const tabsAt = async () => (await send('Target.getTargets')).targetInfos.filter((x) => x.type === 'page' && x.url === ADDRESS)
      const none = (await tabsAt()).length
      await clickSelector('[data-testid="button-confirm-ok"]')
      let tabs = []
      for (let i = 0; i < 100 && tabs.length === 0; i += 1) {
        tabs = await tabsAt()
        if (tabs.length === 0) await sleep(100)
      }
      check('★ 확인한 뒤에야 주소가 새 탭으로 열린다', none === 0 && tabs.length === 1, JSON.stringify([none, tabs.length]))
      for (const tab of tabs) await send('Target.closeTarget', { targetId: tab.targetId })
      await send('Page.bringToFront')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await setDark(false).catch(() => undefined)
      receiver.closeAllConnections()
      await new Promise((r) => receiver.close(r))
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
