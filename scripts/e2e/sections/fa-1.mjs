import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickOn, evaluate, key, MOD, sectionIf, sectionThrew, send, setSelect, textRun, typeText, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('수식 편집기의 자동완성 (FA-1 · F-03-12)')) { try {
    // 정본 §3.5 [보강 FA-1]. 글을 치면 입력칸 아래에 권고 목록이 선다(한글 낱말 · 함수 앞글자 · `prop("`) — ↑↓ · Enter · Tab 이 넣고 Esc 는
    // 목록만 닫는다 · 닫힌 목록에서 Enter 는 줄바꿈 · 한글 조합 중에는 가로채지 않는다 · Ctrl+Enter 는 저장한다(틀린 식에서는 아무 일도 없다).
    const stamp = Date.now()
    const EXPR = '[data-testid="db-formula-expression"]'
    const LIST = '[data-testid="db-formula-complete"]'
    const ITEM = '[data-testid="db-formula-complete-item"]'
    const exprValue = () => evaluate(`document.querySelector('${EXPR}')?.value ?? null`)
    const status = () => evaluate(`document.querySelector('[data-testid="db-formula-check"]')?.textContent ?? null`)
    const items = () => evaluate(`[...document.querySelectorAll('${ITEM}')].map((e) => ({ name: e.dataset.name, kind: e.dataset.kind, selected: e.getAttribute('aria-selected') }))`)
    const clear = async () => {
      await evaluate(`(() => { const t = document.querySelector('${EXPR}'); t.focus(); t.select() })()`)
      await key('Backspace')
    }
    const caretTo = (at) => evaluate(`(() => { const t = document.querySelector('${EXPR}'); t.focus(); t.setSelectionRange(${at}, ${at}) })()`)
    // 글자를 만드는 Enter — `key('Enter')` 는 rawKeyDown 이라 글자를 넣지 않는다(줄바꿈이 들어가는지 보려면 text 가 있어야 한다)
    const newline = async () => {
      const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: '\r' }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      await sleep(100)
    }
    const db = (await api('POST', '/databases', { name: `식 자동완성 ${stamp}` })).body.database
    const view = db.defaultViewId
    const props = `/data-sources/${db.dataSourceId}/properties`
    const qty = (await api('POST', props, { name: '수량', type: 'number' })).body.property.id
    const price = (await api('POST', props, { name: '단가', type: 'number' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const first = (await api('POST', `/views/${view}/rows`, {
      cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun('가')] } },
        { propertyId: qty, value: { type: 'number', number: 3 } },
        { propertyId: price, value: { type: 'number', number: 5 } },
      ],
    })).body.row.id
    const columnId = async (name) => {
      for (let i = 0; i < 40; i += 1) {
        const c = (await api('GET', `/views/${view}`)).body?.view?.columns?.find((x) => x.name === name)
        if (c) return c.propertyId
        await sleep(150)
      }
      return null
    }
    const cellOf = (id) => evaluate(`document.querySelector('tr[data-row-id="${first}"] td[data-property-id="${id}"] [data-testid="db-formula"]')?.textContent.trim() ?? null`)
    const openAddForm = async (name) => {
      await waitHydrated('[data-testid="db-add-column"]')
      await clickOn('[data-testid="db-add-column"]')
      await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 3000)
      await typeText(name)
      await setSelect('select[aria-label="속성 유형"]', 'formula')
      await waitFor(`!!document.querySelector('${EXPR}')`, 3000)
      await evaluate(`document.querySelector('${EXPR}').focus()`)
    }
    const formOpen = () => evaluate(`!!document.querySelector('[data-testid="db-add-column-form"]')`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 1`, 15000)
    await openAddForm('계산')

    // ── ① 한글 속성 이름의 앞글자 → 목록 → Enter 로 prop("…") ──
    await typeText('수')
    check('★ 속성 이름의 첫 글자(한글)를 치면 그 속성이 목록에 선다 — 입력칸의 포커스는 그대로(aria-activedescendant)',
      await waitFor(`!!document.querySelector('${LIST} ${ITEM}[data-kind="prop"][data-name="수량"]')
          && document.activeElement?.matches('${EXPR}') && !!document.activeElement.getAttribute('aria-activedescendant')`, 5000),
      JSON.stringify(await items()))
    await key('Enter')
    // 기능이 없으면 목록이 없고 Enter 는 줄바꿈이라 값이 '수\n' 로 남아 떨어진다
    check('★ Enter 가 prop("수량") 을 넣는다 — 결과 타입 · 첫 행 미리보기가 선다(3)',
      (await exprValue()) === 'prop("수량")'
        && (await waitFor(`(document.querySelector('[data-testid="db-formula-check"]')?.textContent ?? '').includes('결과: 숫자')
            && (document.querySelector('[data-testid="db-formula-preview"]')?.textContent ?? '').includes('첫 행: 3')`, 5000)),
      JSON.stringify({ value: await exprValue(), status: await status() }))
    check('넣은 뒤 목록은 닫힌다', await waitFor(`!document.querySelector('${LIST}')`, 3000))

    // 있는 식 앞에 끼워 친다 — 새 따옴표가 뒤 식의 따옴표와 짝이 맞아 보여도 그 식을 지우지 않는다
    await clear()
    await typeText(' * prop("단가")')
    await caretTo(0)
    await typeText('prop("수')
    await waitFor(`!!document.querySelector('${ITEM}[data-kind="prop"][data-name="수량"]')`, 5000)
    await key('Enter')
    check('★ 있는 식 앞에 `prop("수` 를 끼워 치고 고르면 뒤의 식이 그대로 남는다(3 × 5 = 15)',
      (await exprValue()) === 'prop("수량") * prop("단가")'
        && (await waitFor(`(document.querySelector('[data-testid="db-formula-preview"]')?.textContent ?? '').includes('첫 행: 15')`, 5000)),
      JSON.stringify({ value: await exprValue(), status: await status() }))

    // ── ② 함수 앞글자 → ↓ → Tab → 이름( · 이어서 친 글자는 괄호 안 ──
    // 캐럿을 글 가운데(`su| + 2`)에 두고 넣는다 — 캐럿을 글 끝으로 보내거나 다음 프레임에 옮기면 이어 친 `1` 이 엉뚱한 자리에 들어간다.
    await clear()
    await typeText(' + 2')
    await caretTo(0)
    await typeText('su')
    check('전제 — 앞이 맞는 함수가 둘 이상 선다', await waitFor(`document.querySelectorAll('${ITEM}[data-kind="fn"]').length >= 2`, 5000), JSON.stringify(await items()))
    const before = await items()
    await key('ArrowDown')
    const moved = await items()
    check('★ ↓ 가 고른 줄을 다음으로 옮긴다(aria-selected)',
      before[0]?.selected === 'true' && moved[0]?.selected === 'false' && moved[1]?.selected === 'true', JSON.stringify({ before, moved }))
    const second = moved[1]?.name
    await key('Tab')
    await send('Input.insertText', { text: '1' }) // 바로 이어 친다 — 사이에 기다리지 않는다
    await sleep(150)
    check('★ Tab 이 `이름(` 을 넣고 이어서 친 글자가 괄호 안에 들어간다(글 가운데)',
      (await exprValue()) === `${second}(1 + 2`, JSON.stringify({ second, value: await exprValue() }))
    check('★ 목록이 닫힌 채 캐럿이 함수의 괄호 안이면 인자 도움말(그 함수의 설명 한 줄)이 선다',
      await waitFor(`document.querySelector('[data-testid="db-formula-hint"]')?.dataset.fn === ${JSON.stringify(second)}
          && (document.querySelector('[data-testid="db-formula-hint"]')?.textContent ?? '').includes(${JSON.stringify(`${second}(`)})`, 5000),
      await evaluate(`document.querySelector('[data-testid="db-formula-hint"]')?.outerHTML ?? null`))

    // ── ③ 닫힌 목록에서 Enter 는 줄바꿈 ──
    await clear()
    await typeText('1 + 2')
    await newline()
    check('목록이 없을 때 Enter 는 줄바꿈이다', (await exprValue()) === '1 + 2\n', JSON.stringify(await exprValue()))

    // ── ④ 한글 조합 중에는 권고를 넣지 않는다(권고는 조합 중에도 바뀐다) ──
    await clear()
    await send('Input.imeSetComposition', { text: '수', selectionStart: 1, selectionEnd: 1 })
    const listedDuringIme = await waitFor(`!!document.querySelector('${ITEM}[data-name="수량"]')`, 5000)
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 })
    await sleep(300)
    const duringIme = await exprValue()
    check('★ 조합 중에도 권고는 서고, 조합 중의 Enter(229)는 그것을 넣지 않는다',
      listedDuringIme && !String(duringIme).includes('prop(') && !!(await evaluate(`!!document.querySelector('${LIST}')`)), JSON.stringify({ listedDuringIme, duringIme }))
    await send('Input.insertText', { text: '수' }) // 조합을 끝낸다
    await sleep(150)

    // ── ⑤ Esc — 목록만 닫고, 다시 누르면 폼이 닫힌다 ──
    await clear()
    await typeText('su')
    await waitFor(`!!document.querySelector('${LIST}')`, 5000)
    await key('Escape')
    // 막지 않으면 첫 Esc 가 속성 추가 폼까지 닫는다
    check('★ Esc 는 목록만 닫고 속성 추가 폼(편집기)은 남는다',
      await waitFor(`!document.querySelector('${LIST}')`, 3000) && (await formOpen()) && !!(await evaluate(`!!document.querySelector('${EXPR}')`)))
    await newline()
    check('닫은 목록에서 Enter 는 줄바꿈이다(권고를 넣지 않는다)', (await exprValue()) === 'su\n', JSON.stringify(await exprValue()))
    await typeText('m')
    check('닫은 뒤 다시 치면 목록이 다시 선다', await waitFor(`!!document.querySelector('${LIST}')`, 3000))
    await key('Escape')
    await key('Escape')
    check('★ 목록이 닫혀 있을 때 한 번 더 누르면 폼이 닫힌다(기존 동작 그대로)', await waitFor(`!document.querySelector('[data-testid="db-add-column-form"]')`, 5000))

    // ── ⑥ prop(" 안에서 고르고 Ctrl+Enter 로 저장 — 틀린 식에서는 아무 일도 없다 ──
    await openAddForm('합계')
    await typeText('prop("단')
    check('★ `prop("` 안에서는 속성만 선다(함수 없음)',
      await waitFor(`!!document.querySelector('${ITEM}[data-kind="prop"][data-name="단가"]') && !document.querySelector('${ITEM}[data-kind="fn"]')`, 5000),
      JSON.stringify(await items()))
    await key('Enter')
    check('prop("단가") 가 닫는 따옴표 · 괄호와 함께 들어간다', (await exprValue()) === 'prop("단가")', JSON.stringify(await exprValue()))
    await typeText(' *')
    await waitFor(`(document.querySelector('[data-testid="db-formula-check"]')?.textContent ?? '').includes('번째 글자')`, 5000)
    await key('Enter', MOD)
    await sleep(800)
    // 기능이 없으면 줄바꿈이 들어가고(값이 바뀐다), 검사를 건너뛰면 폼이 닫히며 틀린 식이 저장을 시도한다
    check('★ 틀린 식에서 Ctrl+Enter 는 아무 일도 없다 — 폼이 남고 줄바꿈도 없고 속성도 안 생긴다',
      (await formOpen()) && (await exprValue()) === 'prop("단가") *' && !(await api('GET', `/views/${view}`)).body.view.columns.some((c) => c.name === '합계'),
      JSON.stringify({ open: await formOpen(), value: await exprValue() }))
    await typeText(' prop("수량")')
    await waitFor(`(document.querySelector('[data-testid="db-formula-check"]')?.textContent ?? '').includes('결과: 숫자')`, 5000)
    await key('Enter', MOD)
    const sum = await columnId('합계')
    check('★ 맞는 식에서 Ctrl+Enter 가 저장한다 — 폼이 닫히고 칸에 15(5 × 3)',
      sum !== null && (await waitFor(`!document.querySelector('[data-testid="db-add-column-form"]')`, 5000))
        && (await waitFor(`(document.querySelector('tr[data-row-id="${first}"] td[data-property-id="${sum}"] [data-testid="db-formula"]')?.textContent.trim() ?? null) === '15'`, 15000)),
      await cellOf(sum))

    // ── ⑦ 머리 메뉴의 "식 고치기" — 같은 편집기 · Esc 는 목록만 · Ctrl+Enter 로 저장 ──
    const openFormulaMenu = async () => {
      await waitHydrated(`th[data-property-id="${sum}"] [data-testid="db-column-menu"]`)
      await clickOn(`th[data-property-id="${sum}"] [data-testid="db-column-menu"]`)
      await clickOn('[data-testid="db-column-formula"]')
      return waitFor(`!!document.querySelector('[data-testid="db-formula-edit"] ${EXPR}')`, 5000)
    }
    check('전제 — 식 고치기가 열린다', await openFormulaMenu())
    await clear()
    await typeText('su')
    await waitFor(`!!document.querySelector('${LIST}')`, 5000)
    await key('Escape')
    check('★ 머리 메뉴에서도 Esc 는 목록만 닫는다 — 메뉴 · 편집기가 남는다',
      await waitFor(`!document.querySelector('${LIST}')`, 3000)
        && !!(await evaluate(`!!document.querySelector('[data-testid="db-column-menu-panel"] [data-testid="db-formula-edit"]')`)))
    await clear()
    await typeText('prop("수량") + 1')
    await key('Enter', MOD)
    check('★ 머리 메뉴에서 Ctrl+Enter 가 저장한다 — 메뉴가 닫히고 칸이 새 식의 값(4)',
      await waitFor(`!document.querySelector('[data-testid="db-formula-edit"]')
          && (document.querySelector('tr[data-row-id="${first}"] td[data-property-id="${sum}"] [data-testid="db-formula"]')?.textContent.trim() ?? null) === '4'`, 15000),
      await cellOf(sum))
    await send('Page.reload')
    await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr').length === 1`, 15000)
    check('★ 새로고침해도 새 식의 값(4) — 서버의 식이 바뀌었다',
      await waitFor(`(document.querySelector('tr[data-row-id="${first}"] td[data-property-id="${sum}"] [data-testid="db-formula"]')?.textContent.trim() ?? null) === '4'`, 15000),
      await cellOf(sum))
  } catch (thrown) { await sectionThrew(thrown) } }
}
