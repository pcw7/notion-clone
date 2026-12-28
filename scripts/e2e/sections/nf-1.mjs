import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, authed, BASE, browseAs, check, clickSelector, createUser, evaluate, has, joinAs, key, openTab, saveBody, sectionIf, sectionThrew,
    send, session, snap, textRun, typeText, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('숫자 표시 형식 (NF-1 · F-03-03)')) { try {
    // 숫자 속성의 표시 형식(정본 [보강 NF-1]) — 머리 메뉴로 바꾸면 칸 · 합계 · 필터 칩 · 보드 배지 · 공개 표가 따른다. 복사 · CSV 는
    // 원래 수다. 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `숫자 형식 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const addProp = async (name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).body.property.id
    const priceProp = await addProp('값', 'number')
    const rateProp = await addProp('비율', 'number')
    const stageProp = await addProp('단계', 'select')
    const doing = (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stageProp}/options`, { name: '진행 중' })).body.option.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    for (const [name, price, rate] of [['가 행', 1200, 0.07], ['나 행', 3400.5, 0.5]]) {
      await api('POST', `/views/${view}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(name)] } },
        { propertyId: priceProp, value: { type: 'number', number: price } },
        { propertyId: rateProp, value: { type: 'number', number: rate } },
        { propertyId: stageProp, value: { type: 'select', select: { id: doing } } },
      ] })
    }
    await api('PATCH', `/views/${view}/columns/${priceProp}`, { calculation: 'sum' })
    await api('PATCH', `/views/${view}/columns/${rateProp}`, { calculation: 'sum' })
    await api('PATCH', `/views/${view}`, { filter: { property_id: priceProp, operator: 'greater_than', value: 1000 } })
    const serverRows = async () => (await api('GET', `/views/${view}/rows`)).body?.rows ?? []
    const serverOf = async (prop) => (await serverRows()).map((r) => r.properties[prop]?.number ?? null).join()
    const [rowA, rowB] = (await serverRows()).map((r) => r.id)
    const CELL = (id, prop) => `tbody tr[data-row-id="${id}"] td[data-property-id="${prop}"]`
    const textIn = (tab, id, prop) => tab(`(document.querySelector(${JSON.stringify(CELL(id, prop))})?.textContent ?? '')`)
    const cells = () => evaluate(`JSON.stringify(${JSON.stringify([CELL(rowA, priceProp), CELL(rowB, priceProp), CELL(rowA, rateProp), CELL(rowB, rateProp)])}.map((s) => document.querySelector(s)?.textContent ?? null))`)
    const cellsAre = (...texts) => waitFor(`JSON.stringify(${JSON.stringify([CELL(rowA, priceProp), CELL(rowB, priceProp), CELL(rowA, rateProp), CELL(rowB, rateProp)])}.map((s) => document.querySelector(s)?.textContent ?? null)) === ${JSON.stringify(JSON.stringify(texts))}`, 12000)
    const sumsJs = `[...document.querySelectorAll('[data-testid="db-calc-value"]')].map((e) => e.textContent).join(' | ')`
    const sumsAre = (text) => waitFor(`${sumsJs} === ${JSON.stringify(text)}`, 12000)
    const chipJs = `[...document.querySelectorAll('[data-testid="db-filter-chip"]')].map((e) => e.textContent).join(' | ')`
    const menuOf = (name) => `[data-testid="db-column-menu"][aria-label="${name} 속성 메뉴"]`
    const LIST = '[data-testid="db-number-format-list"]'
    const INPUT = '[data-testid="db-cell-input"]'
    const appears = (sel) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, 10000)
    const focusedTestId = () => evaluate(`document.activeElement?.getAttribute('data-testid') ?? ''`)
    const focusedIs = (testId) => waitFor(`document.activeElement?.getAttribute('data-testid') === ${JSON.stringify(testId)}`, 8000)
    // Enter 로 단추를 누르려면 글자(\r)가 실린 keyDown 이어야 한다
    const pressEnter = async () => {
      const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: '\r' })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const openFormatMenu = async (name) => {
      await clickSelector(menuOf(name))
      await appears('[data-testid="db-column-number-format"]')
      await clickSelector('[data-testid="db-column-number-format"]')
      return appears(LIST)
    }
    const open = async (target = view) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${target}` })
      const ok = await appears(CELL(rowA, priceProp))
      const up = ok && (await waitSteady(CELL(rowA, priceProp)))
      await sleep(80)
      return up
    }
    const select = async (id, prop) => {
      await clickSelector(CELL(id, prop))
      const ok = await waitFor(`document.activeElement === document.querySelector(${JSON.stringify(CELL(id, prop))})`, 5000)
      await sleep(80)
      return ok
    }
    try {
      check('전제 — 표에 두 행 · 형식을 고르기 전에는 원래 수', (await open()) && (await cellsAre('1200', '3400.5', '0.07', '0.5')), await cells())

      // ── 머리 메뉴로 바꾸기 ──
      check('NF-1 · 숫자 속성의 메뉴에 "숫자 형식" — 열면 지금 것에 포커스 · 보기가 붙는다',
        (await openFormatMenu('값')) && (await focusedIs('db-number-format-number'))
          && (await evaluate(`document.querySelector('[data-testid="db-number-format-won"]')?.textContent.includes('₩1,234') && document.querySelector('[data-testid="db-number-format-percent"]')?.textContent.includes('12%') && document.querySelector('[data-testid="db-number-format-number"]')?.getAttribute('aria-checked') === 'true'`)),
        `${await focusedTestId()} ${await evaluate(`document.querySelector('${LIST}')?.textContent ?? ''`)}`)
      await snap('nf1_picker.png')
      await clickSelector('[data-testid="db-number-format-won"]')
      check('★ 원 — 칸과 합계가 바뀐다',
        (await cellsAre('₩1,200', '₩3,400.5', '0.07', '0.5')) && (await sumsAre('₩4,600.5 | 0.57')), `${await cells()} ${await evaluate(sumsJs)}`)
      check('★ 필터 칩의 값도 형식대로', await waitFor(`${chipJs}.includes('₩1,000')`, 10000), await evaluate(chipJs))

      // ── 키보드로 ──
      await openFormatMenu('비율')
      await focusedIs('db-number-format-number')
      await key('ArrowDown')
      await key('ArrowDown')
      const onPercent = await focusedIs('db-number-format-percent')
      await pressEnter()
      check('★ 키보드 — ↓↓ Enter 로 퍼센트 · 합계도 %',
        onPercent && (await cellsAre('₩1,200', '₩3,400.5', '7%', '50%')) && (await sumsAre('₩4,600.5 | 57%')), `${onPercent} ${await cells()} ${await evaluate(sumsJs)}`)
      await snap('nf1_table.png')

      check('★ 새로 열어도 남는다', (await open()) && (await cellsAre('₩1,200', '₩3,400.5', '7%', '50%')), await cells())

      // ── 퍼센트 칸 고치기 ──
      await select(rowA, rateProp)
      await key('Enter')
      await appears(INPUT)
      await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 5000)
      const editing = await evaluate(`(() => { const i = document.querySelector('${INPUT}'); return { value: i?.value, placeholder: i?.placeholder, hint: document.querySelector('[data-testid="db-percent-hint"]')?.textContent ?? '' } })()`)
      check('★ 퍼센트 칸의 입력칸은 7% · "50% 또는 0.5" 안내', editing.value === '7%' && editing.placeholder === '50% 또는 0.5' && editing.hint.includes('0.5'), JSON.stringify(editing))
      await key('Enter')
      await waitFor(`!document.querySelector('${INPUT}')`, 5000)
      await sleep(500)
      check('★ 그대로 Enter 면 0.07 그대로', (await serverOf(rateProp)) === '0.07,0.5', await serverOf(rateProp))
      await select(rowA, rateProp)
      await key('Enter')
      await appears(INPUT)
      await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 5000)
      await evaluate(`document.querySelector('${INPUT}').select()`)
      await sleep(80)
      await typeText('25%')
      await key('Enter')
      check('★ 25% 를 적으면 0.25', (await cellsAre('₩1,200', '₩3,400.5', '25%', '50%')) && (await sumsAre('₩4,600.5 | 75%'))
        && (await waitFor(`!document.querySelector('${INPUT}')`, 5000)) && (await serverOf(rateProp)) === '0.25,0.5', `${await cells()} ${await serverOf(rateProp)}`)

      // ── 복사 · 내보내기는 원래 수 ──
      await select(rowA, priceProp)
      const copyOnce = () => evaluate(`(() => {
          const dt = new DataTransfer()
          document.activeElement.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
          return dt.getData('text/plain')
        })()`)
      let copiedText = await copyOnce()
      for (let i = 0; i < 40 && copiedText === ''; i += 1) {
        await sleep(150)
        copiedText = await copyOnce()
      }
      check('★ 복사는 원래 수', copiedText === '1200', JSON.stringify(copiedText))
      const zipRes = await fetch(`${BASE}/api/workspaces/${workspaceId}/export?root=${db.id}`, { headers: authed })
      const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-nf1-export-'))
      try {
        const file = join(dir, 'export.zip')
        writeFileSync(file, Buffer.from(await zipRes.arrayBuffer()))
        const { findPython, runPythonJson } = await import(new URL('../../../src/lib/testing/external-tools.ts', import.meta.url).href)
        const python = findPython()
        const csv = python === null
          ? 'python 을 찾지 못했다'
          : runPythonJson(python, [
              'import sys, json, zipfile',
              'z = zipfile.ZipFile(sys.argv[1])',
              "print(json.dumps(''.join(z.read(n).decode('utf-8') for n in z.namelist() if n.endswith('.csv'))))",
            ].join('\n'), [file])
        check('★ CSV 는 원래 수', zipRes.status === 200 && csv.includes(',1200,') && csv.includes(',3400.5,') && csv.includes(',0.25,') && !csv.includes('₩') && !csv.includes('%'), `${zipRes.status} ${csv}`)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }

      // ── 다른 탭 ──
      const tab = await openTab(`${BASE}/w/${workspaceId}/db/${db.id}?v=${view}`)
      const there = await tab.waitFor(`(document.querySelector(${JSON.stringify(CELL(rowA, priceProp))})?.textContent ?? '') === '₩1,200'`, 20000)
      // 탭의 실시간 연결이 서야 뒤의 변경이 간다
      await sleep(1500)
      await api('PATCH', `/data-sources/${db.dataSourceId}/properties/${priceProp}`, { numberFormat: 'dollar' })
      check('★ 다른 탭에 바로 보인다',
        there && (await tab.waitFor(`(document.querySelector(${JSON.stringify(CELL(rowA, priceProp))})?.textContent ?? '') === '$1,200.00'`, 20000)),
        `${there} ${await textIn(tab.evaluate, rowA, priceProp)}`)
      await tab.close().catch(() => {})
      await api('PATCH', `/data-sources/${db.dataSourceId}/properties/${priceProp}`, { numberFormat: 'won' })

      // ── 보드 ──
      const board = (await api('POST', `/databases/${db.id}/views`, { type: 'board', name: '보드', groupBy: { property_id: stageProp } })).body.view
      const cardsJs = `[...document.querySelectorAll('[data-testid="db-board-card"]')].map((c) => c.textContent).join(' | ')`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${board.id}` })
      check('★ 보드의 배지도 형식대로', await waitFor(`${cardsJs}.includes('₩1,200') && ${cardsJs}.includes('25%')`, 20000), await evaluate(cardsJs))
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('nf1_board_dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })
      await waitSteady('[data-testid="db-properties-button"]')
      await clickSelector('[data-testid="db-properties-button"]')
      const PANEL_BUTTON = `[data-testid="db-property-number-format"][data-property-id="${priceProp}"]`
      await appears(PANEL_BUTTON)
      await clickSelector(PANEL_BUTTON)
      check('★ 머리 없는 뷰 — 속성 패널에서도 고른다', (await appears(LIST)) && (await focusedIs('db-number-format-won')), await focusedTestId())
      await clickSelector('[data-testid="db-number-format-number_with_commas"]')
      check('패널에서 고른 것이 카드에 닿는다', await waitFor(`${cardsJs}.includes('3,400.5') && !${cardsJs}.includes('₩')`, 15000), await evaluate(cardsJs))
      await api('PATCH', `/data-sources/${db.dataSourceId}/properties/${priceProp}`, { numberFormat: 'won' })

      // ── 나머지 자리 — 행 페이지 · 목록 · 갤러리 · 숫자로 나눈 그룹의 머리 · 본문 안의 표 ──
      const textHas = (sel, ...texts) => waitFor(`(() => { const t = document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''; return ${JSON.stringify(texts)}.every((x) => t.includes(x)) })()`, 20000)
      const textAt = (sel) => evaluate(`(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '(없다)').slice(0, 300)`)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${rowA}` })
      check('★ 행 페이지의 속성도 형식대로', await textHas('[data-testid="row-properties"]', '₩1,200', '25%'), await textAt('[data-testid="row-properties"]'))
      for (const [type, name] of [['list', '목록'], ['gallery', '갤러리']]) {
        const other = (await api('POST', `/databases/${db.id}/views`, { type, name })).body.view
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${other.id}` })
        check(`★ ${name}도 형식대로`, await textHas('main', '₩1,200', '₩3,400.5', '25%'), await textAt('main'))
      }
      const grouped = (await api('POST', `/databases/${db.id}/views`, { type: 'table', name: '그룹', groupBy: { property_id: priceProp, number_size: 1000 } })).body.view
      const headsJs = `[...document.querySelectorAll('[data-testid="db-group-label"]')].map((e) => e.textContent).join('|')`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${grouped.id}` })
      check('★ 숫자로 나눈 그룹의 머리도 형식대로', await waitFor(`${headsJs}.includes('₩1,000 ~ ₩2,000') && ${headsJs}.includes('₩3,000 ~ ₩4,000')`, 20000), await evaluate(headsJs))
      const holder = (await api('POST', '/pages', { title: `숫자 형식 본문 ${stamp}`, privateTop: true })).body.page.id
      const inner = (await api('POST', `/pages/${holder}/databases`, { name: '본문 표' })).body.database
      const innerPrice = (await api('POST', `/data-sources/${inner.dataSourceId}/properties`, { name: '값', type: 'number' })).body.property.id
      await api('PATCH', `/data-sources/${inner.dataSourceId}/properties/${innerPrice}`, { numberFormat: 'won' })
      await api('POST', `/views/${inner.defaultViewId}/rows`, { cells: [{ propertyId: innerPrice, value: { type: 'number', number: 5600 } }] })
      await saveBody(holder, { blocks: [{ id: inner.id, type: 'database', title: [], properties: {}, format: {}, children: [] }] })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${holder}` })
      check('★ 본문 안의 표도 형식대로', await textHas('.blk-database-preview', '₩5,600'), await textAt('.blk-database-preview'))
      await api('POST', `/pages/${holder}/trash`, {})

      // ── 공개 표 ──
      const token = (await api('PUT', `/pages/${db.id}/publish`)).body?.token
      await send('Page.navigate', { url: `${BASE}/p/${token}` })
      const publicJs = `(document.querySelector('[data-testid="public-table"]')?.textContent ?? '')`
      check('★ 공개 표도 형식대로', await waitFor(`${publicJs}.includes('₩1,200') && ${publicJs}.includes('₩3,400.5') && ${publicJs}.includes('25%')`, 20000), await evaluate(publicJs))
      await api('DELETE', `/pages/${db.id}/publish`)

      // ── 볼 수만 있는 사람 ──
      const viewer = await joinAs(workspaceId, await createUser(`형식 보기 ${stamp % 100000}`), 'member')
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await browseAs(viewer.token)
      await open()
      const shown = await cellsAre('₩1,200', '₩3,400.5', '25%', '50%')
      if (await has(menuOf('값'))) {
        await clickSelector(menuOf('값'))
        await appears('[role^="menuitem"]')
      }
      const inMenu = await has('[data-testid="db-column-number-format"]')
      await key('Escape')
      await clickSelector('[data-testid="db-properties-button"]')
      await sleep(500)
      const inPanel = await has('[data-testid="db-property-number-format"]')
      const refused = await api('PATCH', `/data-sources/${db.dataSourceId}/properties/${priceProp}`, { numberFormat: 'euro' }, { ...authed, cookie: `nc_session=${viewer.token}` })
      check('★ 볼 수만 있는 사람 — 형식대로 보되 바꿀 길이 없다',
        shown && !inMenu && !inPanel && refused.status >= 400, `${shown} ${inMenu} ${inPanel} ${refused.status}`)
    } finally {
      await browseAs(session)
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
