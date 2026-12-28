import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, createUser, ctx, evaluate, joinAs, key, sectionIf, sectionThrew, send, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('사람 필터 값 고르개 (6g-2b · F-03-07)')) { try {
    // 사람 속성의 필터 규칙 — 칩 · 패널이 값을 이름으로 그리고(첫 화면부터 — 서버가 이름을 준다), 값 칸을 누르면 칸의 고르개가 한 사람
    // 모양으로 열린다: 다른 사람을 고르면 바꾸고 닫힌다 · Esc 는 고르개만 닫는다 · 고른 사람을 다시 고르면 값이 빈다(그 규칙은 저장에서 빠진다).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `사람 필터 ${stamp}` })).body.database
    const view = db.defaultViewId
    const owner = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '담당', type: 'people' })).body.property.id
    const mateName = `필터 동료 ${stamp}`
    const mate = await joinAs(workspaceId, await createUser(mateName), 'member')
    const myName = (await api('GET', `/people?ids=${ctx.userId}`)).body?.names?.[ctx.userId]
    const assign = async (id) => {
      const row = (await api('POST', `/views/${view}/rows`, {})).body.row.id
      await api('PATCH', `/rows/${row}`, { cells: [{ propertyId: owner, value: { type: 'people', people: [{ id }] } }] })
      return row
    }
    const mateRow = await assign(mate.userId)
    const myRow = await assign(ctx.userId)
    await api('PATCH', `/views/${view}`, { filter: { property_id: owner, operator: 'contains', value: mate.userId } })
    // 서버의 필터에 든 사람(jsonb 는 키 순서를 바꾼다 — 문자열로 비교하지 않는다) · 필터가 없으면 'null'
    const serverFilter = async () => {
      const filter = (await api('GET', `/views/${view}`)).body?.view?.filter ?? null
      return filter === null ? 'null' : (filter.children ?? [filter]).map((c) => `${c.property_id === owner ? '담당' : c.property_id}:${c.operator}:${c.value}`).join(',')
    }
    const serverUntil = async (want, ms = 8000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if ((await serverFilter()) === want) return true
      return false
    }
    const rowIds = `[...document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]')].map((tr) => tr.dataset.rowId).join(',')`
    const chips = `[...document.querySelectorAll('[data-testid="db-filter-chip"]')].map((c) => c.textContent).join(' | ')`

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    const firstPaint = await waitFor(`!!document.querySelector('[data-testid="db-filter-chip"]')`, 15000)
    check('★ 칩이 사람 값을 이름으로 — 첫 화면부터(서버가 이름을 준다) · 그 사람이 든 행만',
      firstPaint && (await evaluate(chips)) === `담당 · 포함 · ${mateName}` && (await waitFor(`${rowIds} === ${JSON.stringify(mateRow)}`, 8000)),
      `${await evaluate(chips)} · ${await evaluate(rowIds)}`)

    for (let i = 0; i < 5 && !(await evaluate(`!!document.querySelector('[data-testid="db-filter-panel"]')`)); i += 1) {
      await clickSelector('[data-testid="db-filter-button"]')
      await waitFor(`!!document.querySelector('[data-testid="db-filter-panel"]')`, 2000)
    }
    const VALUE = '[data-testid="db-filter-panel"] [data-testid="db-filter-value"]'
    check('패널의 값 칸도 이름', (await evaluate(`document.querySelector('${VALUE}')?.textContent ?? '(없음)'`)) === mateName,
      await evaluate(`document.querySelector('${VALUE}')?.textContent ?? '(없음)'`))

    await clickSelector(VALUE)
    // 고르개는 몸으로 내보낸 층이다(10j-3b) — 필터 패널 밖에서 찾는다
    const opened = await waitFor(`document.activeElement?.matches('[data-testid="db-people-editor"] [data-testid="db-people-input"]')`, 5000)
    await key('Escape')
    const escOnly = await waitFor(`!document.querySelector('[data-testid="db-people-editor"]')`, 3000)
    check('값 칸을 누르면 고르개가 열리고 · Esc 는 고르개만 닫는다(필터 패널은 그대로)',
      opened && escOnly && (await evaluate(`!!document.querySelector('[data-testid="db-filter-panel"]')`)))

    await clickSelector(VALUE)
    await waitFor(`document.activeElement?.matches('[data-testid="db-people-input"]')`, 5000)
    await typeText(myName ?? '')
    await waitFor(`[...document.querySelectorAll('[data-testid="db-people-option"]')].some((o) => o.textContent.includes(${JSON.stringify(myName ?? '')}))`, 8000)
    await clickSelector(`[data-testid="db-people-option"]`)
    const swapped = await serverUntil(`담당:contains:${ctx.userId}`)
    check('★ 다른 사람을 고르면 그 사람으로 바뀌고 닫힌다 — 서버 필터 · 칩 · 행',
      swapped && (await waitFor(`!document.querySelector('[data-testid="db-people-editor"]')`, 3000)) &&
        (await waitFor(`${chips} === ${JSON.stringify(`담당 · 포함 · ${myName}`)} && ${rowIds} === ${JSON.stringify(myRow)}`, 8000)),
      `${await serverFilter()} · ${await evaluate(chips)} · ${await evaluate(rowIds)}`)

    await clickSelector(VALUE)
    await waitFor(`!!document.querySelector('[data-testid="db-people-option"][data-picked]')`, 8000)
    await clickSelector('[data-testid="db-people-option"][data-picked]')
    check('고른 사람을 다시 고르면 값이 빈다 — 그 규칙은 저장에서 빠진다(필터 없음 · 두 행)',
      (await serverUntil('null')) && (await waitFor(`${rowIds}.split(',').length === 2`, 8000)) &&
        (await evaluate(`document.querySelector('[data-testid="db-filter-panel"]')?.textContent.includes('값을 넣으면 적용됩니다')`)),
      `${await serverFilter()} · ${await evaluate(rowIds)}`)
    await clickSelector('[data-testid="db-filter-button"]')
  } catch (thrown) { await sectionThrew(thrown) } }
}
