export default async function run(e2e) {
  const { api, BASE, check, clickOn, evaluate, key, sectionIf, sectionThrew, send, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('속성 의존 — 지우기 · 유형 바꾸기 전에 알린다 (2j-1 · F-03-13)')) { try {
    // 머리 메뉴의 "속성 삭제" · "유형 바꾸기"를 열면 그 속성을 읽는 수식 · 롤업(다른 표의 것은 그 표 이름과 함께)을 알린다. 읽는 것이
    // 없으면 아무것도 말하지 않는다. 권한(볼 수 없는 표의 롤업은 개수만) · 휴지통 · 순서는 DB 검사가 본다.
    const stamp = Date.now()
    const tasks = (await api('POST', '/databases', { name: `작업 ${stamp}` })).body.database
    const projects = (await api('POST', '/databases', { name: `프로젝트 ${stamp}` })).body.database
    const tprops = `/data-sources/${tasks.dataSourceId}/properties`
    const qty = (await api('POST', tprops, { name: '수량', type: 'number' })).body.property.id
    const memo = (await api('POST', tprops, { name: '메모', type: 'rich_text' })).body.property.id
    await api('POST', tprops, { name: '금액', type: 'formula', expression: 'prop("수량") * 1000' })
    const rel = (await api('POST', `/data-sources/${tasks.dataSourceId}/relations`, {
      name: '프로젝트', targetDataSourceId: projects.dataSourceId, twoWay: { name: '작업들' },
    })).body
    await api('POST', `/data-sources/${projects.dataSourceId}/rollups`, {
      name: '총 수량', relationPropertyId: rel?.syncedPropertyId ?? rel?.property?.config?.synced_property_id, targetPropertyId: qty, function: 'sum',
    })

    const listed = await api('GET', `${tprops}/${qty}/dependents`)
    check('★ API — 수량을 읽는 것: 이 표의 수식 · 다른 표의 롤업(그 표 이름과 함께)',
      listed.status === 200 && JSON.stringify(listed.body?.dependents?.map((d) => [d.name, d.type, d.tableName]))
        === JSON.stringify([['금액', 'formula', null], ['총 수량', 'rollup', `프로젝트 ${stamp}`]]) && listed.body?.hidden === 0,
      JSON.stringify(listed))

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${tasks.id}` })
    await waitFor(`!!document.querySelector('[data-testid="db-table"]')`, 15000)
    const noteText = () => evaluate(`document.querySelector('[data-testid="db-column-dependents"]')?.textContent ?? null`)
    const openMenuItem = async (propertyId, item) => {
      await waitHydrated(`th[data-property-id="${propertyId}"] [data-testid="db-column-menu"]`) // 서버가 그린 단추 — React 가 붙기 전의 클릭은 버려진다(10n-11)
      await clickOn(`th[data-property-id="${propertyId}"] [data-testid="db-column-menu"]`)
      await clickOn(`[data-testid="${item}"]`)
    }
    // 단계를 바꾸면 누른 항목이 사라져 포커스가 패널 밖으로 간다 — Escape 대신 메뉴 단추를 다시 눌러 닫는다
    const closeMenu = async (propertyId) => {
      await clickOn(`th[data-property-id="${propertyId}"] [data-testid="db-column-menu"]`)
      await waitFor(`!document.querySelector('[data-testid="db-column-menu-panel"]')`, 3000)
    }

    await openMenuItem(qty, 'db-column-delete')
    check('★ "속성 삭제"를 열면 읽는 수식 · 롤업을 알린다 — 다른 표 이름과 지우면 어떻게 되는지',
      await waitFor(`(() => {
          const t = document.querySelector('[data-testid="db-column-dependents"]')?.textContent ?? ''
          return t.includes('‘금액’ 수식') && t.includes('‘총 수량’ 롤업') && t.includes('프로젝트 ${stamp}') && t.includes('오류가 됩니다')
        })()`, 8000),
      await noteText())
    // 알림은 "삭제" 단추 **아래**에 선다 — 위에 서면 읽는 중 줄이 사라지거나 알림이 서면서 단추가 움직여 누르려던 자리를 빗나간다
    // (#230 의 전체 판에서 W8-b 의 "속성을 지우면 머리에서 빠진다"가 그렇게 떨어졌다). 시간에 기대지 않게 자리로 본다.
    check('★ 알림은 "삭제" 단추 아래에 선다(단추가 움직이지 않는다)',
      await evaluate(`(() => {
          const b = document.querySelector('[data-testid="db-column-delete-confirm"]')?.getBoundingClientRect()
          const n = document.querySelector('[data-testid="db-column-dependents"]')?.getBoundingClientRect()
          return !!b && !!n && n.top >= b.bottom
        })()`))
    await closeMenu(qty)

    await openMenuItem(qty, 'db-column-convert')
    check('★ "유형 바꾸기"를 열어도 알린다 — 맞지 않는 것은 오류가 된다',
      await waitFor(`(document.querySelector('[data-testid="db-column-convert-list"] [data-testid="db-column-dependents"]')?.textContent ?? '').includes('맞지 않는 것은 오류')`, 8000),
      await noteText())
    await closeMenu(qty)

    await openMenuItem(memo, 'db-column-delete')
    check('읽는 것이 없으면 아무것도 말하지 않는다(확인이 끝난 뒤)',
      (await waitFor(`!!document.querySelector('[data-testid="db-column-delete-confirm"]') && !document.querySelector('[data-testid="db-column-dependents-loading"]')`, 8000))
        && (await noteText()) === null,
      await noteText())
    // 단계를 바꿔도(누른 항목이 사라져도) Escape 로 닫힌다 — 포커스가 패널에 남는다
    await key('Escape')
    check('★ 지우기 단계에서도 Escape 로 메뉴가 닫힌다(포커스가 패널에 남는다)',
      await waitFor(`!document.querySelector('[data-testid="db-column-menu-panel"]')`, 3000),
      await evaluate(`document.activeElement?.outerHTML.slice(0, 80) ?? null`))
  } catch (thrown) { await sectionThrew(thrown) } }
}
