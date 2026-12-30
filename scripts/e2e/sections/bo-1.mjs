import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, HOOK_PORT, key, pressEnter, sectionIf, sectionThrew, saveBody, send, setDark, setSelect, snap, typeText,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('버튼이 페이지 · 주소를 연다 (BO-1 · F-08-07)')) { try {
    // 버튼 블록 "행 추가 + 방금 만든 페이지 열기"(키보드만으로 편집) → 누르면 행 화면 · 뒤로 가면 돌아온다 · 버튼 속성이 고른 페이지를 연다 ·
    // 주소는 새 탭(이 판의 받는 서버 127.0.0.1) · 새 탭이 막히면 링크 · 볼 수 없게 된 페이지는 이름을 숨긴다. 자기 데이터를 만든다.
    const stamp = Date.now()
    const receiver = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<p>bo-1</p>'))
    await new Promise((r) => receiver.listen(HOOK_PORT, '127.0.0.1', r))
    try {
      const ADDRESS = `http://127.0.0.1:${HOOK_PORT}/bo1-${stamp}`
      const SETTINGS = '[data-testid="button-block-settings"]'
      const db = (await api('POST', '/databases', { name: `회의록 ${stamp}` })).body.database
      const rowsOfTarget = async () => (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows ?? []
      const line = randomUUID()
      const page = (await api('POST', '/pages', { title: `여는 버튼 ${stamp}` })).body.page.id
      await saveBody(page, { blocks: [{ id: line, type: 'button', title: [], properties: { label: '새 회의록' }, format: {}, children: [] }] })
      const BLOCK = `[data-block-id="${line}"] div.blk-button`
      const actionsOf = async () => (await api('GET', `/pages/${page}/buttons/${line}`)).body?.actions ?? []

      /** Tab 만으로 그 자리까지 — 닿지 못하면 false. */
      const tabTo = async (selector) => {
        for (let i = 0; i < 80; i += 1) {
          if (await evaluate(`document.activeElement === document.querySelector(${JSON.stringify(selector)})`)) return true
          await key('Tab')
        }
        return false
      }
      const openSettings = async () => {
        await waitFor(`!!document.querySelector('${BLOCK} [data-testid="blk-button-settings"]')`, 15000)
        await evaluate(`document.querySelector('${BLOCK} [data-testid="blk-button-settings"]').focus()`)
        await pressEnter()
        await waitFor(`!!document.querySelector('${SETTINGS} [data-testid="button-block-add-webhook-action"]')`, 8000)
        await evaluate(`document.querySelector('${SETTINGS} [data-testid="button-block-label"]').focus()`)
      }
      const press = async (selector) => (await tabTo(selector)) && (await pressEnter(), true)
      const save = async () => {
        await press(`${SETTINGS} [data-testid="button-block-save"]`)
        return waitFor(`!document.querySelector('${SETTINGS}')`, 8000)
      }

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await openSettings()
      // ① 행 추가가 없으면 "방금 만든 페이지"는 못 고른다
      await waitFor(`document.querySelector('${SETTINGS} [data-testid="button-block-add-row-action"]')?.disabled === false`, 8000)
      await press(`${SETTINGS} [data-testid="button-block-add-open-action"]`)
      await waitFor(`!!document.querySelector('${SETTINGS} [data-testid="button-block-open-created"]')`, 8000)
      const lonely = await evaluate(`({ disabled: document.querySelector('${SETTINGS} [data-testid="button-block-open-created"]').disabled,
        note: !!document.querySelector('${SETTINGS} [data-testid="button-block-open-created-note"]'),
        page: document.querySelector('${SETTINGS} [data-testid="button-block-open-page"]').checked,
        again: !!document.querySelector('${SETTINGS} [data-testid="button-block-add-open-action"]') })`)
      check('★ 행 추가가 없으면 "방금 만든 페이지"는 못 고르고 까닭을 말한다 — 여는 액션은 하나뿐(더하기 단추가 사라진다)',
        lonely.disabled && lonely.note && lonely.page && !lonely.again, JSON.stringify(lonely))
      await press(`${SETTINGS} [data-testid="button-block-action-remove"]`)
      await waitFor(`!document.querySelector('${SETTINGS} [data-testid="button-block-action"]')`, 3000)

      // ② 키보드만으로 — 행 추가 · 여는 액션(기본이 "방금 만든 페이지") · 저장
      await evaluate(`document.querySelector('${SETTINGS} [data-testid="button-block-label"]').focus()`)
      await press(`${SETTINGS} [data-testid="button-block-add-row-action"]`)
      await waitFor(`[...(document.querySelector('${SETTINGS} [data-testid="button-block-target"]')?.options ?? [])].some((o) => o.value === '${db.dataSourceId}')`, 8000)
      await setSelect(`${SETTINGS} [data-testid="button-block-target"]`, db.dataSourceId)
      await press(`${SETTINGS} [data-testid="button-block-add-open-action"]`)
      await waitFor(`!!document.querySelector('${SETTINGS} [data-testid="button-block-open-created"]')`, 8000)
      const defaulted = await evaluate(`document.querySelector('${SETTINGS} [data-testid="button-block-open-created"]').checked`)
      await snap('bo1-editor-light.png')
      await setDark(true)
      await snap('bo1-editor-dark.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await snap('bo1-editor-375.png')
      await send('Emulation.clearDeviceMetricsOverride')
      const closed = await save()
      const saved = await actionsOf()
      check('★ 키보드만으로 "행 추가 + 방금 만든 페이지 열기"를 저장한다',
        defaulted && closed && saved.length === 2 && saved[1].type === 'open_page_or_url' && saved[1].config.target.kind === 'created',
        JSON.stringify([defaulted, closed, saved]))

      // ③ 누르면 만든 행의 화면이 열리고 뒤로 가면 돌아온다
      await waitHydrated(`${BLOCK} .blk-button-press`)
      const before = (await rowsOfTarget()).length
      await clickSelector(`${BLOCK} .blk-button-press`)
      const moved = await waitFor(`location.pathname !== '/w/${workspaceId}/${page}'`, 15000)
      const after = await rowsOfTarget()
      const at = await evaluate('location.pathname')
      check('★ 누르면 행이 서고 그 행의 화면이 열린다(같은 탭)',
        moved && after.length === before + 1 && at === `/w/${workspaceId}/${after.at(-1)?.id}`, JSON.stringify([moved, before, after.length, at]))
      await evaluate('history.back()')
      check('뒤로 가면 버튼이 있는 페이지로 돌아온다',
        await waitFor(`location.pathname === '/w/${workspaceId}/${page}' && !!document.querySelector('${BLOCK}')`, 15000),
        await evaluate('location.pathname'))

      // ④ 버튼 속성 — 고른 페이지
      const target = `열릴 페이지 ${stamp}`
      const targetId = (await api('POST', '/pages', { title: target })).body.page.id
      const table = (await api('POST', '/databases', { name: `여는 표 ${stamp}` })).body.database
      const buttonProp = (await api('POST', `/data-sources/${table.dataSourceId}/properties`, { name: '열기', type: 'button' })).body.property.id
      const row = (await api('POST', `/views/${table.defaultViewId}/rows`, { cells: [] })).body.row.id
      const EDITOR = '[data-testid="db-button-editor"]'
      const MENU = `th:has([data-testid="db-column-menu"][aria-label="열기 속성 메뉴"]) [data-testid="db-column-menu"]`
      const CELL = `tr[data-row-id="${row}"] [data-testid="db-button-cell"]`
      const tableUrl = `${BASE}/w/${workspaceId}/db/${table.id}`
      const openEditor = async () => {
        await send('Page.navigate', { url: tableUrl })
        await waitFor(`!!document.querySelector('${CELL}')`, 15000)
        for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('[data-testid="db-column-button"]')`)); i += 1) {
          await clickSelector(MENU)
          await waitFor(`!!document.querySelector('[data-testid="db-column-button"]')`, 2000)
        }
        await clickSelector('[data-testid="db-column-button"]')
        return waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-button-add-webhook-action"]')`, 8000)
      }
      await openEditor()
      await clickSelector(`${EDITOR} [data-testid="db-button-add-open-action"]`)
      await waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-button-open-pick"]')`, 8000)
      await clickSelector(`${EDITOR} [data-testid="db-button-open-pick"]`)
      await waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-button-open-picker-input"]')`, 8000)
      await waitFor(`document.activeElement === document.querySelector('${EDITOR} [data-testid="db-button-open-picker-input"]')`, 3000)
      await typeText(target)
      const OPTION = `${EDITOR} [data-testid="db-button-open-picker-option"][data-page-id="${targetId}"]`
      await waitFor(`!!document.querySelector('${OPTION}')`, 8000)
      await clickSelector(OPTION)
      const titled = await waitFor(`document.querySelector('${EDITOR} [data-testid="db-button-open-page-title"]')?.textContent === ${JSON.stringify(target)}`, 8000)
      await snap('bo1-picked.png')
      await clickSelector(`${EDITOR} [data-testid="db-button-save"]`)
      await waitFor(`!document.querySelector('${EDITOR}')`, 8000)
      const picked = (await api('GET', `/data-sources/${table.dataSourceId}/properties/${buttonProp}/actions`)).body?.actions ?? []
      check('★ 페이지 고르개로 고른다 — 고른 페이지의 이름이 서고 저장된다',
        titled && picked.length === 1 && picked[0].config.target.pageId === targetId, JSON.stringify([titled, picked]))
      await waitHydrated(CELL)
      await clickSelector(CELL)
      check('★ 버튼 속성을 누르면 고른 페이지가 열린다', await waitFor(`location.pathname === '/w/${workspaceId}/${targetId}'`, 15000), await evaluate('location.pathname'))

      // ⑤ 주소 — 새 탭 · opener 는 끊는다
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await openSettings()
      await waitFor(`!!document.querySelector('${SETTINGS} [data-testid="button-block-open-url"]')`, 8000)
      await press(`${SETTINGS} [data-testid="button-block-open-created"]`)
      await tabTo(`${SETTINGS} [data-testid="button-block-open-created"]`)
      await key('ArrowDown')
      await key('ArrowDown')
      await waitFor(`!!document.querySelector('${SETTINGS} [data-testid="button-block-open-address"]')`, 3000)
      await tabTo(`${SETTINGS} [data-testid="button-block-open-address"]`)
      await typeText('javascript:alert(1)')
      await press(`${SETTINGS} [data-testid="button-block-save"]`)
      const refused = await waitFor(`(document.querySelector('${SETTINGS} [data-testid="button-block-error"]')?.textContent ?? '').includes('http')`, 8000)
      await evaluate(`(() => { const el = document.querySelector('${SETTINGS} [data-testid="button-block-open-address"]'); el.focus(); el.select() })()`)
      await typeText(ADDRESS)
      const urlSaved = await save()
      const urlActions = await actionsOf()
      check('★ 주소는 http · https 만 — javascript: 는 거절하고 까닭을 말한다 · 키보드로 주소를 저장한다',
        refused && urlSaved && urlActions[1]?.config.target.url === ADDRESS, JSON.stringify([refused, urlSaved, urlActions]))
      const tabsAt = async () => (await send('Target.getTargets')).targetInfos.filter((x) => x.type === 'page' && x.url === ADDRESS)
      await waitHydrated(`${BLOCK} .blk-button-press`)
      await clickSelector(`${BLOCK} .blk-button-press`)
      let opened = []
      for (let i = 0; i < 100 && opened.length === 0; i += 1) {
        opened = await tabsAt()
        if (opened.length === 0) await sleep(100)
      }
      check('★ 누르면 주소가 새 탭으로 열린다 — 이 탭은 그대로 · 새 탭은 이 창을 만지지 못한다(opener 끊김)',
        opened.length === 1 && opened[0].canAccessOpener === false && (await evaluate('location.pathname')) === `/w/${workspaceId}/${page}`,
        JSON.stringify(opened))
      for (const tab of opened) await send('Target.closeTarget', { targetId: tab.targetId })
      await send('Page.bringToFront')

      // ⑥ 새 탭이 막히면 링크
      await evaluate(`(() => { window.__bo1Open = window.open; window.open = () => null })()`)
      await clickSelector(`${BLOCK} .blk-button-press`)
      const LINK = `${BLOCK} [data-testid="blk-button-open-link"]`
      await waitFor(`!!document.querySelector('${LINK}')`, 15000)
      const link = await evaluate(`(() => { const a = document.querySelector('${LINK}'); return a && { href: a.href, target: a.target, rel: a.rel,
        text: document.querySelector('${BLOCK} .blk-button-result').textContent } })()`)
      await snap('bo1-blocked-block.png')
      check('★ 새 탭이 막히면 버튼 블록에 까닭과 그 주소의 링크가 선다(_blank · noopener noreferrer)',
        link?.href === ADDRESS && link.target === '_blank' && link.rel === 'noopener noreferrer' && link.text.includes('새 탭을 열지 못했습니다'),
        JSON.stringify(link))
      await evaluate(`(() => { window.open = window.__bo1Open })()`)

      await api('PUT', `/data-sources/${table.dataSourceId}/properties/${buttonProp}/actions`, { actions: [{ type: 'open_page_or_url', config: { v: 1, target: { kind: 'url', url: ADDRESS } } }] })
      await send('Page.navigate', { url: tableUrl })
      await waitFor(`!!document.querySelector('${CELL}')`, 15000)
      await waitHydrated(CELL)
      await evaluate(`(() => { window.open = () => null })()`)
      await clickSelector(CELL)
      const CELL_LINK = `tr[data-row-id="${row}"] [data-testid="db-button-open-link"]`
      await waitFor(`!!document.querySelector('${CELL_LINK}')`, 15000)
      const cellLink = await evaluate(`(() => { const a = document.querySelector('${CELL_LINK}'); return a && { href: a.href, rel: a.rel, width: a.getBoundingClientRect().width } })()`)
      await snap('bo1-blocked-cell.png')
      check('★ 새 탭이 막히면 버튼 칸에도 링크가 선다', cellLink?.href === ADDRESS && cellLink.rel === 'noopener noreferrer' && cellLink.width > 0, JSON.stringify(cellLink))

      // ⑦ 볼 수 없게 된 페이지 — 편집기는 이름을 숨기고 누르면 그 단계만 건너뛴다
      await api('PUT', `/data-sources/${table.dataSourceId}/properties/${buttonProp}/actions`, { actions: [{ type: 'open_page_or_url', config: { v: 1, target: { kind: 'page', pageId: targetId } } }] })
      await api('POST', `/pages/${targetId}/trash`)
      await openEditor()
      const hidden = await waitFor(`document.querySelector('${EDITOR} [data-testid="db-button-open-page-title"]')?.textContent === '볼 수 없는 페이지'`, 8000)
      await send('Page.navigate', { url: tableUrl })
      await waitFor(`!!document.querySelector('${CELL}')`, 15000)
      await waitHydrated(CELL)
      await clickSelector(CELL)
      const skipped = await waitFor(`(document.querySelector('tr[data-row-id="${row}"] [data-testid="db-button-result"]')?.textContent ?? '').includes('건너뛰었습니다')`, 15000)
      check('★ 휴지통에 간 페이지 — 편집기는 "볼 수 없는 페이지" · 누르면 건너뛰고 옮기지 않는다',
        hidden && skipped && (await evaluate('location.pathname')) === `/w/${workspaceId}/db/${table.id}`, JSON.stringify([hidden, skipped, await evaluate('location.pathname')]))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await setDark(false).catch(() => undefined)
      receiver.closeAllConnections()
      await new Promise((r) => receiver.close(r))
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
