import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, key, openTab, sectionIf, sectionThrew, send, session, snap,
    textRun, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('있는 데이터베이스에 CSV 합치기 (CV-2 · F-09-12)')) { try {
    // 정본 [보강 CV-2]. 뷰 메뉴 → 파일 → 처음 짝 → 하나는 다른 속성으로 · 하나는 새 속성 · 하나는 건너뛰기 → 읽을 수 없는 수 → 넣으면 새로고침 없이
    // 표(와 다른 탭)에 행이 선다 · 원래 행은 그대로 · 되돌리기 · CP949 · 볼 수만 있는 사람. 자기 데이터를 스스로 만든다(API). E2E_PHOTOS 에 폴더를 주면 찍는다.
    const stamp = Date.now()
    const x = String(stamp).slice(-7)
    const db = (await api('POST', '/databases', { name: `CSV 합치기 ${x}`, privateTop: true })).body.database
    const view = db.defaultViewId
    const addProp = async (name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).body.property.id
    const numProp = await addProp('수', 'number')
    const selProp = await addProp('분류', 'select')
    const memoProp = await addProp('메모', 'rich_text')
    const noteProp = await addProp('비고', 'rich_text')
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    await api('POST', `/views/${view}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun('원래 행')] } },
      { propertyId: numProp, value: { type: 'number', number: 1 } },
    ] })
    const serverRows = async () => (await api('GET', `/views/${view}/rows`)).body?.rows ?? []
    const plain = (cell) => (cell?.title ?? cell?.rich_text ?? []).map((r) => r.plain_text).join('')
    const dir = mkdtempSync(join(tmpdir(), 'nc-e2e-cv2-'))
    const csv = join(dir, `매달-${x}.csv`)
    const excel = join(dir, `엑셀-${x}.csv`)
    writeFileSync(csv, `이름,수,분류,메모,새 정보,버릴 열\r\n합침 가,10,빨강,가의 메모,7,z\r\n합침 나,많음,파랑,나의 메모,8,z\r\n`)
    // "이름,값\r\n한글,똠" 의 CP949(CV-1 절과 같은 바이트)
    writeFileSync(excel, Buffer.from([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0xb0, 0xaa, 0x0d, 0x0a, 0xc7, 0xd1, 0xb1, 0xdb, 0x2c, 0x8c, 0x63, 0x0d, 0x0a]))

    const DIALOG = '[data-testid="csv-merge-dialog"]'
    const ROWS = `[...document.querySelectorAll('tbody tr[data-row-id]')].map((tr) => tr.textContent)`
    const rowCount = (n) => `document.querySelectorAll('tbody tr[data-row-id]').length === ${n}`
    const textOf = (testId) => evaluate(`document.querySelector('[data-testid="${testId}"]')?.textContent ?? null`)
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${view}` })
      await waitFor(`document.querySelectorAll('tbody tr[data-row-id]').length >= 1`, 20000)
      await waitHydrated('[data-testid="db-view-menu"]')
    }
    const openMerge = async () => {
      await waitSteady('[data-testid="db-view-menu"]')
      await clickSelector('[data-testid="db-view-menu"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-merge-csv"]')`, 5000)
      await clickSelector('[data-testid="db-view-merge-csv"]')
      return waitFor(`!!document.querySelector('${DIALOG}') && document.activeElement === document.querySelector('${DIALOG}')`, 10000)
    }
    const choose = async (path) => {
      await send('DOM.enable')
      const rootId = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: rootId, selector: '[data-testid="csv-merge-file"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: [path], nodeId: node })
      return waitFor(`document.querySelector('[data-testid="csv-merge-submit"]')?.disabled === false`, 15000)
    }
    const chosen = () => evaluate(`[...document.querySelectorAll('[data-testid="csv-merge-column"]')].map((tr) => {
        const s = tr.querySelector('select'); return tr.dataset.column + '→' + s.selectedOptions[0]?.textContent })`)
    const pick = async (column, value) => {
      await evaluate(`(() => { const s = document.querySelector('[data-testid="csv-merge-column"][data-column="${column}"] select')
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, ${JSON.stringify(value)})
          s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      await waitFor(`document.querySelector('[data-testid="csv-merge-submit"]')?.disabled === false`, 10000)
    }

    try {
      await open()
      const tab = await openTab(`${BASE}/w/${workspaceId}/db/${db.id}?v=${view}`)
      const tabReady = await tab.waitFor(rowCount(1), 20000)
      // 주 탭을 앞으로 — 뒤의 탭이 앞에 있으면 주 탭이 프레임을 받지 못한다
      await send('Page.bringToFront')
      check('★ 뷰 메뉴의 "CSV 합치기" → 창이 열리고 포커스가 창 안에 있다', await openMerge(), String(await evaluate(`document.activeElement?.outerHTML?.slice(0, 120)`)))
      await choose(csv)
      const first = await chosen()
      check('★ 처음 짝 — 이름이 같은 속성 · 짝이 없으면 새 속성',
        JSON.stringify(first) === JSON.stringify(['이름→이름', '수→수', '분류→분류', '메모→메모', '새 정보→새 속성으로 (숫자)', '버릴 열→새 속성으로 (텍스트)']), JSON.stringify(first))
      check('★ 읽을 수 없는 값의 수를 열에 적는다',
        String(await evaluate(`document.querySelector('[data-testid="csv-merge-column"][data-column="수"] [data-testid="csv-merge-unreadable"]')?.textContent ?? ''`)) === '읽을 수 없는 값 1개 — 비웁니다'
          && (await evaluate(`document.querySelectorAll('[data-testid="csv-merge-unreadable"]').length`)) === 1)
      await pick('메모', `p:${noteProp}`)
      await pick('버릴 열', 'skip')
      const after = await chosen()
      check('★ 짝 바꾸기 — 다른 속성으로 · 건너뛰기', after[3] === '메모→비고' && after[5] === '버릴 열→건너뛰기', JSON.stringify(after))
      check('표가 창 가로로 넘치지 않는다', await evaluate(`(() => { const d = document.querySelector('${DIALOG}'); return d.scrollWidth <= d.clientWidth })()`))
      await snap('cv2-preview.png')
      await clickSelector('[data-testid="csv-merge-submit"]')
      const done = await waitFor(`!!document.querySelector('[data-testid="csv-merge-done"]')`, 20000)
      const line = String(await textOf('csv-merge-done'))
      check('★ 결과 줄 — 더한 수 · 읽지 못해 비운 수 · 새 속성과 옵션 · 되돌리기',
        done && line.includes('CSV 에서 2개를 추가했습니다.') && line.includes('읽을 수 없는 값 1개는 비웠습니다(수 1개).') && line.includes('새 속성 1개 · 새 옵션 2개') && line.includes('되돌리기'), line)
      const shown = await waitFor(`${rowCount(3)} && [...document.querySelectorAll('th[data-property-id]')].some((th) => th.textContent.includes('새 정보'))`, 15000)
      const rows = await serverRows()
      check('★ 새로고침 없이 표에 행이 선다(맨 뒤에 파일 차례) · 원래 행은 그대로',
        shown && rows.map((r) => plain(r.properties[titleProp])).join() === '원래 행,합침 가,합침 나' && rows[0].properties[numProp]?.number === 1
          && rows[1].properties[numProp]?.number === 10 && (rows[2].properties[numProp]?.number ?? null) === null && plain(rows[1].properties[noteProp]) === '가의 메모'
          && plain(rows[1].properties[memoProp]) === '' && !!rows[2].properties[selProp]?.select,
        `${JSON.stringify(await evaluate(ROWS))} ${JSON.stringify(rows.map((r) => r.properties))}`.slice(0, 600))
      check('★ 다른 탭이 따라온다', tabReady && (await tab.waitFor(rowCount(3), 20000)))
      await snap('cv2-result.png')
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
      await snap('cv2-result-dark.png')
      await send('Emulation.setEmulatedMedia', { features: [] })

      await clickSelector('[data-testid="csv-merge-undo"]')
      check('★ 되돌리기 — 더한 행만 휴지통으로 · 원래 행은 남는다',
        (await waitFor(`(document.querySelector('[data-testid="csv-merge-undone"]')?.textContent ?? '') === '2개를 휴지통으로 보냈습니다.' && ${rowCount(1)}`, 15000))
          && (await serverRows()).length === 1,
        `${await textOf('csv-merge-undone')} ${JSON.stringify(await evaluate(ROWS))}`)
      await tab.close().catch(() => {})
      await send('Page.bringToFront')
      await key('Escape')
      check('★ Escape 로 닫고 포커스는 뷰 메뉴 단추로',
        await waitFor(`!document.querySelector('${DIALOG}') && document.activeElement?.getAttribute('data-testid') === 'db-view-menu'`, 5000),
        String(await evaluate(`document.activeElement?.outerHTML?.slice(0, 120)`)))

      await openMerge()
      await choose(excel)
      await snap('cv2-cp949.png')
      await clickSelector('[data-testid="csv-merge-submit"]')
      check('★ CP949 파일 — 한글 그대로 합친다(확장 영역의 글자까지)',
        await waitFor(`!!document.querySelector('[data-testid="csv-merge-done"]') && ${ROWS}.some((t) => t.includes('한글') && t.includes('똠'))`, 20000), JSON.stringify(await evaluate(ROWS)))
      await clickSelector('[data-testid="csv-merge-close"]')

      // ── 본문 안의 데이터베이스 ──
      const host = (await api('POST', '/pages', { title: `합치기 본문 ${x}`, privateTop: true })).body.page.id
      const inline = (await api('POST', `/pages/${host}/databases`, { name: `본문 장부 ${x}` })).body.database
      const BOX = `[data-block-id="${inline.id}"] .blk-database-preview`
      const inlineCsv = join(dir, `본문-${x}.csv`)
      writeFileSync(inlineCsv, '이름\n본문 합침\n')
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${host}` })
      await waitFor(`document.querySelector('${BOX}')?.dataset.state === 'ready'`, 20000)
      await waitSteady(`${BOX} [data-testid="db-view-menu"]`)
      await clickSelector(`${BOX} [data-testid="db-view-menu"]`)
      await waitFor(`!!document.querySelector('[data-testid="db-view-merge-csv"]')`, 5000)
      await clickSelector('[data-testid="db-view-merge-csv"]')
      await waitFor(`!!document.querySelector('${DIALOG}')`, 10000)
      await choose(inlineCsv)
      await clickSelector('[data-testid="csv-merge-submit"]')
      const inlineShown = await waitFor(`!!document.querySelector('[data-testid="csv-merge-done"]')
          && [...document.querySelectorAll('${BOX} tbody tr[data-row-id]')].some((tr) => tr.textContent.includes('본문 합침'))`, 20000)
      const activity = (await api('GET', `/pages/${host}/activity`)).body?.items ?? []
      check('★ 본문 안의 데이터베이스에도 합친다 — 그 자리의 표에 서고 페이지의 활동에 한 줄',
        inlineShown && activity.filter((item) => item.csvRows === 1).length === 1, `${inlineShown} ${JSON.stringify(activity.map((i) => [i.type, i.csvRows]))}`)
      await clickSelector('[data-testid="csv-merge-close"]')
      await api('POST', `/pages/${host}/trash`, {}).catch(() => {})

      const viewer = await joinAs(workspaceId, await createUser(`합치기 보기 ${x}`), 'member')
      await api('POST', `/pages/${db.id}/access`, { action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
      await browseAs(viewer.token)
      await open()
      await clickSelector('[data-testid="db-view-menu"]')
      await waitFor(`!!document.querySelector('[data-testid="db-view-menu-panel"]')`, 5000)
      const menu = await evaluate(`!!document.querySelector('[data-testid="db-view-menu-panel"]') && !document.querySelector('[data-testid="db-view-merge-csv"]')`)
      const form = new FormData()
      form.append('op', 'preview')
      form.append('file', new Blob(['이름\n몰래']), 'a.csv')
      const refused = await fetch(`${BASE}/api/workspaces/${workspaceId}/data-sources/${db.dataSourceId}/merge-csv`, {
        method: 'POST', headers: { origin: BASE, cookie: `nc_session=${viewer.token}` }, body: form,
      })
      check('★ 볼 수만 있으면 메뉴에 없고 라우트는 거부한다', menu === true && refused.status === 403, `${menu} ${refused.status}`)
    } finally {
      await browseAs(session)
      await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => {})
      await api('POST', `/pages/${db.id}/trash`, {}).catch(() => {})
      rmSync(dir, { recursive: true, force: true })
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
