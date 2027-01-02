import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, createUser, evaluate, fakeAi, failPaused, fulfillPaused, joinAs, json, key, move, pausedCount,
    releasePaused, resolveSessionContext, savePageBody, sectionIf, sectionThrew, send, session, setDark, snap, textRun, typeText, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('작은 결함 여덟 (FX-41)')) { try {
    // 표의 다시 읽기 재시도 · 떠 있는 목차의 Esc · "행 페이지 레이아웃"의 다시 묻기와 말 · 자리가 없어 뺀 붙인 페이지 · 테마를 바꾼 층의 색 ·
    // 375px 의 상단 바. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const viewport = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const block = (type, text = '') => ({ id: randomUUID(), type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    const boss = await joinAs(workspaceId, await createUser(`여덟의 사람 ${stamp}`), 'member')
    const bossResolved = await resolveSessionContext(boss.token, workspaceId)
    if (!bossResolved.ok) throw new Error(`세션을 풀지 못했다: ${bossResolved.reason}`)
    const open = async (path, ready) => {
      await send('Page.navigate', { url: `${BASE}${path}` })
      return (await waitFor(`location.pathname === ${JSON.stringify(path.split('?')[0])} && !!document.querySelector('${ready}')`, 15000)) && waitHydrated(ready, 15000)
    }
    const makeDb = async (name, properties = []) => {
      const db = (await api('POST', '/databases', { name: `${name}${stamp}`, privateTop: true })).body.database
      const ids = []
      for (const p of properties) ids.push((await api('POST', `/data-sources/${db.dataSourceId}/properties`, p)).body.property.id)
      const titleId = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const addRow = async (title, cells = []) => (await api('POST', `/views/${db.defaultViewId}/rows`, {
        cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }, ...cells],
      })).body.row.id
      return { db, ids, titleId, addRow }
    }
    const MENU = '[data-testid="page-menu"]'
    const LIST = '[data-testid="page-menu-list"]'
    const ITEM = '[data-testid="db-row-layout"]'
    const openMenu = async () => {
      for (let i = 0; i < 5; i += 1) {
        if (await evaluate(`document.querySelector('${LIST}')?.hidden === false`)) return true
        await clickSelector(MENU)
        if (await waitFor(`document.querySelector('${LIST}')?.hidden === false`, 1500)) return true
      }
      return false
    }
    const waitPaused = async (ms = 8000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (pausedCount() > 0) return true
      return false
    }

    try {
      await viewport(1280, 900)

      // ── ① 표의 다시 읽기 — 실패하면 다시 묻는다 ──
      const table = await makeDb('다시 읽기 ')
      const first = await table.addRow('처음 이름')
      const view = table.db.defaultViewId
      const titleShown = (text) => `document.querySelector('[data-testid="db-table"] tr[data-row-id="${first}"]')?.textContent.includes('${text}') === true`
      const syncSum = `(() => { const s = document.querySelector('[data-sync]')?.dataset.sync; return s ?? null })()`
      check('전제 — 표가 선다', (await open(`/w/${workspaceId}/db/${table.db.id}`, '[data-testid="db-table"]')) && (await waitFor(titleShown('처음 이름'), 10000)), String(await evaluate(syncSum)))
      await sleep(1500)
      await send('Network.setBypassServiceWorker', { bypass: true })
      const patterns = [
        { urlPattern: '*/changes/delta*', requestStage: 'Request' },
        { urlPattern: `*/views/${view}/rows*`, requestStage: 'Request' },
      ]
      const rename = (text) => api('PATCH', `/rows/${first}`, { cells: [{ propertyId: table.titleId, value: { type: 'title', title: [textRun(text)] } }] })
      try {
        await send('Fetch.enable', { patterns })
        await rename('둘째 이름')
        const delta = await waitPaused()
        await failPaused()
        const rows = await waitPaused()
        await failPaused()
        await send('Fetch.disable')
        const stale = await evaluate(titleShown('처음 이름'))
        check('★ ① 읽기가 끊기면 다시 묻는다 — 신호 없이 몇 초 안에 새 값', delta && rows && stale && (await waitFor(titleShown('둘째 이름'), 6000)),
          JSON.stringify({ delta, rows, stale }))

        await sleep(1500)
        await send('Fetch.enable', { patterns })
        await rename('셋째 이름')
        await waitPaused()
        await failPaused()
        const asked = await waitPaused()
        await fulfillPaused(404, { error: 'not_found' })
        await sleep(2500)
        const again = pausedCount()
        check('★ ① 4xx 는 다시 묻지 않는다', asked && again === 0, JSON.stringify({ asked, again }))
      } finally {
        await releasePaused()
        await send('Fetch.disable').catch(() => undefined)
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      }

      // ── ② 떠 있는 목차 — 마우스로 열고 Esc ──
      const headings = [block('heading_1', '첫째 제목'), block('paragraph', '글'), block('heading_1', '둘째 제목')]
      const page = (await api('POST', '/pages', { title: `목차 ${stamp}` })).body.page.id
      const saved = await savePageBody(bossResolved.context, page, { blocks: headings })
      if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
      const NAV = '[data-testid="floating-outline"]'
      const isOpen = `document.querySelector('${NAV}')?.hasAttribute('data-open') === true`
      const hover = async () => {
        const at = await evaluate(`(() => { const r = document.querySelector('${NAV} .toc-float-lines').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })()`)
        await move(at.x, at.y)
        await move(at.x, at.y + 1)
      }
      check('전제 — 떠 있는 목차가 선다', await open(`/w/${workspaceId}/${page}`, NAV))
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 15000)
      await sleep(500)
      await clickSelector(`[data-block-id="${headings[1].id}"] > *:first-child`)
      const focusNow = () => evaluate(`document.activeElement?.className ?? ''`)
      const before = await focusNow()
      await hover()
      const opened = await waitFor(isOpen, 3000)
      await snap('fx-41-outline-open.png')
      await key('Escape')
      const closed = await waitFor(`!(${isOpen})`, 2000)
      const selected = await evaluate(`document.querySelectorAll('.blk-selected').length`)
      check('★ ② 마우스로 연 목차가 Esc 로 닫힌다 — 편집기는 Esc 를 받지 않는다 · 포커스 그대로',
        opened && closed && selected === 0 && (await focusNow()) === before, JSON.stringify({ opened, closed, selected, before, after: await focusNow() }))
      await snap('fx-41-outline-closed.png')
      await sleep(400)
      check('★ ② 마우스가 위에 있어도 다시 열리지 않는다', !(await evaluate(isOpen)))
      await move(5, 300)
      await hover()
      const reopened = await waitFor(isOpen, 3000)
      // 위에 뜬 것이 먼저다 — "···" 메뉴는 마우스를 옮기지 않고 연다
      await evaluate(`document.querySelector('${MENU}').click()`)
      await waitFor(`document.querySelector('${LIST}')?.hidden === false`, 3000)
      const both = await evaluate(isOpen)
      await key('Escape')
      const menuClosed = await waitFor(`document.querySelector('${LIST}').hidden`, 2000)
      const outlineKept = await evaluate(isOpen)
      check('★ ② 나갔다 들어오면 열리고 · 메뉴가 떠 있으면 Esc 는 메뉴 것', reopened && both && menuClosed && outlineKept, JSON.stringify({ reopened, both, menuClosed, outlineKept }))
      await move(5, 300)

      // ── ③ ④ "행 페이지 레이아웃" — 메뉴를 열 때 다시 묻는다 ──
      const fresh = await makeDb('빈 표 ', [{ name: '수량', type: 'number' }])
      await open(`/w/${workspaceId}/db/${fresh.db.id}`, MENU)
      await openMenu()
      const disabled = await evaluate(`document.querySelector('${ITEM}').disabled === true`)
      await key('Escape')
      await waitFor(`document.querySelector('${LIST}').hidden`, 3000)
      const made = await fresh.addRow('첫 행')
      await openMenu()
      check('★ ③ 행을 만든 뒤 메뉴를 열면 새로고침 없이 켜진다', disabled && (await waitFor(`document.querySelector('${ITEM}')?.getAttribute('href') === '/w/${workspaceId}/${made}?layout=edit'`, 5000)),
        JSON.stringify({ disabled }))
      await key('Escape')

      const dated = await makeDb('달력 ', [{ name: '날짜', type: 'date' }])
      const calendar = (await api('POST', `/databases/${dated.db.id}/views`, { type: 'calendar' })).body.view.id
      const calendarPath = `/w/${workspaceId}/db/${dated.db.id}?v=${calendar}`
      await open(calendarPath, MENU)
      await openMenu()
      const emptyReason = await evaluate(`document.getElementById('db-row-layout-reason')?.textContent ?? null`)
      check('★ ④ 달력에 보이는 행이 없으면 범위를 말한다', emptyReason === '지금 보이는 범위에 행이 없습니다 — 행이 보이는 곳에서 열 수 있습니다', String(emptyReason))
      await key('Escape')
      const far = await dated.addRow('먼 행', [{ propertyId: dated.ids[0], value: { type: 'date', date: { start: '2001-02-03' } } }])
      await open(calendarPath, MENU)
      await openMenu()
      check('★ ④ 다른 달에만 행이 있어도 켜진다', await waitFor(`document.querySelector('${ITEM}')?.getAttribute('href') === '/w/${workspaceId}/${far}?layout=edit'`, 5000))
      await key('Escape')

      // ── ⑥ 테마를 바꿔도 열린 층의 색이 따라간다 ──
      const today = new Date()
      const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-15`
      for (let i = 0; i < 6; i += 1) await dated.addRow(`겹친 행 ${i}`, [{ propertyId: dated.ids[0], value: { type: 'date', date: { start: iso } } }])
      const layerColors = (inside) => evaluate(`(() => { const el = document.querySelector('[data-anchored-layer] ${inside}')
          return el === null ? null : { color: getComputedStyle(el).color, body: getComputedStyle(document.body).color } })()`)
      const themed = async (inside, name) => {
        const light = await layerColors(inside)
        await setDark(true)
        await sleep(400)
        const dark = await layerColors(inside)
        await snap(`fx-41-theme-${name}.png`)
        await setDark(false)
        await sleep(400)
        const back = await layerColors(inside)
        check(`★ ⑥ ${name} — 열어 둔 채 테마를 바꾸면 글자색이 따라간다`,
          !!light && !!dark && !!back && light.color === light.body && dark.color === dark.body && dark.color !== light.color && back.color === light.color,
          JSON.stringify({ light, dark, back }))
      }
      await open(calendarPath, '[data-testid="db-cal-more"]')
      await clickSelector('[data-testid="db-cal-more"]')
      await waitFor(`!!document.querySelector('[data-testid="db-cal-day-list"]')`, 5000)
      await themed('[data-testid="db-cal-day-item"]', '달력의 +N 목록')

      const files = await makeDb('파일 ', [{ name: '첨부', type: 'files' }])
      const fileRow = await files.addRow('행', [{ propertyId: files.ids[0], value: { type: 'files', files: [{ name: '링크 파일', url: 'https://example.com/a.png' }] } }])
      await open(`/w/${workspaceId}/db/${files.db.id}`, '[data-testid="db-table"]')
      for (let i = 0; i < 4 && !(await evaluate(`!!document.querySelector('[data-testid="db-files-editor"]')`)); i += 1) {
        await clickSelector(`tr[data-row-id="${fileRow}"] td:nth-child(2)`)
        await waitFor(`!!document.querySelector('[data-testid="db-files-editor"]')`, 2000)
      }
      await themed('[data-testid="db-files-current"] li > span.truncate', '파일 칸의 편집 층')

      // ── ⑧ 375px 의 상단 바 ──
      const parent = (await api('POST', '/pages', { title: `아주 긴 이름의 윗 페이지 — 분기 계획 회의록 모음 ${stamp}` })).body.page.id
      const middle = (await api('POST', '/pages', { title: `가운데 폴더의 긴 이름 ${stamp}`, parentPageId: parent })).body.page.id
      const leaf = (await api('POST', '/pages', { title: `지금 보는 페이지의 긴 제목 ${stamp}`, parentPageId: middle })).body.page.id
      const bar = () => evaluate(`(() => { const top = document.querySelector('[data-testid="page-topbar"]')
          const shown = [...top.querySelectorAll('button, a')].filter((e) => !e.closest('${LIST}') && e.getClientRects().length > 0)
          const rows = shown.map((e) => { const r = e.getBoundingClientRect(); return { name: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 12), mid: Math.round(r.top + r.height / 2), left: Math.round(r.left), right: Math.round(r.right) } })
          return { height: Math.round(top.getBoundingClientRect().height), overflow: document.documentElement.scrollWidth - innerWidth, rows } })()`)
      const oneLine = (b) => b.height <= 48 && b.overflow <= 0 && b.rows.every((r) => r.left >= 40 && r.right <= 375 && Math.abs(r.mid - b.rows[0].mid) <= 4)
      const names = (b) => b.rows.map((r) => r.name)
      const narrow = async (label, shot) => {
        await viewport(375, 812)
        await open(`/w/${workspaceId}/${leaf}`, MENU)
        await sleep(600)
        const b = await bar()
        await snap(`fx-41-topbar-${shot}.png`)
        check(`★ ⑧ 375px ${label} — 상단 바가 한 줄 · 단추가 남는다`, oneLine(b) && names(b).some((n) => n.startsWith('★') || n.includes('즐겨찾기')) && names(b).includes('공유'), JSON.stringify(b))
        return b
      }
      await narrow('보통', 'plain')
      await api('POST', `/pages/${leaf}/favorite`)
      await narrow('즐겨찾기', 'favorite')
      await api('PUT', `/pages/${leaf}/lock`)
      await narrow('잠금 · 즐겨찾기', 'locked')
      await api('DELETE', `/pages/${leaf}/lock`)
      await narrow('보통(다시)', 'unlocked')
      for (let i = 0; i < 4 && !(await evaluate(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`)); i += 1) {
        await openMenu()
        await clickSelector('[data-testid="suggestion-mode-toggle"]')
        await waitFor(`!!document.querySelector('[data-testid="suggestion-mode-pill"]')`, 2000)
      }
      await key('Escape')
      await waitFor(`document.querySelector('${LIST}').hidden`, 3000)
      await sleep(400)
      const suggest = await bar()
      await snap('fx-41-topbar-suggest.png')
      check('★ ⑧ 375px 제안 모드 — 상단 바가 한 줄', oneLine(suggest), JSON.stringify(suggest))
      await viewport(1280, 900)

      // ── ⑤ 질문이 길어 붙인 페이지가 빠진다 ──
      const { ASK_SYSTEM_PROMPT } = await import(new URL('../../../src/lib/ai/ask-prompt.ts', import.meta.url).href)
      const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
      const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `긴 질문 ${stamp}` }) })).json()).workspaceId
      const wsCtx = await resolveSessionContext(boss.token, ws)
      if (!wsCtx.ok) throw new Error(`세션을 풀지 못했다: ${wsCtx.reason}`)
      const newPage = async (title) => (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title }) })).json()).page.id
      const anchor = randomUUID()
      const here = await newPage(`긴 질문의 자리 ${stamp}`)
      const other = await newPage(`붙일 글 ${stamp}`)
      const body = await savePageBody(wsCtx.context, here, { blocks: [{ ...block('paragraph'), id: anchor }] })
      if (!body.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(body)}`)
      await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      const BAR = '[data-testid="ai-ask-bar"]'
      const PICKER = '[data-testid="ai-ask-mention-picker"]'
      await browseAs(boss.token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${here}` })
      await waitFor(`!!document.querySelector('[data-block-id="${anchor}"] p') && document.querySelector('section[aria-label="본문"]')?.dataset.online === 'true'`, 15000)
      for (let i = 0; i < 6; i += 1) {
        await clickSelector(`[data-block-id="${anchor}"] > *:first-child`)
        if (await waitFor(`document.querySelector('[data-block-id="${anchor}"] p')?.getAttribute('data-ai-hint') === 'true'`, 1500)) break
      }
      const space = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ' ', unmodifiedText: ' ', ...space })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...space })
      await waitFor(`document.activeElement?.dataset.testid === 'ai-ask-input'`, 8000)
      await typeText('@')
      await waitFor(`document.activeElement?.dataset.testid === 'ai-ask-mention-picker-input'`, 5000)
      await typeText(`붙일 글 ${stamp}`)
      await waitFor(`!!document.querySelector('${PICKER} [data-page-id="${other}"]') && document.querySelector('${PICKER} [role="listbox"]').getAttribute('aria-busy') !== 'true'`, 8000)
      await key('Enter')
      await waitFor(`document.activeElement?.dataset.testid === 'ai-ask-input'`, 5000)
      // 지시 + 질문을 뺀 자리가 200자 — 붙인 페이지의 틀이 절반에 들지 못한다
      await typeText('긴'.repeat(6000 - ASK_SYSTEM_PROMPT.length - 200))
      await key('Enter')
      const done = await waitFor(`document.querySelector('${BAR}')?.dataset.phase === 'done'`, 15000)
      const dropped = await evaluate(`(() => { const e = document.querySelector('[data-testid="ai-ask-dropped"]'); return e === null ? null : [e.textContent, e.getAttribute('role')] })()`)
      const sent = fakeAi.requests.at(-1)?.body.messages ?? []
      check('★ ⑤ 질문이 길어 붙인 페이지를 빼면 말한다', done && JSON.stringify(dropped) === JSON.stringify(['질문이 길어 붙인 페이지 1개를 빼고 답했습니다', 'status'])
        && !sent.some((m) => m.content.startsWith('Other pages the user attached')), JSON.stringify({ done, dropped, sent: sent.length }))
      await snap('fx-41-dropped.png')
    } finally {
      await setDark(false).catch(() => undefined)
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
