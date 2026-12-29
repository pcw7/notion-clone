import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, json, resolveSessionContext, same, sectionIf, sectionThrew, send,
    session, src, waitFor, workspaceId,
  } = e2e

  if (sectionIf('뷰 내보내기 — ZIP (VE-2 · F-04-26)')) { try {
    // 정본 §3.6 [보강 VE-0] ⑧ · 66번 트랙 VE-2. 규칙(루트만 뷰를 따른다 · 행 Markdown = CSV 의 행 · 검증 · 상한)은 `view-zip.db.test.ts` 가 본다.
    // 여기서는 표 화면의 내보내기 → "데이터베이스 행" 고르기 → **요약 글이 걸러진 행 수를 말하고** → 브라우저가 받은 ZIP 의 항목 이름을 본다.
    // 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    const { createDatabase } = await import(src('database/database.ts'))
    const { addProperty } = await import(src('database/property.ts'))
    const { getSchema } = await import(src('database/property-schema.ts'))
    const { createRow } = await import(src('database/row.ts'))
    const { createView, updateView } = await import(src('database/view.ts'))
    const { textRun } = await import(src('contracts/rich-text.ts'))
    const { findPython, runPythonJson } = await import(src('testing/external-tools.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`VE-2 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `VE-2 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const dbName = `내보낼 표 ${stamp}`
    const made = await createDatabase(bossCtx, { name: dbName })
    if (!made.ok) throw new Error(`표 준비 실패: ${made.reason}`)
    const db = made.value
    const ds = db.dataSourceId
    const added = await addProperty(bossCtx, ds, { name: '점수', type: 'number' })
    if (!added.ok) throw new Error(`속성 준비 실패: ${added.reason}`)
    const schema = await getSchema(bossCtx, ds)
    if (!schema.ok) throw new Error(`스키마 준비 실패: ${schema.reason}`)
    const score = schema.value.properties.find((p) => p.name === '점수').id
    const titleId = schema.value.properties.find((p) => p.type === 'title').id
    for (const [name, n] of [['가', 10], ['나', 20], ['다', 30], ['라', 5]]) {
      const row = await createRow(bossCtx, ds, { cells: [
        { propertyId: titleId, value: { type: 'title', title: [textRun(name)] } },
        { propertyId: score, value: { type: 'number', number: n } },
      ] })
      if (!row.ok) throw new Error(`행 준비 실패: ${row.reason}`)
    }
    // 둘째 탭 "높은 점수": 점수 > 8 — 첫 탭(기본 뷰)은 필터 없이 4행이다
    const second = await createView(bossCtx, db.id, { name: '높은 점수' })
    if (!second.ok) throw new Error(`뷰 준비 실패: ${second.reason}`)
    const filtered = await updateView(bossCtx, second.value.id, { filter: { property_id: score, operator: 'greater_than', value: 8 }, sorts: [{ property_id: score, direction: 'desc' }] })
    if (!filtered.ok) throw new Error(`뷰 준비 실패: ${filtered.reason}`)

    const python = findPython()
    const readZip = (file) => python === null
      ? { bad: 'python 없음', names: [], error: 'python 을 찾지 못해 받은 ZIP 을 읽지 못했다' }
      : runPythonJson(python, [
          'import sys, json, zipfile',
          'z = zipfile.ZipFile(sys.argv[1])',
          'print(json.dumps({"bad": z.testzip(), "names": [i.filename for i in z.infolist()]}))',
        ].join('\n'), [file])
    const downloads = mkdtempSync(join(tmpdir(), 'nc-e2e-view-zip-'))
    try {
      await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
      const downloaded = async (match) => {
        for (let i = 0; i < 150; i += 1) {
          const found = readdirSync(downloads).find((name) => match(name))
          if (found) return found
          await sleep(100)
        }
        return null
      }
      const summaryText = () => evaluate(`document.querySelector('[data-testid="export-summary"]')?.textContent ?? ''`)
      await browseAs(boss.token)
      // 지금 보는 뷰 = 둘째 탭(`?v=`)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/db/${db.id}?v=${second.value.id}` })
      check('표 화면이 열리고 내보내기 버튼이 있다', await waitFor(`!!document.querySelector('[data-testid="export-button"]')`, 15000))
      // 화면이 살아나기(hydration) 전의 클릭은 버려진다 — 패널이 열릴 때까지 누른다
      for (let i = 0; i < 5; i += 1) {
        await clickSelector('[data-testid="export-button"]')
        if (await waitFor(`!!document.querySelector('[data-testid="export-panel"]')`, 3000)) break
      }
      check('★ 패널에 "데이터베이스 행" 고르기가 있다 — 모든 행(백업)이 기본',
        await waitFor(`document.querySelector('[data-testid="export-rows"]')?.textContent?.includes('데이터베이스 행') && document.querySelector('[data-testid="export-rows-all"]')?.checked === true`, 8000))
      check('백업 요약은 행 4개(걸러지지 않는다) · 뷰 행 문구가 없다',
        await waitFor(`/행 4/.test(document.querySelector('[data-testid="export-summary"]')?.textContent ?? '') && !document.querySelector('[data-testid="export-view-rows"]')`, 15000), await summaryText())

      await clickSelector('[data-testid="export-rows-current"]')
      check('★ "지금 보는 뷰"를 고르면 요약이 걸러진 행 수를 말한다 — 행 3 · 선택한 뷰의 행 3개',
        await waitFor(`/행 3/.test(document.querySelector('[data-testid="export-summary"]')?.textContent ?? '') && document.querySelector('[data-testid="export-view-rows"]')?.textContent?.includes('3개')`, 15000), await summaryText())
      await clickSelector('[data-testid="export-download"]')
      const zipName = await downloaded((name) => name === `${dbName}.zip`)
      check('★ 브라우저가 ZIP 을 디스크에 받는다', zipName !== null, readdirSync(downloads).join(', ') || '(빈 폴더)')
      if (zipName) {
        const zip = readZip(join(downloads, zipName))
        check('★ 받은 ZIP — 걸러진 행(라)은 파일이 없다: CSV · 가 · 나 · 다 · 보고서만',
          zip.bad === null && same([...zip.names].sort(), [`${dbName}.csv`, `${dbName}/가.md`, `${dbName}/나.md`, `${dbName}/다.md`, '_export_report.json'].sort()),
          zip.error ?? JSON.stringify(zip.names))
      }

      // 기본 뷰(첫 탭 · 필터 없음) → 4행
      await clickSelector('[data-testid="export-rows-default"]')
      check('"기본 뷰"를 고르면 첫 탭의 행 4개', await waitFor(`/행 4/.test(document.querySelector('[data-testid="export-summary"]')?.textContent ?? '') && document.querySelector('[data-testid="export-view-rows"]')?.textContent?.includes('4개')`, 15000), await summaryText())
      // 모든 행(백업)으로 돌아간다
      await clickSelector('[data-testid="export-rows-all"]')
      check('"모든 행"으로 돌아가면 뷰 행 문구가 사라진다', await waitFor(`/행 4/.test(document.querySelector('[data-testid="export-summary"]')?.textContent ?? '') && !document.querySelector('[data-testid="export-view-rows"]')`, 15000), await summaryText())
      // 서버도 거른다 — 다른 데이터베이스의 뷰는 404
      const refused = await fetch(`${BASE}/api/workspaces/${ws}/export/summary?root=${db.id}&view=${randomUUID()}`, { headers: asBoss })
      check('★ 이 데이터베이스의 뷰가 아닌 view 는 404', refused.status === 404, String(refused.status))
    } finally {
      await send('Browser.setDownloadBehavior', { behavior: 'default' }).catch(() => undefined)
      await browseAs(session).catch(() => undefined)
      try {
        rmSync(downloads, { recursive: true, force: true })
      } catch {
        /* 임시 폴더 */
      }
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
