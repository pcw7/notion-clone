import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, block, check, clickSelector, ctx, evaluate, readBody, same, savePageBody, sectionIf, sectionThrew, send, snap, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('가져오기 — ZIP 안의 데이터베이스 (ZC-1 · F-09-12)')) { try {
    // 정본 [보강 ZC-1]. 데이터베이스가 든 페이지를 화면의 내보내기로 받아 그 ZIP 을 화면에서 다시 가져온다 — 표에 행 · 값이 서고, 행을 열면 본문
    // (속성 줄이 겹치지 않는다)이고, 결과 줄이 데이터베이스와 행 수를 말하며, 사이드바에 데이터베이스로 선다. 원본은 여기서 스스로 만든다.
    // E2E_PHOTOS 에 폴더를 주면 찍는다.
    const { importFiles } = await import(new URL('../../../src/lib/import/import.ts', import.meta.url).href)
    const { getDatabase } = await import(new URL('../../../src/lib/database/database.ts', import.meta.url).href)
    const { listRows } = await import(new URL('../../../src/lib/database/row.ts', import.meta.url).href)
    const x = String(Date.now()).slice(-7)
    const sourceTitle = `ZC 원본 ${x}`
    const databaseName = `ZC 할 일 ${x}`
    const downloads = mkdtempSync(join(tmpdir(), 'nc-e2e-zc1-'))
    const rowsOfDatabase = async (databaseId) => {
      const database = await getDatabase(ctx, databaseId)
      if (!database.ok) throw new Error(`데이터베이스를 읽지 못했다: ${databaseId}`)
      const rows = await listRows(ctx, database.value.dataSources[0].id)
      if (!rows.ok) throw new Error(`행을 읽지 못했다: ${databaseId}`)
      return rows.value.rows
    }

    try {
      const source = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
        method: 'POST', headers: authed, body: JSON.stringify({ title: sourceTitle }),
      })).json()).page.id
      const csv = `이름,수,날짜,완료,메모\n첫 작업 ${x},1200,2026-01-02,Yes,"첫 줄\n둘째 줄"\n둘째 작업 ${x},3,2026-02-03,No,\n`
      const made = await importFiles(ctx, [{ name: `${databaseName}.csv`, bytes: new TextEncoder().encode(csv) }], { parentPageId: source })
      if (!made.ok) throw new Error(`원본 데이터베이스를 만들지 못했다: ${made.reason}`)
      const [first] = await rowsOfDatabase(made.value.pages[0].id)
      const rowBody = await readBody(first.id)
      const saved = await savePageBody(ctx, first.id, { blocks: [block(randomUUID(), 'paragraph', `첫 작업의 본문 ${x}`)] }, { expectedVersion: rowBody.version })
      check('원본을 준비했다 — 데이터베이스(행 둘)와 행 본문', saved.ok, JSON.stringify(saved))

      // 화면의 내보내기로 받는다
      await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${source}` })
      await waitFor(`!!document.querySelector('[data-testid="export-button"]')`, 15000)
      await waitHydrated('[data-testid="export-button"]')
      for (let i = 0; i < 5 && !(await evaluate(`!!document.querySelector('[data-testid="export-panel"]')`)); i += 1) {
        await clickSelector('[data-testid="export-button"]')
        await waitFor(`!!document.querySelector('[data-testid="export-panel"]')`, 3000)
      }
      await waitFor(`!!document.querySelector('[data-testid="export-download"]')`, 15000)
      await clickSelector('[data-testid="export-download"]')
      let zipName = null
      for (let i = 0; i < 150 && zipName === null; i += 1) {
        zipName = readdirSync(downloads).find((name) => name === `${sourceTitle}.zip`) ?? null
        if (zipName === null) await sleep(100)
      }
      check('화면의 내보내기로 ZIP 을 받았다', zipName !== null, readdirSync(downloads).join(', ') || '(빈 폴더)')

      // 그 ZIP 을 화면에서 다시 가져온다
      const DIALOG = '[data-testid="import-dialog"]'
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitFor(`!!document.querySelector('[data-testid="sidebar-import"]')`, 15000)
      await waitHydrated('[data-testid="sidebar-import"]')
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('${DIALOG}')`)); i += 1) {
        await clickSelector('[data-testid="sidebar-import"]')
        await waitFor(`!!document.querySelector('${DIALOG}')`, 1500)
      }
      await send('DOM.enable')
      const rootId = (await send('DOM.getDocument', { depth: -1 })).root.nodeId
      const node = (await send('DOM.querySelector', { nodeId: rootId, selector: '[data-testid="import-files"]' })).nodeId
      await send('DOM.setFileInputFiles', { files: [join(downloads, zipName)], nodeId: node })
      await waitFor(`document.querySelector('[data-testid="import-submit"]')?.disabled === false`, 5000)
      await clickSelector('[data-testid="import-submit"]')
      const done = await waitFor(`!!document.querySelector('[data-testid="import-database-summary"]')`, 30000)
      const result = await evaluate(`({
          notice: document.querySelector('[data-testid="import-notice"]')?.textContent ?? null,
          summary: document.querySelector('[data-testid="import-database-summary"]')?.textContent ?? null,
          links: [...document.querySelectorAll('[data-testid="import-page-link"]')].map((a) => [a.textContent, a.getAttribute('href'), a.dataset.pageId]),
          error: document.querySelector('[data-testid="import-error"]')?.textContent ?? null })`)
      check('★ 결과 줄 — 페이지와 데이터베이스(행 수) · 알아본 유형 · 본문 수',
        done && result.notice === '1개 페이지와 1개 데이터베이스(행 2개)를 가져왔습니다.'
          && result.summary === '행 2개 · 열 5개 · 숫자 1 · 체크박스 1 · 날짜 1 · 본문 1개'
          && result.links.length === 2 && result.links[1][0] === `🗃️ ${databaseName}` && String(result.links[1][1]).startsWith(`/w/${workspaceId}/db/`),
        JSON.stringify(result))
      check('우리 백업을 되돌릴 때 건너뛴 것이 없다 — 보고서는 적지 않는다', await evaluate(`!document.querySelector('[data-testid="import-skipped"]')`))
      await snap('1-결과-줄.png')
      const importedPage = result.links[0]?.[2]
      const databaseId = result.links[1]?.[2]

      await clickSelector('[data-testid="import-page-link"][href*="/db/"]')
      const opened = await waitFor(`location.pathname === ${JSON.stringify(`/w/${workspaceId}/db/${databaseId}`)} && document.querySelectorAll('td[data-cell]').length === 10`, 20000)
      const cells = JSON.parse(String(await evaluate(`JSON.stringify([...document.querySelectorAll('td[data-cell]')].map((td) => {
          const box = td.querySelector('input[type="checkbox"]:not([data-testid="db-row-check"])')
          return [td.dataset.cell, box ? String(box.checked) : td.textContent.trim()] }))`)))
      const cell = (at) => String(cells.find(([key]) => key === at)?.[1] ?? '')
      check('★ 가져온 표에 행과 값이 있다 — 제목 · 숫자 · 날짜 · 체크박스 · 여러 줄 글',
        opened && cell('0:0').includes(`첫 작업 ${x}`) && cell('0:1').replace(/,/g, '') === '1200' && cell('0:2').includes('2026') && cell('0:3') === '✓'
          && cell('0:4').includes('첫 줄') && cell('0:4').includes('둘째 줄') && cell('1:0').includes(`둘째 작업 ${x}`) && cell('1:1') === '3' && cell('1:3') === '',
        JSON.stringify(cells))
      check('★ 사이드바에 데이터베이스로 선다 — 가져온 페이지 아래',
        await waitFor(`!!document.querySelector('[data-menu-row="${databaseId}"] a[href="/w/${workspaceId}/db/${databaseId}"]')`, 10000),
        String(await evaluate(`[...document.querySelectorAll('[data-menu-row] a')].map((a) => a.textContent).slice(-8).join(' | ')`)))
      await snap('2-가져온-표.png')

      const [imported] = await rowsOfDatabase(databaseId)
      const rowPath = JSON.stringify(`/w/${workspaceId}/${imported.id}`)
      await waitHydrated('[data-testid="db-row-open"]')
      for (let i = 0; i < 6 && !(await evaluate(`location.pathname === ${rowPath}`)); i += 1) {
        await clickSelector('[data-testid="db-row-open"]')
        await waitFor(`location.pathname === ${rowPath}`, 2000)
      }
      const bodyShown = await waitFor(`(document.querySelector('.blk-editor')?.textContent ?? '').includes(${JSON.stringify(`첫 작업의 본문 ${x}`)})`, 20000)
      const text = String(await evaluate(`document.querySelector('.blk-editor')?.textContent ?? ''`))
      check('★ 행을 열면 본문이 있다 — 속성 줄이 본문에 겹치지 않는다', bodyShown && !text.includes('수: ') && !text.includes('메모: '), JSON.stringify(text))
      await snap('3-행-본문.png')
      const imports = await readBody(importedPage)
      check('가져온 페이지의 본문에 데이터베이스 참조가 하나', same(imports.doc.blocks.map((b) => [b.type, b.id]), [['database', databaseId]]),
        JSON.stringify(imports.doc.blocks.map((b) => [b.type, b.id])))
    } finally {
      try {
        rmSync(downloads, { recursive: true, force: true })
      } catch {
        // 임시 폴더를 못 지워도 판정에는 상관없다
      }
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
