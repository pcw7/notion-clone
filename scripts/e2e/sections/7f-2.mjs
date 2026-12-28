import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { api, BASE, check, pressLockToggle, sectionIf, sectionThrew, send, textRun, waitFor, workspaceId } = e2e

  if (sectionIf('데이터베이스 잠금 (7f-2 · F-06-16)')) { try {
    // 소유자(브라우저)가 표를 잠그면 구조 화면(뷰 더하기 · 열 더하기)이 사라지고 구조 요청은 409 `locked` 다. 행과 값은 그대로
    // 고친다. 행 페이지를 잠그면 그 행의 셀만 막힌다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `잠글 표 ${stamp}` })).body.database
    const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const titleCell = (text) => ({ propertyId: titleProp, value: { type: 'title', title: [textRun(text)] } })
    const rowId = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [titleCell(`첫 행 ${stamp}`)] })).body.row.id
    const otherRowId = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [titleCell(`둘째 행 ${stamp}`)] })).body.row.id
    const STRUCTURE = `!!document.querySelector('[data-testid="db-view-add"]') && !!document.querySelector('[data-testid="db-add-column"]')`
    // 열 더하기는 사라진다. "+" 는 남는다(OV-2) — 잠겨도 나만 보는 뷰는 더할 수 있다(창은 고르기 · 폼 없이 한 줄과 종류뿐 — OV-2 절이 본다)
    const NO_STRUCTURE = `!document.querySelector('[data-testid="db-add-column"]')`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    check('전제 — 잠그기 전에는 뷰 더하기 · 열 더하기가 있고 "잠그기" 버튼이 있다',
      await waitFor(`${STRUCTURE} && (document.querySelector('[data-testid="page-lock-toggle"]')?.textContent ?? '') === '잠그기'`, 15000))

    const locked = await pressLockToggle('잠그기', `!!document.querySelector('[data-testid="page-locked"]')`)
    check('★ "잠그기"를 누르면 "잠김"이 서고 구조 화면(뷰 더하기 · 열 더하기)이 사라진다 — 행 더하기는 남는다',
      locked && (await waitFor(`${NO_STRUCTURE} && !!document.querySelector('[data-testid="db-add-row"]')`, 10000)))

    const addProp = await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '잠긴 뒤의 속성', type: 'number' })
    const addView = await api('POST', `/databases/${db.id}/views`, { name: '잠긴 뒤의 뷰' })
    const rename = await api('PATCH', `/databases/${db.id}`, { name: '잠긴 뒤의 이름' })
    check('★ 구조 요청은 409 locked 다 — 속성 · 뷰 · 이름',
      [addProp, addView, rename].every((r) => r.status === 409 && r.body?.error === 'locked'),
      JSON.stringify([addProp, addView, rename].map((r) => [r.status, r.body?.error])))
    const newRow = await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [titleCell('잠긴 표의 새 행')] })
    const edit = await api('PATCH', `/rows/${rowId}`, { cells: [titleCell('잠긴 표에서 고친 제목')] })
    check('★ 행과 값은 그대로 고친다 — 행 만들기(201) · 셀 고치기', newRow.status === 201 && edit.status === 200,
      JSON.stringify([newRow.status, edit.status]))

    const rowLock = await api('PUT', `/pages/${rowId}/lock`)
    const lockedCell = await api('PATCH', `/rows/${rowId}`, { cells: [titleCell('잠긴 행을 고친 제목')] })
    const otherCell = await api('PATCH', `/rows/${otherRowId}`, { cells: [titleCell('다른 행은 고친다')] })
    check('★ 행 페이지를 잠그면 그 행의 셀만 409 locked — 다른 행은 고친다',
      rowLock.status === 200 && lockedCell.status === 409 && lockedCell.body?.error === 'locked' && otherCell.status === 200,
      JSON.stringify([rowLock.status, lockedCell.status, otherCell.status]))

    const unlocked = await pressLockToggle('잠금 풀기', `!document.querySelector('[data-testid="page-locked"]')`)
    check('★ "잠금 풀기"를 누르면 구조 화면이 돌아온다', unlocked && (await waitFor(STRUCTURE, 10000)))
    const afterUnlock = await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '풀린 뒤의 속성', type: 'number' })
    check('풀린 뒤에는 속성을 더한다', afterUnlock.status === 200 || afterUnlock.status === 201, String(afterUnlock.status))
    await sleep(1500)
  } catch (thrown) { await sectionThrew(thrown) } }
}
