import { randomUUID } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, clickUntil, evaluate, has, key, pageErrors, saveBody, sectionIf, sectionThrew, send, setSelect, snap,
    textRun, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('날짜의 끝 · 시각 — 붙여넣기 · CSV · 막대 · 자동화 (DE-2 · F-03-06 · F-09-12)')) { try {
    // 정본 [보강 DE-2]. 날짜의 입구 넷이 끝 · 시각 · 시간대를 받는다. 막대와 자동화의 값은 DE-1 의 고르개다 — 팝오버 안의 팝오버라 Esc 는 안쪽만 닫고
    // 포커스는 연 단추로 돌아온다. 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에 폴더를 주면 화면을 찍는다.
    const stamp = Date.now()
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const db = (await api('POST', '/databases', { name: `DE-2 ${stamp}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const due = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '마감', type: 'date' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const rows = []
    for (const name of ['가', '나', '다']) {
      rows.push((await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(name)] } }] })).body.row.id)
    }
    const [A, B, C] = rows
    const CELL = (row, prop = due) => `tbody tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
    const CHECK = (row) => `tbody tr[data-row-id="${row}"] [data-testid="db-row-check"]`
    const PICKER = '[data-testid="db-date-picker"]'
    const INPUT = `${PICKER} [data-testid="db-cell-input"]`
    const PANEL = '[data-testid="db-bulk-panel"]'
    const TRIGGER = '[data-testid="db-bulk-input"]'
    const appears = (sel, ms = 12000) => waitFor(`!!document.querySelector(${JSON.stringify(sel)})`, ms)
    const gone = (sel) => waitFor(`!document.querySelector(${JSON.stringify(sel)})`, 8000)
    const focused = (sel) => waitFor(`document.activeElement === document.querySelector(${JSON.stringify(sel)})`, 8000)
    const activeWhere = () => evaluate(`(() => { const e = document.activeElement; return (e?.tagName ?? '') + ' ' + (e?.getAttribute('data-testid') ?? '') })()`)
    const stored = async (row) => ((await api('GET', `/views/${view}/rows`)).body?.rows ?? []).find((r) => r.id === row)?.properties?.[due]?.date ?? null
    const shape = (v) => JSON.stringify(v === null ? null : [v.start, v.end ?? null, v.time_zone ?? null])
    const isStored = async (list, want, ms = 12000) => {
      for (const end = Date.now() + ms; ; await sleep(200)) {
        const got = []
        for (const row of list) got.push(shape(await stored(row)))
        if (got.every((g) => g === shape(want))) return { ok: true, why: '' }
        if (Date.now() > end) return { ok: false, why: got.join(' ') }
      }
    }
    /** 단추까지 눌리는 Enter. */
    const enter = async () => {
      const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      await sleep(100)
    }
    const press = async (name) => {
      await key(name)
      await sleep(100)
    }
    const typeInPicker = async (text) => {
      await focused(INPUT)
      await send('Input.insertText', { text })
      await sleep(80)
    }
    const openTable = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      return (await appears(CELL(A))) && (await waitSteady(CELL(A)))
    }
    const errorsBefore = pageErrors.length
    try {
      await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Seoul' })
      check('전제 — 표가 선다', await openTable())

      // ── 붙여넣기 ──
      const paste = (text) => evaluate(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(text)})
          document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true })()`)
      await clickSelector(CELL(A))
      await focused(CELL(A))
      await paste('2026. 10. 15. 오후 3:00')
      let saved = await isStored([A], { start: '2026-10-15T15:00:00+09:00', time_zone: 'Asia/Seoul' })
      check('★ 붙여넣기 — 표가 보여 주는 꼴의 시각을 그 사람의 시간대로 저장한다', saved.ok, saved.why)
      await focused(CELL(A))
      await paste('October 15, 2026 3:00 PM → October 16, 2026 5:00 PM')
      const range = { start: '2026-10-15T15:00:00+09:00', end: '2026-10-16T17:00:00+09:00', time_zone: 'Asia/Seoul' }
      saved = await isStored([A], range)
      check('★ 붙여넣기 — 영어 꼴의 범위', saved.ok, saved.why)
      // 우리 복사 — 값 그대로 간다
      let ours = null
      for (let i = 0; i < 40 && !ours; i += 1) {
        ours = await evaluate(`(() => { const dt = new DataTransfer(); document.activeElement.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }))
            const own = dt.getData('application/x-notion-cells+json'); return own === '' ? null : { own, plain: dt.getData('text/plain') } })()`)
        if (!ours) await sleep(150)
      }
      await clickSelector(CELL(B))
      await focused(CELL(B))
      await evaluate(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(ours?.plain ?? '')}); dt.setData('application/x-notion-cells+json', ${JSON.stringify(ours?.own ?? '')})
          document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })()`)
      saved = await isStored([B], range)
      check('★ 우리 표에서 복사한 칸 — 끝 · 시각 · 시간대 그대로', saved.ok, saved.why)

      // ── CSV → 새 데이터베이스 ──
      const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-de2-'))
      const csv = join(dir, `일정-${stamp}.csv`)
      writeFileSync(csv, `이름,때,섞임\r\n하나,"October 15, 2026 3:00 PM",2026-10-15\r\n둘,2026. 10. 16.,10/15\r\n`)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await appears('[data-testid="sidebar-import"]', 15000)
      await waitHydrated('[data-testid="sidebar-import"]')
      for (let i = 0; i < 6 && !(await has('[data-testid="import-dialog"]')); i += 1) {
        await clickSelector('[data-testid="sidebar-import"]')
        await appears('[data-testid="import-dialog"]', 1500)
      }
      await send('DOM.enable')
      const rootId = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: rootId, selector: '[data-testid="import-files"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: [csv], nodeId: node })
      await waitFor(`document.querySelector('[data-testid="import-submit"]')?.disabled === false`, 5000)
      await clickSelector('[data-testid="import-submit"]')
      await appears('[data-testid="import-database-summary"]', 20000)
      const summary = await evaluate(`document.querySelector('[data-testid="import-database-summary"]')?.textContent`)
      check('★ CSV — 시각이 든 열은 날짜 · 해 없는 값이 섞인 열은 글', summary === '행 2개 · 열 3개 · 날짜 1', String(summary))
      const madeId = String(await evaluate(`document.querySelector('[data-testid="import-page-link"]')?.getAttribute('href') ?? ''`)).split('/').pop()
      const made = await dbQuery(`SELECT v.value -> 'date' AS date FROM block b JOIN data_source s ON s.id = b.parent_id
            JOIN property p ON p.data_source_id = s.id AND p.type = 'date' JOIN page_property_value v ON v.page_id = b.id AND v.property_id = p.id
           WHERE s.owner_database_id = $1 AND b.lifecycle = 'live' ORDER BY b.order_key`, [madeId])
      check('★ CSV — 가져온 사람(브라우저)의 시간대의 시각으로 저장한다',
        made.map((r) => shape(r.date)).join() === [shape({ start: '2026-10-15T15:00:00+09:00', time_zone: 'Asia/Seoul' }), shape({ start: '2026-10-16' })].join(), JSON.stringify(made))

      // ── 여러 행 막대 ──
      check('전제 — 표가 다시 선다', await openTable())
      for (const row of rows) await clickSelector(CHECK(row))
      await clickSelector('[data-testid="db-bulk-edit"]')
      await appears('[data-testid="db-bulk-property"]')
      await setSelect('[data-testid="db-bulk-property"]', due)
      check('막대의 날짜 값은 단추 — 포커스를 받는다', (await appears(TRIGGER)) && (await focused(TRIGGER)), await activeWhere())
      const before = shape(await stored(C))
      await enter()
      check('★ Enter — 고르개가 열리고 글 칸에 포커스', (await appears(INPUT)) && (await focused(INPUT)), await activeWhere())
      await typeInPicker('엉터리')
      await enter()
      check('★ 읽지 못한 글의 Enter — 닫지 않고 까닭을 말한다 · 포커스는 글 칸(body 가 아니다)',
        (await appears('[data-testid="db-date-error"]', 4000)) && (await focused(INPUT)), await activeWhere())
      await clickSelector('[data-testid="db-bulk-apply"]')
      check('★ 읽지 못한 채 바깥(적용)을 눌러도 — 열려 있고 아무것도 쓰지 않는다', (await has(PICKER)) && (await focused(INPUT)) && shape(await stored(C)) === before, await activeWhere())
      await press('Escape') // 치다 만 글만 버린다
      await press('Escape')
      check('★ Esc 는 안쪽만 — 막대의 판은 남고 포커스는 연 단추', (await gone(PICKER)) && (await has(PANEL)) && (await focused(TRIGGER)), await activeWhere())

      await enter()
      await typeInPicker('2026. 10. 20. 14:00 ~ 16:00')
      await snap('de2_bulk.png')
      await enter()
      check('★ Enter — 고르개를 닫고 연 단추로 · 아직 쓰지 않는다(적용을 눌러야 간다)', (await gone(PICKER)) && (await focused(TRIGGER)) && shape(await stored(C)) === before, await activeWhere())
      await press('Tab') // 비우기
      await press('Tab') // 적용
      await enter()
      const bulked = { start: '2026-10-20T14:00:00+09:00', end: '2026-10-20T16:00:00+09:00', time_zone: 'Asia/Seoul' }
      saved = await isStored(rows, bulked)
      check('★ 키보드만 — 세 행에 범위와 시각을 넣는다', saved.ok, saved.why)

      // 마우스 — 고르개를 연 채 적용을 누르면 초안을 거두고 적용한다
      await appears('[data-testid="db-bulk-edit"]')
      await clickSelector('[data-testid="db-bulk-edit"]')
      await appears('[data-testid="db-bulk-property"]')
      await setSelect('[data-testid="db-bulk-property"]', due)
      await appears(TRIGGER)
      await clickSelector(TRIGGER)
      await typeInPicker('2026. 11. 2. 9:00')
      await clickSelector('[data-testid="db-bulk-apply"]')
      saved = await isStored(rows, { start: '2026-11-02T09:00:00+09:00', time_zone: 'Asia/Seoul' })
      check('★ 고르개를 연 채 "적용" — 친 값이 간다', saved.ok, saved.why)

      // ── 390px ──
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      await sleep(300)
      await clickSelector('[data-testid="db-bulk-edit"]')
      await appears('[data-testid="db-bulk-property"]')
      await setSelect('[data-testid="db-bulk-property"]', due)
      await appears(TRIGGER)
      await clickSelector(TRIGGER)
      await appears(INPUT)
      await focused(INPUT)
      const box = await evaluate(`(() => { const r = document.querySelector('${PICKER}').getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: innerWidth, h: innerHeight } })()`)
      check('★ 폭 390 — 막대의 고르개가 화면 안', box.l >= 0 && box.r <= box.w + 0.5 && box.t >= 0 && box.b <= box.h + 0.5, JSON.stringify(box))
      await snap('de2_390.png')
      await press('Escape')
      await send('Emulation.clearDeviceMetricsOverride')
      await clickSelector('[data-testid="db-bulk-clear"]')

      // ── 자동화의 값 ──
      const EDITOR = '[data-testid="db-automation-editor"]'
      // 값 칸은 속성을 고르기 전(제목의 글 칸)에도 같은 testid 다 — 날짜의 단추만 잡는다
      const VALUE = `${EDITOR} [data-testid="db-automation-value"][aria-haspopup="dialog"]`
      const listed = async () => (await api('GET', `/data-sources/${db.dataSourceId}/automations`)).body?.automations ?? []
      const cellOf = async () => (await listed())[0]?.actions?.[0]?.config?.cells?.[0]?.value?.date ?? null
      const openPanel = async () => {
        await clickSelector('[data-testid="db-automations-button"]')
        await appears('[data-testid="db-automations-new"]')
      }
      const save = async () => {
        await clickSelector(`${EDITOR} [data-testid="db-automation-editor-save"]`)
        return gone(EDITOR)
      }
      await openTable()
      await openPanel()
      await clickSelector('[data-testid="db-automations-new"]')
      await appears(`${EDITOR} [data-testid="db-automation-trigger-type"]`)
      await clickUntil(`${EDITOR} [data-testid="db-automation-add-action"]`, `!!document.querySelector('${EDITOR} [data-testid="db-automation-property"]')`)
      await waitFor(`[...(document.querySelector('${EDITOR} [data-testid="db-automation-property"]')?.options ?? [])].some((o) => o.value === '${due}')`, 5000)
      await setSelect(`${EDITOR} [data-testid="db-automation-property"]`, due)
      // 고르개 조각은 날짜 칸을 그릴 때 받는다 — 단추가 선 뒤에 본다
      const valueUp = await appears(VALUE)
      const options = String(await evaluate(`[...document.querySelectorAll('${EDITOR} option')].map((o) => o.value).join(',')`))
      check('날짜 값의 단추 · "지금" 고르기는 그대로', valueUp && options.split(',').includes('now'), `${valueUp} ${options}`)
      await waitSteady(VALUE)
      await clickSelector(VALUE)
      check('자동화의 고르개 — 열리고 글 칸에 포커스', (await appears(INPUT)) && (await focused(INPUT)), await activeWhere())
      await clickSelector(`${PICKER} [data-testid="db-date-next"]`)
      check('★ 고르개 안을 눌러도 자동화 판이 닫히지 않는다', (await has(EDITOR)) && (await has(PICKER)))
      await clickSelector(INPUT)
      await evaluate(`document.querySelector('${INPUT}').select()`)
      await send('Input.insertText', { text: '2026. 10. 15. 오후 3:00' })
      await snap('de2_automation.png')
      await enter()
      check('★ Enter — 고르개만 닫고 포커스는 연 단추', (await gone(PICKER)) && (await has(EDITOR)) && (await focused(VALUE)), await activeWhere())
      await enter()
      await appears(INPUT)
      await focused(INPUT)
      await press('Escape')
      check('★ Esc 는 안쪽만 — 편집기는 남고 포커스는 연 단추', (await gone(PICKER)) && (await has(EDITOR)) && (await focused(VALUE)), await activeWhere())
      await save()
      const at = { start: '2026-10-15T15:00:00+09:00', time_zone: 'Asia/Seoul' }
      let got = await cellOf()
      check('★ 자동화에 시각을 넣어 저장한다', shape(got) === shape(at), JSON.stringify(got))

      // 있던 끝 · 시각은 열어 보고 저장하는 것만으로 사라지지 않는다
      const automation = (await listed())[0]
      const kept = { start: '2026-10-15T15:00:30+09:00', end: '2026-10-17T18:00:00+09:00', time_zone: 'Asia/Seoul' }
      const patched = await api('PATCH', `/data-sources/${db.dataSourceId}/automations/${automation.id}`, {
        actions: [{ type: 'edit_property', config: { v: 1, cells: [{ propertyId: due, value: { type: 'date', date: kept } }] } }],
      })
      check('전제 — 끝 있는 값으로 바꿨다', shape(await cellOf()) === shape(kept), `${patched.status} ${JSON.stringify(patched.body).slice(0, 400)}`)
      await openTable()
      await openPanel()
      await appears('[data-testid="db-automation-edit"]')
      await clickSelector('[data-testid="db-automation-edit"]')
      await appears(VALUE)
      check('다시 열면 끝 · 시각이 보인다',
        await waitFor(`(document.querySelector('${VALUE}')?.textContent ?? '') === '2026년 10월 15일 15:00 → 2026년 10월 17일 18:00'`, 5000),
        String(await evaluate(`document.querySelector('${VALUE}')?.textContent`)))
      await waitSteady(VALUE)
      await clickSelector(VALUE)
      await appears(INPUT)
      await focused(INPUT)
      await press('Escape')
      await focused(VALUE)
      await save()
      got = await cellOf()
      check('★ 열어 보고 저장해도 끝 · 시각 · 초가 그대로', shape(got) === shape(kept), JSON.stringify(got))
      // ── 버튼 블록의 설정 창(모달) — 고르개의 Tab 은 창의 포커스 가두기가 빼앗지 않는다 ──
      const page = (await api('POST', '/pages', { title: `DE-2 버튼 ${stamp}` })).body.page.id
      const line = randomUUID()
      await saveBody(page, { blocks: [{ id: line, type: 'button', title: [], properties: {}, format: {}, children: [] }] })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      const SETTINGS = '[data-testid="button-block-settings"]'
      const GEAR = `[data-block-id="${line}"] [data-testid="blk-button-settings"]`
      await appears(GEAR, 15000)
      await waitSteady(GEAR)
      await clickUntil(GEAR, `!!document.querySelector('${SETTINGS}')`)
      await waitFor(`document.querySelector('${SETTINGS} [data-testid="button-block-add-row-action"]')?.disabled === false`, 8000)
      await clickSelector(`${SETTINGS} [data-testid="button-block-add-row-action"]`)
      await waitFor(`[...(document.querySelector('${SETTINGS} [data-testid="button-block-target"]')?.options ?? [])].some((o) => o.value === '${db.dataSourceId}')`, 8000)
      await setSelect(`${SETTINGS} [data-testid="button-block-target"]`, db.dataSourceId)
      await appears(`${SETTINGS} [data-testid="button-block-add-value"]`)
      await clickSelector(`${SETTINGS} [data-testid="button-block-add-value"]`)
      await appears(`${SETTINGS} [data-testid="button-block-property"]`)
      await setSelect(`${SETTINGS} [data-testid="button-block-property"]`, due)
      const BUTTON_VALUE = `${SETTINGS} [data-testid="button-block-value"][aria-haspopup="dialog"]`
      await appears(BUTTON_VALUE)
      await waitSteady(BUTTON_VALUE)
      await clickSelector(BUTTON_VALUE)
      check('전제 — 설정 창의 고르개가 열리고 글 칸에 포커스', (await appears(INPUT)) && (await focused(INPUT)), `${await activeWhere()} ${await has(PICKER)}`)
      await snap('de2_button_block.png')
      await press('Tab')
      check('★ 모달 안의 고르개 — 가운데의 Tab 은 고르개 안에서 옮긴다',
        await evaluate(`document.querySelector('${PICKER}')?.contains(document.activeElement) === true`), await activeWhere())
      await press('Escape')
      check('★ Esc — 설정 창은 남고 포커스는 연 단추', (await gone(PICKER)) && (await has(SETTINGS)) && (await focused(BUTTON_VALUE)), await activeWhere())
      await clickSelector(`${SETTINGS} [data-testid="button-block-cancel"]`)

      check('DE-2 · 콘솔 오류가 없다', pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore).join(' | '))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
      await send('Emulation.setTimezoneOverride', { timezoneId: '' })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
