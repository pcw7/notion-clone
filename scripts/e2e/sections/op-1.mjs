import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, key, move, press, release, sectionIf, sectionThrew, send, textRun, until, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('옵션 순서 바꾸기 (OP-1 · F-03-04)')) { try {
    // 선택 속성에 옵션 셋(가 · 나 · 다) → 고르개의 ··· 판에서 "아래로 옮기기"(맨 위 · 맨 아래에선 꺼진다) → 나 · 가 · 다 → 줄의 손잡이를 **끌어서**
    // 다를 맨 앞으로 → 다 · 나 · 가 → 새로고침 뒤에도 남는다 → 그 속성으로 정렬한 표의 행 순서가 새 옵션 순서를 따른다(정본 §3.5 [보강 OP-1]).
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `옵션 순서 ${stamp}` })).body.database
    const view = db.defaultViewId
    const stage = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '단계', type: 'select' })).body.property.id
    const addOpt = async (name) => (await api('POST', `/data-sources/${db.dataSourceId}/properties/${stage}/options`, { name })).body.option.id
    const optA = await addOpt('가')
    const optB = await addOpt('나')
    const optC = await addOpt('다')
    const names = { [optA]: '가', [optB]: '나', [optC]: '다' }
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const mk = async (title, opt) => (await api('POST', `/views/${view}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
      { propertyId: stage, value: { type: 'select', select: { id: opt } } },
    ] })).body.row.id
    // 행은 옵션의 처음 순서(가 · 나 · 다)와 다른 차례로 만든다 — 정렬이 만든 차례가 아니라 옵션 순서를 따르는지 보려고
    const rC = await mk('다 행', optC)
    const rA = await mk('가 행', optA)
    const rB = await mk('나 행', optB)
    const CELL = (row) => `tr[data-row-id="${row}"] td[data-property-id="${stage}"]`
    const serverNames = async () => ((await api('GET', `/views/${view}`)).body?.view?.columns?.find((c) => c.propertyId === stage)?.options ?? []).map((o) => o.name).join('')
    const listNames = () => evaluate(`[...document.querySelectorAll('[data-testid="db-select-editor"] [data-testid="db-option"]')].map((li) => li.dataset.optionId)`)
      .then((ids) => (ids ?? []).map((id) => names[id] ?? '?').join(''))
    const openPicker = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('${CELL(rA)} [data-testid="db-option-chip"]')`, 15000)
      for (let i = 0; i < 5; i += 1) {
        await clickSelector(CELL(rA))
        await key('Enter')
        if (await waitFor(`document.querySelectorAll('[data-testid="db-select-editor"] [data-testid="db-option"]').length === 3`, 2000)) return true
      }
      return false
    }

    check('전제 — 고르개가 열리고 옵션 줄마다 손잡이가 선다(스키마를 고칠 수 있는 사람)',
      (await openPicker()) && (await evaluate(`document.querySelectorAll('[data-testid="db-select-editor"] [data-testid="db-option-grip"]').length === 3`)))
    check('처음 순서는 가 · 나 · 다', (await listNames()) === '가나다' && (await serverNames()) === '가나다', `${await listNames()} · ${await serverNames()}`)

    // ① 메뉴 — 위로 · 아래로 옮기기
    const MENU = (opt) => `[data-testid="db-option"][data-option-id="${opt}"] [data-testid="db-option-menu"]`
    await clickSelector(MENU(optA))
    await waitFor(`!!document.querySelector('[data-testid="db-option-edit"]')`, 3000)
    check('맨 위 옵션은 "위로 옮기기" 가 꺼져 있고 "아래로 옮기기" 는 켜져 있다',
      await evaluate(`document.querySelector('[data-testid="db-option-move-up"]')?.disabled === true && document.querySelector('[data-testid="db-option-move-down"]')?.disabled === false`))
    await clickSelector('[data-testid="db-option-move-down"]')
    check('★ "아래로 옮기기" — 가가 한 칸 내려가 나 · 가 · 다(서버도)',
      await until(async () => (await serverNames()) === '나가다'), await serverNames())
    check('옮긴 뒤 판이 그대로 열려 있고 "위로 옮기기" 가 켜진다',
      await waitFor(`document.querySelector('[data-testid="db-option-move-up"]')?.disabled === false && !!document.querySelector('[data-testid="db-option-edit"]')`, 5000))
    await clickSelector('[data-testid="db-option-edit-back"]')
    check('★ 목록도 새 순서 — 나 · 가 · 다', await waitFor(`!!document.querySelector('[data-testid="db-select-input"]')`, 3000) && (await listNames()) === '나가다', await listNames())
    await clickSelector(MENU(optC))
    await waitFor(`!!document.querySelector('[data-testid="db-option-edit"]')`, 3000)
    check('맨 아래 옵션은 "아래로 옮기기" 가 꺼져 있다',
      await evaluate(`document.querySelector('[data-testid="db-option-move-down"]')?.disabled === true && document.querySelector('[data-testid="db-option-move-up"]')?.disabled === false`))
    await clickSelector('[data-testid="db-option-edit-back"]')
    await waitFor(`!!document.querySelector('[data-testid="db-select-input"]')`, 3000)

    // ② 끌기 — 다 의 손잡이를 맨 위 줄 위쪽으로
    const gripRect = await evaluate(`(() => { const r = document.querySelector('[data-testid="db-option"][data-option-id="${optC}"] [data-testid="db-option-grip"]')?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null })()`)
    const firstRow = await evaluate(`(() => { const r = document.querySelector('[data-testid="db-select-editor"] [data-testid="db-option"]')?.getBoundingClientRect(); return r ? { top: r.top } : null })()`)
    check('전제 — 손잡이와 맨 위 줄의 자리를 읽었다', gripRect !== null && firstRow !== null)
    await move(gripRect.x, gripRect.y)
    await press(gripRect.x, gripRect.y)
    const targetY = firstRow.top + 3
    for (let i = 1; i <= 10; i += 1) {
      await move(gripRect.x, gripRect.y + ((targetY - gripRect.y) * i) / 10, true)
      await sleep(16)
    }
    check('끄는 동안 놓을 자리 표시선이 선다(맨 위 줄의 앞)',
      await waitFor(`document.querySelector('[data-testid="db-option"][data-drop="before"]')?.dataset.optionId === '${optB}'`, 3000),
      String(await evaluate(`document.querySelector('[data-testid="db-option"][data-drop]')?.dataset.optionId ?? null`)))
    await release(gripRect.x, targetY)
    check('★ 끌어서 다를 맨 앞으로 — 다 · 나 · 가(서버도)', await until(async () => (await serverNames()) === '다나가'), await serverNames())
    check('끌어 놓은 뒤에도 고르개는 열려 있고 값은 고르지 않았다(손잡이 click 은 줄에 닿지 않는다)',
      (await evaluate(`!!document.querySelector('[data-testid="db-select-editor"]')`)) && (await listNames()) === '다나가' &&
        (await evaluate(`document.querySelector('${CELL(rA)} [data-testid="db-option-chip"]')?.textContent === '가'`)),
      await listNames())
    await key('Escape')

    // ③ 새로고침 뒤에도 남는다 · 정렬
    check('★ 새로고침 뒤에도 다 · 나 · 가', (await openPicker()) && (await listNames()) === '다나가', await listNames())
    await key('Escape')
    await api('PATCH', `/views/${view}`, { sorts: [{ property_id: stage, direction: 'asc' }] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('tbody tr[data-row-id]').length === 3`, 15000)
    const rowsInOrder = await evaluate(`[...document.querySelectorAll('tbody tr[data-row-id]')].map((t) => t.dataset.rowId)`)
    check('★ 그 속성으로 정렬한 표의 행 순서가 새 옵션 순서를 따른다 — 다 행 · 나 행 · 가 행',
      JSON.stringify(rowsInOrder) === JSON.stringify([rC, rB, rA]), JSON.stringify(rowsInOrder))
  } catch (thrown) { await sectionThrew(thrown) } }
}
