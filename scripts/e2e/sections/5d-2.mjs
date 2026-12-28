export default async function run(e2e) {
  const { api, BASE, check, clickSelector, clickUntil, ctx, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('값 슬롯 — 화면 (5d-2 · F-08-11)')) { try {
    // 버튼 설정의 값 칸 옆에서 출처를 고른다 — 날짜는 "지금", 숫자는 "누른 행의 수량". 출처 목록은 저장 검사와 같은 규칙(지금은 날짜에만 ·
    // 같은 타입끼리). 저장하면 서버에 동적 값으로 남고, 다시 열면 그대로 보이고, 누르면 그때의 값으로 채워진다.
    const stamp = Date.now()
    const setSelectAt = (selector, index, value) => evaluate(`(() => {
        const s = document.querySelectorAll(${JSON.stringify(selector)})[${index}]
        if (!s) return false
        s.value = ${JSON.stringify(value)}
        s.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      })()`)
    const db = (await api('POST', '/databases', { name: `값 슬롯 ${stamp}` })).body.database
    const ds = db.dataSourceId
    const prop = async (name, type) => (await api('POST', `/data-sources/${ds}/properties`, { name, type })).body.property.id
    const qty = await prop('수량', 'number')
    const copy = await prop('사본', 'number')
    const due = await prop('마감', 'date')
    const buttonId = await prop('채우기', 'button')
    const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: qty, value: { type: 'number', number: 7 } }] })).body.row.id
    const EDITOR = '[data-testid="db-button-editor"]'
    const MENU = `th:has([data-testid="db-column-menu"][aria-label="채우기 속성 메뉴"]) [data-testid="db-column-menu"]`
    const PROPERTY = `${EDITOR} [data-testid="db-button-property"]`
    const SOURCE = `${EDITOR} [data-testid="db-button-value-source"]`
    const openEditor = async () => {
      for (let i = 0; i < 6 && !(await evaluate(`!!document.querySelector('[data-testid="db-column-button"]')`)); i += 1) {
        await clickSelector(MENU)
        await waitFor(`!!document.querySelector('[data-testid="db-column-button"]')`, 2000)
      }
      await clickSelector('[data-testid="db-column-button"]')
      return waitFor(`!!document.querySelector('${EDITOR} [data-testid="db-button-add-action"]')`, 8000)
    }
    const optionsAt = (index) => evaluate(`[...(document.querySelectorAll('${SOURCE}')[${index}]?.options ?? [])].map((o) => o.value)`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector('tr[data-row-id="${row}"] [data-testid="db-button-cell"]')`, 15000)
    await openEditor()
    // ① 마감 ← 지금 · 사본 ← 누른 행의 수량
    await clickUntil(`${EDITOR} [data-testid="db-button-add-action"]`, `document.querySelectorAll('${PROPERTY}').length === 1`)
    await setSelectAt(PROPERTY, 0, due)
    await waitFor(`document.querySelectorAll('${SOURCE}')[0]?.querySelector('option[value="now"]') !== null`, 3000)
    const dueOptions = await optionsAt(0)
    await setSelectAt(SOURCE, 0, 'now')
    await clickSelector(`${EDITOR} [data-testid="db-button-add-value"]`)
    await waitFor(`document.querySelectorAll('${PROPERTY}').length === 2`, 3000)
    await setSelectAt(PROPERTY, 1, copy)
    await waitFor(`!!document.querySelectorAll('${SOURCE}')[1]?.querySelector('option[value="row:${qty}"]')`, 3000)
    const copyOptions = await optionsAt(1)
    await setSelectAt(SOURCE, 1, `row:${qty}`)
    const valueHidden = await evaluate(`document.querySelectorAll('${EDITOR} [data-testid="db-button-cell-value"] [data-testid="db-button-value"]').length === 0`)
    check('★ 출처 목록은 저장 검사와 같다 — 날짜엔 "지금", 숫자엔 "누른 행의 수량"(지금 없음) · 동적이면 값 칸이 없다',
      dueOptions.includes('now') && !copyOptions.includes('now') && copyOptions.includes(`row:${qty}`) && !copyOptions.includes(`row:${due}`) && valueHidden,
      JSON.stringify([dueOptions, copyOptions, valueHidden]))
    await clickSelector(`${EDITOR} [data-testid="db-button-save"]`)
    const closed = await waitFor(`!document.querySelector('${EDITOR}')`, 8000)
    const cells = (await api('GET', `/data-sources/${ds}/properties/${buttonId}/actions`)).body?.actions?.[0]?.config?.cells ?? []
    check('★ 저장하면 동적 값으로 남는다 — 마감 ← 지금 · 사본 ← 누른 행의 수량(서버)',
      closed && cells.length === 2 && cells[0].propertyId === due && cells[0].from?.kind === 'now'
        && cells[1].propertyId === copy && cells[1].from?.kind === 'row_property' && cells[1].from?.propertyId === qty,
      JSON.stringify(cells))

    // ② 다시 열면 그대로
    await openEditor()
    await waitFor(`document.querySelectorAll('${SOURCE}').length === 2`, 5000)
    const shown = await evaluate(`[...document.querySelectorAll('${SOURCE}')].map((s) => s.value)`)
    // 취소 — 글자로 찾는다(값 빼기 × 도 testid 가 없다)
    await evaluate(`[...document.querySelectorAll('${EDITOR} button')].find((b) => b.textContent.trim() === '취소')?.click()`)
    const cancelled = await waitFor(`!document.querySelector('${EDITOR}')`, 3000)
    check('다시 열면 출처가 그대로 보인다', cancelled && JSON.stringify(shown) === JSON.stringify(['now', `row:${qty}`]), JSON.stringify([cancelled, shown]))

    // ③ 누르면 그때의 값으로
    const before = Date.now()
    await clickSelector(`tr[data-row-id="${row}"] [data-testid="db-button-cell"]`)
    await waitFor(`(document.querySelector('tr[data-row-id="${row}"] [data-testid="db-button-result"]')?.textContent ?? '') === '완료'`, 10000)
    const filled = (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows?.find((r) => r.id === row)?.properties ?? {}
    const at = Date.parse(filled[due]?.date?.start ?? '')
    check('★ 누르면 그때의 값으로 — 마감은 지금 · 사본은 그 행의 수량(7)',
      filled[copy]?.number === 7 && at >= before - 5000 && at <= Date.now() + 5000,
      JSON.stringify([filled[due], filled[copy]]))

    // ④ 사람 속성 ← 누른 사람(VS-1) — 사람 속성은 출처가 "누른 사람" 하나뿐이고, 누르면 그 칸에 내가 들어간다
    const who = await prop('담당', 'people')
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector('tr[data-row-id="${row}"] [data-testid="db-button-cell"]')`, 15000)
    await openEditor()
    await waitFor(`document.querySelectorAll('${PROPERTY}').length === 2`, 5000)
    await clickSelector(`${EDITOR} [data-testid="db-button-add-value"]`)
    await waitFor(`document.querySelectorAll('${PROPERTY}').length === 3`, 3000)
    await setSelectAt(PROPERTY, 2, who)
    await waitFor(`!!document.querySelectorAll('${SOURCE}')[2]?.querySelector('option[value="actor"]')`, 3000)
    const whoOptions = await optionsAt(2)
    const whoLabel = await evaluate(`document.querySelectorAll('${SOURCE}')[2]?.selectedOptions?.[0]?.textContent ?? ''`)
    check('★ 사람 속성의 출처는 "누른 사람" 하나 — 고정 값 · 지금 · 행 속성은 없다',
      JSON.stringify(whoOptions) === JSON.stringify(['actor']) && whoLabel === '누른 사람', JSON.stringify([whoOptions, whoLabel]))
    await clickSelector(`${EDITOR} [data-testid="db-button-save"]`)
    await waitFor(`!document.querySelector('${EDITOR}')`, 8000)
    const actorCells = (await api('GET', `/data-sources/${ds}/properties/${buttonId}/actions`)).body?.actions?.[0]?.config?.cells ?? []
    check('★ 저장하면 담당 ← { kind: actor } 로 남는다(서버)',
      actorCells.length === 3 && actorCells[2].propertyId === who && actorCells[2].from?.kind === 'actor', JSON.stringify(actorCells))
    await evaluate(`(() => { const r = document.querySelector('tr[data-row-id="${row}"] [data-testid="db-button-result"]'); if (r) r.textContent = '' })()`)
    await clickSelector(`tr[data-row-id="${row}"] [data-testid="db-button-cell"]`)
    await waitFor(`(document.querySelector('tr[data-row-id="${row}"] [data-testid="db-button-result"]')?.textContent ?? '') === '완료'`, 10000)
    const pressed = (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows?.find((r) => r.id === row)?.properties ?? {}
    check('★ 누르면 담당 칸에 누른 사람(나)이 들어간다',
      pressed[who]?.people?.length === 1 && pressed[who].people[0].id === ctx.userId, JSON.stringify(pressed[who]))

    // ⑤ 수식(VS-2) — 숫자 속성 ← 수식: 출처에 "수식" 이 서고(선택지 · 상태엔 없다), 식을 적어 저장하면 누를 때 그 행의 속성으로 계산한 값이 들어간다
    const total = await prop('합계', 'number')
    const stage = await prop('단계', 'select')
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector('tr[data-row-id="${row}"] [data-testid="db-button-cell"]')`, 15000)
    await openEditor()
    await waitFor(`document.querySelectorAll('${PROPERTY}').length === 3`, 5000)
    await clickSelector(`${EDITOR} [data-testid="db-button-add-value"]`)
    await waitFor(`document.querySelectorAll('${PROPERTY}').length === 4`, 3000)
    await setSelectAt(PROPERTY, 3, total)
    await waitFor(`!!document.querySelectorAll('${SOURCE}')[3]?.querySelector('option[value="formula"]')`, 3000)
    const totalOptions = await optionsAt(3)
    await setSelectAt(SOURCE, 3, 'formula')
    const FORMULA = `${EDITOR} [data-testid="db-button-formula"]`
    await waitFor(`!!document.querySelector('${FORMULA}')`, 3000)
    await evaluate(`(() => {
        const input = document.querySelector('${FORMULA}')
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'prop("수량") * 3')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })()`)
    // 선택지 칸에는 "수식" 이 없다 — 한 칸 더 열어 본다
    await clickSelector(`${EDITOR} [data-testid="db-button-add-value"]`)
    await waitFor(`document.querySelectorAll('${PROPERTY}').length === 5`, 3000)
    await setSelectAt(PROPERTY, 4, stage)
    await waitFor(`document.querySelectorAll('${SOURCE}')[4]?.value === 'literal'`, 3000)
    const stageOptions = await optionsAt(4)
    check('★ 출처에 "수식" — 숫자엔 있고 선택지엔 없다 · 고르면 식 입력이 선다',
      totalOptions.includes('formula') && !stageOptions.includes('formula'), JSON.stringify([totalOptions, stageOptions]))
    await evaluate(`[...document.querySelectorAll('${EDITOR} button[aria-label="이 값 빼기"]')].at(-1)?.click()`)
    await clickSelector(`${EDITOR} [data-testid="db-button-save"]`)
    await waitFor(`!document.querySelector('${EDITOR}')`, 8000)
    const formulaCells = (await api('GET', `/data-sources/${ds}/properties/${buttonId}/actions`)).body?.actions?.[0]?.config?.cells ?? []
    check('★ 저장하면 합계 ← { kind: formula, expression } 으로 남는다(서버)',
      formulaCells.length === 4 && formulaCells[3].propertyId === total && formulaCells[3].from?.kind === 'formula' && formulaCells[3].from?.expression === 'prop("수량") * 3',
      JSON.stringify(formulaCells))
    await evaluate(`(() => { const r = document.querySelector('tr[data-row-id="${row}"] [data-testid="db-button-result"]'); if (r) r.textContent = '' })()`)
    await clickSelector(`tr[data-row-id="${row}"] [data-testid="db-button-cell"]`)
    await waitFor(`(document.querySelector('tr[data-row-id="${row}"] [data-testid="db-button-result"]')?.textContent ?? '') === '완료'`, 10000)
    const computed = (await api('GET', `/views/${db.defaultViewId}/rows`)).body?.rows?.find((r) => r.id === row)?.properties ?? {}
    check('★ 누르면 합계 칸이 계산값(수량 7 × 3 = 21)이 된다', computed[total]?.number === 21, JSON.stringify(computed[total]))
  } catch (thrown) { await sectionThrew(thrown) } }
}
