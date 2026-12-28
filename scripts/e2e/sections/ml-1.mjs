import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, clickSelector, evaluate, key, rect, sectionIf, sectionThrew, send, snap, textRun, typeText, waitFor,
    waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('글 칸을 여러 줄로 고치기 (ML-1 · F-03-16)')) { try {
    // 한 줄 입력칸이라 열어 한 글자만 고쳐도 줄바꿈이 사라지고 굵게 · 링크가 평문이 됐다. 이제 여러 줄 칸이고 고친 자리 밖의 서식은 남는다.
    // 정본 §3.4 [보강 ML-1]. 자기 데이터를 스스로 만든다. E2E_PHOTOS 에 폴더를 주면 찍는다.
    const stamp = Date.now().toString(36)
    const api = async (method, path, body) =>
      (await fetch(`${BASE}/api/workspaces/${workspaceId}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json().catch(() => null)
    const db = (await api('POST', '/databases', { name: `여러 줄 ${stamp}` })).database
    const titleId = (await api('GET', `/views/${db.defaultViewId}`)).view.columns.find((c) => c.type === 'title').propertyId
    const memo = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '메모', type: 'rich_text' })).property.id
    const num = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수', type: 'number' })).property.id
    const mk = async (title, runs) => {
      const id = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] })).row.id
      if (runs !== undefined) await api('PATCH', `/rows/${id}`, { cells: [{ propertyId: memo, value: { type: 'rich_text', rich_text: runs } }] })
      return id
    }
    const URL_ = 'https://example.com/ml1'
    const three = await mk('세 줄', [textRun('첫 줄\n둘째 줄\r\n셋째 줄')])
    const empty = await mk('빈 칸')
    const rich = await mk('서식', [{ ...textRun('굵게'), annotations: { ...textRun('').annotations, bold: true } }, textRun(' 와 '), { ...textRun('링크'), href: URL_, text: { content: '링크', link: { url: URL_ } } }])
    const long = await mk('긴 글', [textRun(Array.from({ length: 30 }, (_, i) => `긴 글의 ${i + 1}째 줄`).join('\n'))])
    const runsOf = async (row) => (await api('GET', `/views/${db.defaultViewId}/rows`))?.rows?.find((r) => r.id === row)?.properties[memo]?.rich_text ?? []
    const textOf = async (row) => (await runsOf(row)).map((r) => r.plain_text).join('')
    /** 서버의 글이 그것이 될 때까지. */
    const saved = async (row, text) => {
      for (let i = 0; i < 40; i += 1) {
        if ((await textOf(row)) === text) return true
        await sleep(200)
      }
      return false
    }
    const cellOf = (row, prop = memo) => `tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
    const INPUT = '[data-testid="db-cell-input"]'
    const editorState = () => evaluate(`(() => { const e = document.querySelector('${INPUT}'); if (!e) return null
        return { tag: e.tagName, value: e.value, caret: e.selectionStart, focused: document.activeElement === e } })()`)
    /** 칸의 여백을 눌러 고르고 Enter 로 연다(가운데를 누르면 링크가 열린다). 이미 고른 칸이면 누르기가 연다. */
    const openCell = async (selector) => {
      const r = await rect(selector)
      await click(r.x + 3, r.y + r.h / 2)
      await waitFor(`document.querySelector('${selector}')?.getAttribute('aria-selected') === 'true'`, 5000)
      if (!(await evaluate(`document.activeElement?.matches('${INPUT}') === true`))) await key('Enter')
      return waitFor(`document.activeElement?.matches('${INPUT}') === true`, 5000)
    }
    /** 글자를 함께 보내는 Shift+Enter — 표가 막지 않으면 브라우저가 줄을 바꾼다. */
    const shiftEnter = async () => {
      const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, modifiers: 8 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, text: '\r', unmodifiedText: '\r' })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      await sleep(100)
    }
    const rowHeight = (row) => evaluate(`Math.round(document.querySelector('tr[data-row-id="${row}"]').getBoundingClientRect().height)`)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${db.defaultViewId}` })
    await waitHydrated(cellOf(long), 15000)
    const before = await rowHeight(three)

    // 세 줄 값 — 한 글자를 더해도 줄이 붙지 않는다
    const opened = await openCell(cellOf(three))
    const first = await editorState()
    check('★ 글 칸은 여러 줄 입력칸이다 — 줄바꿈이 그대로 열리고 캐럿은 끝',
      opened && first?.tag === 'TEXTAREA' && first.value === '첫 줄\n둘째 줄\n셋째 줄' && first.caret === first.value.length, JSON.stringify(first))
    check('고치는 동안 줄 높이는 그대로', (await rowHeight(three)) === before, JSON.stringify([before, await rowHeight(three)]))
    await typeText('!')
    await key('Enter')
    check('★ 한 글자를 더하고 Enter — 서버 값의 줄바꿈이 그대로', await saved(three, '첫 줄\n둘째 줄\n셋째 줄!'), JSON.stringify(await textOf(three)))
    check('★ Enter 는 저장하고 아래 칸으로', await waitFor(`!document.querySelector('${INPUT}') && document.querySelector('${cellOf(empty)}')?.getAttribute('aria-selected') === 'true'`, 5000))

    // Shift+Enter — 새 줄
    await key('Enter')
    await waitFor(`document.activeElement?.matches('${INPUT}') === true`, 5000)
    await typeText('가')
    await shiftEnter()
    const broke = await editorState()
    check('★ Shift+Enter 는 저장하지 않고 줄을 바꾼다', broke?.value === '가\n' && broke.focused && (await textOf(empty)) === '', JSON.stringify(broke))
    await typeText('나')
    // 입력칸 안을 눌러 캐럿을 옮겨도 고치기가 이어진다
    const area = await rect(INPUT)
    await click(area.x + 10, area.y + 10)
    const clicked = await editorState()
    check('입력칸 안을 누르면 캐럿이 옮겨 간다', clicked?.focused === true && clicked.caret < 3, JSON.stringify(clicked))
    await key('Enter')
    check('★ 저장된 값에 새 줄이 있다', await saved(empty, '가\n나'), JSON.stringify(await textOf(empty)))

    // 서식 — 끝에 글자를 더해도 굵게 · 링크가 남는다
    await openCell(cellOf(rich))
    await typeText('!')
    await key('Enter')
    await saved(rich, '굵게 와 링크!')
    const runs = await runsOf(rich)
    const shape = runs.map((r) => [r.plain_text, r.annotations.bold, r.text?.link?.url ?? null])
    check('★ 한 글자를 더해도 굵게와 링크가 남는다 — 더한 글은 링크가 아니다',
      JSON.stringify(shape) === JSON.stringify([['굵게', true, null], [' 와 ', false, null], ['링크', false, URL_], ['!', false, null]]), JSON.stringify(shape))

    // Escape 는 버린다
    await openCell(cellOf(three))
    await typeText(' 버릴 글')
    await key('Escape')
    await waitFor(`!document.querySelector('${INPUT}')`, 5000)
    await sleep(600)
    check('★ Escape 는 버린다', (await textOf(three)) === '첫 줄\n둘째 줄\n셋째 줄!', JSON.stringify(await textOf(three)))

    // 긴 글 — 아래로 자라고 마지막 줄에서도 표 틀에 잘리지 않는다
    const longBefore = await rowHeight(long)
    await openCell(cellOf(long))
    const grown = () => evaluate(`(() => { const e = document.querySelector('${INPUT}'); const r = e.getBoundingClientRect(), td = e.closest('td').getBoundingClientRect()
        const scroll = document.querySelector('[data-testid="db-table-scroll"]')
        const seen = (y) => document.elementFromPoint(r.left + r.width / 2, y) === e
        return { height: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), cell: Math.round(td.height), view: innerHeight, scrolls: e.scrollHeight > e.clientHeight,
          seen: seen(r.top + 3) && seen(r.bottom - 3), spill: scroll.scrollHeight - scroll.clientHeight, past: Math.round(r.bottom - scroll.getBoundingClientRect().bottom) } })()`)
    const big = await grown()
    check('★ 긴 글의 입력 칸은 아래로 자란다 — 15rem 까지 · 넘으면 안에서 굴린다', big.height > 150 && big.height <= 241 && big.scrolls, JSON.stringify(big))
    check('★ 표 틀 · 화면에서 잘리지 않는다 — 위아래 끝이 다 보인다', big.seen && big.top >= 0 && big.bottom <= big.view && big.spill <= 0 && big.past > 0, JSON.stringify(big))
    check('줄 높이는 그대로', (await rowHeight(long)) === longBefore, JSON.stringify([longBefore, await rowHeight(long)]))
    await snap('ml1-table.png')
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
    try {
      await sleep(300)
      const bg = await evaluate(`getComputedStyle(document.querySelector('${INPUT}')).backgroundColor`)
      check('어두운 테마 — 입력 칸의 바탕이 불투명하고 어둡다', !/rgba\(.*, 0\)|transparent|rgb\(255, 255, 255\)/.test(bg), bg)
      await snap('ml1-dark.png')
    } finally {
      await send('Emulation.setEmulatedMedia', { features: [] })
    }
    await key('Escape')

    // 숫자 칸은 여전히 한 줄
    await openCell(cellOf(three, num))
    check('★ 숫자 칸은 여전히 한 줄 입력칸', (await editorState())?.tag === 'INPUT', JSON.stringify(await editorState()))
    await key('Escape')

    // 행 페이지
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${three}` })
    const RECORD = `[data-testid="row-properties"] td[data-property-id="${memo}"]`
    await waitHydrated(RECORD, 15000)
    await openCell(RECORD)
    const onPage = await editorState()
    await shiftEnter()
    await typeText('넷째 줄')
    const covered = await evaluate(`(() => { const e = document.querySelector('${INPUT}'); const a = e.getBoundingClientRect(), b = e.parentElement.getBoundingClientRect()
        return { a: [a.top, a.left, a.right, a.bottom].map(Math.round), b: [b.top, b.left, b.right, b.bottom].map(Math.round) } })()`)
    check('★ 행 페이지에서도 여러 줄 — 값 자리를 덮고 아래로 자란다', onPage?.tag === 'TEXTAREA' && covered.a[0] === covered.b[0] && covered.a[1] === covered.b[1] && covered.a[2] === covered.b[2] && covered.a[3] > covered.b[3], JSON.stringify({ onPage, covered }))
    await snap('ml1-page.png')
    await key('Enter')
    check('★ 행 페이지에서 저장한 값', await saved(three, '첫 줄\n둘째 줄\n셋째 줄!\n넷째 줄'), JSON.stringify(await textOf(three)))

    // 고정 열 — 아래 행의 고정된 칸(sticky)이 자란 입력 칸 위로 올라오지 않는다
    await api('PATCH', `/views/${db.defaultViewId}`, { frozenUptoPropertyId: memo, openPagesIn: 'side_peek' })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${db.defaultViewId}` })
    await waitHydrated(`${cellOf(three)}[data-frozen="true"]`, 15000)
    await openCell(cellOf(three))
    const frozen = await grown()
    check('★ 고정 열에서도 자란 입력 칸이 아래 행 위에 있다', frozen.height > frozen.cell + 30 && frozen.seen, JSON.stringify(frozen))
    await snap('ml1-frozen.png')
    await key('Escape')

    // 옆 피크 — 값 자리에 서고 잘리지 않는다
    const OPENER = `tr[data-row-id="${three}"] [data-testid="db-row-open"]`
    await clickSelector(OPENER)
    const PEEK = `[data-testid="row-peek"] td[data-property-id="${memo}"]`
    await waitHydrated(PEEK, 15000)
    await waitSteady(PEEK)
    const peekOpen = await openCell(PEEK)
    await typeText('!')
    const peek = await evaluate(`(() => { const e = document.querySelector('${PEEK} ${INPUT}'); if (!e) return null
        const a = e.getBoundingClientRect(), b = e.parentElement.getBoundingClientRect(), hit = (y) => document.elementFromPoint(a.left + a.width / 2, y) === e
        return { a: [a.top, a.left, a.right].map(Math.round), b: [b.top, b.left, b.right].map(Math.round), seen: hit(a.top + 3) && hit(a.bottom - 3), right: Math.round(a.right), view: innerWidth } })()`)
    check('★ 옆 피크에서도 값 자리를 덮고 잘리지 않는다', peekOpen && peek !== null && JSON.stringify(peek.a) === JSON.stringify(peek.b) && peek.seen && peek.right <= peek.view, JSON.stringify(peek))
    await snap('ml1-peek.png')
    await key('Enter')
    check('옆 피크에서 저장한 값', await saved(three, '첫 줄\n둘째 줄\n셋째 줄!\n넷째 줄!'), JSON.stringify(await textOf(three)))
  } catch (thrown) { await sectionThrew(thrown) } }
}
