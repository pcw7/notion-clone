export default async function run(e2e) {
  const { api, BASE, check, clickOn, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('속성 타입 바꾸기 — 화면 (2c-2 · F-03-14)')) { try {
    // 머리 메뉴의 "유형 바꾸기" — 값이 사라지는 칸이 있으면 개수와 함께 한 번 더 묻고, 확인하면 바뀌어 칸이 새 타입으로 그려진다.
    // 손실이 없으면 묻지 않고 바뀐다. 자기 데이터를 스스로 만든다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `타입 바꾸기 화면 ${stamp}` })).body.database
    const memo = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수량', type: 'rich_text' })).body.property.id
    for (const text of ['12', '약 3']) {
      await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: memo, value: { type: 'rich_text', rich_text: [textRun(text)] } }] })
    }
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 2`, 15000)
    const header = () => evaluate(`document.querySelector('th[data-property-id="${memo}"]')?.textContent ?? ''`)
    // 행의 칸만 — 표 아래 집계 줄(`tfoot` · 2d-2)의 칸도 같은 `data-property-id` 를 단다.
    const cellsOf = () => evaluate(`[...document.querySelectorAll('tbody td[data-property-id="${memo}"]')].map((td) => td.textContent.trim())`)

    await waitHydrated(`th[data-property-id="${memo}"] [data-testid="db-column-menu"]`) // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
    await clickOn(`th[data-property-id="${memo}"] [data-testid="db-column-menu"]`)
    await waitFor(`!!document.querySelector('[data-testid="db-column-convert"]')`, 3000)
    await clickOn('[data-testid="db-column-convert"]')
    check('★ "유형 바꾸기"가 바꿀 수 있는 유형을 보인다 — 지금 유형은 없다',
      await waitFor(`!!document.querySelector('[data-testid="db-column-convert-number"]') && !document.querySelector('[data-testid="db-column-convert-rich_text"]')`, 3000))
    await clickOn('[data-testid="db-column-convert-number"]')
    check('★ 값이 사라지는 칸이 있으면 개수와 함께 한 번 더 묻는다 — 아직 바뀌지 않았다',
      (await waitFor(`(document.querySelector('[data-testid="db-column-convert-confirm"]')?.textContent ?? '').includes('1개 칸의 값이 사라집니다')`, 5000))
        && (await header()).includes('텍스트'),
      await evaluate(`document.querySelector('[data-testid="db-column-convert-confirm"]')?.textContent ?? '(없음)'`))
    await clickOn('[data-testid="db-column-convert-confirm-button"]')
    check('★ 확인하면 바뀌고 칸이 숫자로 그려진다 — 읽히지 않던 칸은 빈 칸',
      await waitFor(`(document.querySelector('th[data-property-id="${memo}"]')?.textContent ?? '').includes('숫자')
          && JSON.stringify([...document.querySelectorAll('tbody td[data-property-id="${memo}"]')].map((td) => td.textContent.trim())) === JSON.stringify(['12', ''])`, 10000),
      JSON.stringify({ header: await header(), cells: await cellsOf() }))

    await clickOn(`th[data-property-id="${memo}"] [data-testid="db-column-menu"]`)
    await waitFor(`!!document.querySelector('[data-testid="db-column-convert"]')`, 3000)
    await clickOn('[data-testid="db-column-convert"]')
    await waitFor(`!!document.querySelector('[data-testid="db-column-convert-rich_text"]')`, 3000)
    await clickOn('[data-testid="db-column-convert-rich_text"]')
    check('★ 손실이 없으면 묻지 않고 바뀐다 — 숫자 → 텍스트',
      await waitFor(`(document.querySelector('th[data-property-id="${memo}"]')?.textContent ?? '').includes('텍스트') && !document.querySelector('[data-testid="db-column-convert-confirm"]')`, 10000),
      JSON.stringify({ header: await header(), cells: await cellsOf() }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
