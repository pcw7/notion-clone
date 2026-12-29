import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, clickUntil, createUser, evaluate, joinAs, json, key, resolveSessionContext, same, sectionIf,
    sectionThrew, send, session, src, waitFor, workspaceId,
  } = e2e

  if (sectionIf('뷰 내보내기 (VE-1 · F-04-26)')) { try {
    // 정본 §3.6 [보강 VE-0] · 66번 트랙 VE-1. 규칙(필터 · 정렬 · 숨긴 열 · 권한 · 상한)은 `view-csv.db.test.ts` 가 본다. 여기서는 표의 뷰 메뉴 →
    // "CSV 로 내보내기" → **브라우저가 실제로 CSV 를 받는** 길과 받은 파일의 글자(머리 차례 · 필터 · 정렬 · 숨긴 열)를 본다 · 정책이 막으면 메뉴가
    // 없다. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    const { createDatabase } = await import(src('database/database.ts'))
    const { addProperty } = await import(src('database/property.ts'))
    const { getSchema } = await import(src('database/property-schema.ts'))
    const { createRow } = await import(src('database/row.ts'))
    const { updateView } = await import(src('database/view.ts'))
    const { setViewColumn } = await import(src('database/view-column-settings.ts'))
    const { grantAccess, revokeAccess } = await import(src('permissions/acl.ts'))
    const { textRun } = await import(src('contracts/rich-text.ts'))
    const { withTransaction } = await import(src('db/tx.ts'))
    const { writeExportPolicyIn } = await import(src('workspace/security-policy.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`VE-1 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `VE-1 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const dbName = `내보낼 표 ${stamp}`
    const made = await createDatabase(bossCtx, { name: dbName })
    if (!made.ok) throw new Error(`표 준비 실패: ${made.reason}`)
    const db = made.value
    const ds = db.dataSourceId
    for (const [name, type] of [['점수', 'number'], ['메모', 'rich_text']]) {
      const added = await addProperty(bossCtx, ds, { name, type })
      if (!added.ok) throw new Error(`속성 준비 실패: ${added.reason}`)
    }
    const schema = await getSchema(bossCtx, ds)
    if (!schema.ok) throw new Error(`스키마 준비 실패: ${schema.reason}`)
    const idOf = (name) => schema.value.properties.find((p) => p.name === name).id
    const titleId = schema.value.properties.find((p) => p.type === 'title').id
    const [score, memo] = [idOf('점수'), idOf('메모')]
    for (const [name, n] of [['가', 10], ['나', 20], ['다', 30], ['라', 5]]) {
      const row = await createRow(bossCtx, ds, { cells: [
        { propertyId: titleId, value: { type: 'title', title: [textRun(name)] } },
        { propertyId: score, value: { type: 'number', number: n } },
        { propertyId: memo, value: { type: 'rich_text', rich_text: [textRun(`${name}의 메모`)] } },
      ] })
      if (!row.ok) throw new Error(`행 준비 실패: ${row.reason}`)
    }
    // 뷰: 점수 > 8 · 점수 내림차순 · 메모 숨김
    for (const r of [
      await updateView(bossCtx, db.defaultViewId, { filter: { property_id: score, operator: 'greater_than', value: 8 }, sorts: [{ property_id: score, direction: 'desc' }] }),
      await setViewColumn(bossCtx, db.defaultViewId, memo, { visible: false }),
    ]) if (!r.ok) throw new Error(`뷰 준비 실패: ${r.reason}`)
    const mate = await joinAs(ws, await createUser(`VE-1 보는 사람 ${stamp}`), 'member')
    for (const r of [
      await grantAccess(bossCtx, db.id, { type: 'user', id: boss.userId }, 'full_access'),
      await revokeAccess(bossCtx, db.id, { type: 'workspace_everyone' }),
      await grantAccess(bossCtx, db.id, { type: 'user', id: mate.userId }, 'view'),
    ]) if (!r.ok) throw new Error(`권한 준비 실패: ${JSON.stringify(r)}`)

    const downloads = mkdtempSync(join(tmpdir(), 'nc-e2e-view-csv-'))
    const DB_URL = `${BASE}/w/${ws}/db/${db.id}`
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
      await browseAs(boss.token)
      await send('Page.navigate', { url: DB_URL })
      check('표 화면이 열리고 뷰 메뉴가 있다', await waitFor(`!!document.querySelector('[data-testid="db-view-menu"]')`, 15000))
      // 화면이 살아나기(hydration) 전의 클릭은 버려진다 — 메뉴가 열릴 때까지 누른다
      for (let i = 0; i < 5; i += 1) {
        await clickSelector('[data-testid="db-view-menu"]')
        if (await waitFor(`!!document.querySelector('[data-testid="db-view-export-csv"]')`, 3000)) break
      }
      check('★ 뷰 메뉴에 "CSV 로 내보내기" 가 있다',
        await evaluate(`document.querySelector('[data-testid="db-view-export-csv"]')?.textContent?.trim()`) === 'CSV 로 내보내기')
      await clickSelector('[data-testid="db-view-export-csv"]')
      const file = await downloaded((name) => name === `${dbName} — 표.csv`)
      check('★ 브라우저가 CSV 를 디스크에 받는다 — 이름은 `<표> — <뷰>.csv`', file !== null, readdirSync(downloads).join(', ') || '(빈 폴더)')
      if (file) {
        const text = readFileSync(join(downloads, file), 'utf8')
        const lines = text.replace(/^﻿/, '').replace(/\r\n$/, '').split('\r\n')
        const header = lines[0].split(',')
        check('★ 받은 파일의 머리 — 제목이 첫째 · 점수 · 숨긴 메모는 없다', header[0] === '이름' && header.includes('점수') && !header.includes('메모'), lines[0])
        check('★ 필터(점수 > 8)를 통과한 행만 점수 내림차순으로 — 다 · 나 · 가(라 5 는 없다)',
          same(lines.slice(1).map((l) => l.split(',')[0]), ['다', '나', '가']), JSON.stringify(lines))
        check('숨긴 열의 값은 파일 어디에도 없다 · BOM 으로 시작한다', !text.includes('의 메모') && text.startsWith('﻿'))
      }
      check('메뉴를 누른 뒤에도 오류 문구가 없다', !(await evaluate(`!!document.querySelector('[data-testid="db-view-error"]')`)))

      // 정책이 막으면(멤버) 메뉴 자체가 없다 · 소유자는 그대로
      await withTransaction((tx) => writeExportPolicyIn(tx, ws, false))
      await browseAs(mate.token)
      await send('Page.navigate', { url: DB_URL })
      await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
      // 메뉴 자체는 남을 수 있다(OV-2 — 공유 탭에도 "내 뷰로 복제"가 선다) — 없는 것은 내보내기 항목이다
      await clickUntil('[data-testid="db-view-menu"]', `!!document.querySelector('[data-testid="db-view-menu-panel"]')`)
      check('★ 내보내기 정책이 막은 멤버에게는 뷰 메뉴의 내보내기가 없다', !(await evaluate(`!!document.querySelector('[data-testid="db-view-export-csv"]')`)))
      await key('Escape')
      const refused = await fetch(`${BASE}/api/workspaces/${ws}/views/${db.defaultViewId}/export`, { headers: { ...json, cookie: `nc_session=${mate.token}` } })
      check('★ 라우트도 막는다 — 403 export_disabled', refused.status === 403 && (await refused.json()).error === 'export_disabled')
      await withTransaction((tx) => writeExportPolicyIn(tx, ws, true))
      await send('Page.navigate', { url: DB_URL })
      await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
      for (let i = 0; i < 5; i += 1) {
        if (await waitFor(`!!document.querySelector('[data-testid="db-view-menu"]')`, 3000)) break
        await send('Page.navigate', { url: DB_URL })
      }
      check('다시 켜면 보기만 하는 멤버도 메뉴에서 내보낸다', await waitFor(`!!document.querySelector('[data-testid="db-view-menu"]')`, 8000))
    } finally {
      await withTransaction((tx) => writeExportPolicyIn(tx, ws, true)).catch(() => undefined)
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
