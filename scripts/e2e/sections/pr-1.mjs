export default async function run(e2e) {
  const { api, BASE, check, clickOn, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('지운 속성 되살리기 (PR-1 · F-03-02)')) { try {
    // 컬럼 메뉴로 지운 속성을 "속성" 패널의 "지운 속성"에서 되살린다 — 컬럼과 **원래 셀 값**이 돌아오고 목록에서 빠진다. 이름이 겹치면 거부 알림.
    // 규칙(최근 것부터 · 권한 · 상한 · 겹침 거부)은 DB 검사(`property-restore-list.db.test.ts`)가 본다. 자기 데이터를 스스로 만든다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `되살리기 ${stamp}` })).body.database
    const view = db.defaultViewId
    const props = `/data-sources/${db.dataSourceId}/properties`
    const memo = (await api('POST', props, { name: '메모', type: 'rich_text' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const row = (await api('POST', `/views/${view}/rows`, {
      cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun('첫 행')] } },
        { propertyId: memo, value: { type: 'rich_text', rich_text: [textRun('원래값-PR1')] } },
      ],
    })).body.row.id
    const cellText = () => evaluate(`document.querySelector('tr[data-row-id="${row}"] td[data-property-id="${memo}"]')?.textContent ?? null`)
    const openPanel = async () => {
      // 패널을 여는 첫 클릭은 하이드레이션 전이면 버려진다 — 설 때까지 3번까지 다시 누른다
      for (let i = 0; i < 3; i += 1) {
        await waitHydrated('[data-testid="db-properties-button"]')
        await clickOn('[data-testid="db-properties-button"]')
        if (await waitFor(`!!document.querySelector('[data-testid="db-properties-panel"]')`, 3000)) return true
      }
      return false
    }
    const openDeleted = async () => {
      if (!(await waitFor(`!!document.querySelector('[data-testid="db-deleted-properties-toggle"]')`, 8000))) return false
      await clickOn('[data-testid="db-deleted-properties-toggle"]')
      return waitFor(`!!document.querySelector('[data-testid="db-deleted-properties-list"], [data-testid="db-deleted-properties-empty"], [data-testid="db-deleted-properties-error"]')`, 8000)
    }
    const deletedNames = () => evaluate(`[...document.querySelectorAll('[data-testid="db-deleted-property-name"]')].map((e) => e.textContent)`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
    check('처음에는 메모 컬럼과 값이 보인다',
      await waitFor(`!!document.querySelector('th[data-property-id="${memo}"]')`, 8000) && ((await cellText()) ?? '').includes('원래값-PR1'), String(await cellText()))

    // ── 컬럼 메뉴로 지운다 ──
    await waitHydrated(`th[data-property-id="${memo}"] [data-testid="db-column-menu"]`)
    await clickOn(`th[data-property-id="${memo}"] [data-testid="db-column-menu"]`)
    await clickOn('[data-testid="db-column-delete"]')
    await waitFor(`!!document.querySelector('[data-testid="db-column-delete-confirm"]') && !document.querySelector('[data-testid="db-column-dependents-loading"]')`, 8000)
    await clickOn('[data-testid="db-column-delete-confirm"]')
    check('★ 지우면 메모 컬럼이 사라진다',
      await waitFor(`!document.querySelector('th[data-property-id="${memo}"]')`, 10000))

    // ── "지운 속성"에서 되살린다 ──
    check('속성 패널이 선다', await openPanel())
    check('★ "지운 속성"을 열면 지운 이름이 있다',
      (await openDeleted()) && (await deletedNames()).includes('메모'), JSON.stringify(await deletedNames()))
    await clickOn(`[data-testid="db-deleted-property"][data-property-id="${memo}"] [data-testid="db-restore-property"]`)
    check('★ 되살리면 컬럼과 원래 셀 값이 돌아온다',
      await waitFor(`!!document.querySelector('th[data-property-id="${memo}"]')
          && (document.querySelector('tr[data-row-id="${row}"] td[data-property-id="${memo}"]')?.textContent ?? '').includes('원래값-PR1')`, 15000),
      String(await cellText()))
    check('★ 되살린 속성은 목록에서 빠지고 "지운 속성이 없습니다" 가 선다',
      await waitFor(`!document.querySelector('[data-testid="db-deleted-property"][data-property-id="${memo}"]')
          && !!document.querySelector('[data-testid="db-deleted-properties-empty"]')`, 5000),
      JSON.stringify(await deletedNames()))

    await send('Page.reload')
    await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
    check('★ 새로고침해도 컬럼과 값이 남는다',
      await waitFor(`!!document.querySelector('th[data-property-id="${memo}"]')
          && (document.querySelector('tr[data-row-id="${row}"] td[data-property-id="${memo}"]')?.textContent ?? '').includes('원래값-PR1')`, 10000))
    check('새로고침 뒤에도 목록은 비어 있다', (await openPanel()) && (await openDeleted()) && (await deletedNames()).length === 0, JSON.stringify(await deletedNames()))

    // ── 같은 이름이 살아 있으면 거부하고 말해 준다 ──
    const old = (await api('POST', props, { name: '겹침', type: 'rich_text' })).body.property.id
    await api('DELETE', `${props}/${old}`)
    await api('POST', props, { name: '겹침', type: 'rich_text' })
    await send('Page.reload')
    await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
    await openPanel()
    await openDeleted()
    await clickOn(`[data-testid="db-deleted-property"][data-property-id="${old}"] [data-testid="db-restore-property"]`)
    check('★ 이름이 겹치면 되살리지 않고 이름을 바꾸라고 알린다',
      await waitFor(`(document.querySelector('[data-testid="db-deleted-properties-error"]')?.textContent ?? '').includes('이름을 바꾼 뒤 되살리세요')`, 8000)
        && await evaluate(`!!document.querySelector('[data-testid="db-deleted-property"][data-property-id="${old}"]')`),
      await evaluate(`document.querySelector('[data-testid="db-deleted-properties-error"]')?.textContent ?? null`))
  } catch (thrown) { await sectionThrew(thrown) } }
}
