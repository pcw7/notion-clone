export default async function run(e2e) {
  const {
    BASE, callJson, check, clickSelector, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('글자로 묶기 (B-2b · F-04-11)')) { try {
    // 글 속성으로 묶으면 그 글마다 한 덩이 — 한국어 순서 · 값 없음이 맨 앞 · 그 덩이의 "새로 만들기"는 그 글을 채운다 · 그룹 패널에서 "첫
    // 글자"로 바꾸면 초성으로 묶이고 덩이에 "새로 만들기"가 서지 않는다(첫 글자만 정할 수는 없다). 정본 §3.6 [보강 B-2b]. 자기 데이터를 만든다.
    const stamp = Date.now()
    const made = (await callJson('POST', '/databases', { name: `글 그룹 ${stamp}` })).database
    const memo = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '메모', type: 'rich_text' })).property.id
    const props = (await callJson('GET', `/data-sources/${made.dataSourceId}/properties`)).schema.properties
    const titleProp = props.find((p) => p.type === 'title').id
    const view = made.defaultViewId
    for (const [title, text] of [['가', '사과'], ['나', '바나나'], ['다', '사과'], ['라', null]]) {
      await callJson('POST', `/views/${view}/rows`, { cells: [
        { propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } },
        ...(text === null ? [] : [{ propertyId: memo, value: { type: 'rich_text', rich_text: [textRun(text)] } }]),
      ] })
    }
    await callJson('PATCH', `/views/${view}`, { groupBy: { property_id: memo } })
    const headsExpr = `JSON.stringify([...document.querySelectorAll('[data-testid="db-group"]')].map((g) => [g.dataset.groupKey,
        g.querySelector('[data-testid="db-group-label"]')?.textContent?.trim() ?? '', g.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length]))`
    const headsAre = (expected) => waitFor(`${headsExpr} === ${JSON.stringify(JSON.stringify(expected))}`, 15000)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${view}` })
    check('★ 글로 묶으면 그 글마다 한 덩이 — 한국어 순서 · 값 없음이 맨 앞',
      await headsAre([['', '메모 없음', 1], ['바나나', '바나나', 1], ['사과', '사과', 2]]), await evaluate(headsExpr))

    const apple = `[data-testid="db-group"][data-group-key="사과"]`
    await waitHydrated(`${apple} [data-testid="db-add-row"]`)
    await clickSelector(`${apple} [data-testid="db-add-row"]`)
    const added = await waitFor(`document.querySelectorAll('${apple} [data-testid="db-table"] tbody tr[data-row-id]').length === 3`, 8000)
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    const texts = ((await callJson('GET', `/views/${view}/rows`))?.rows ?? []).map((r) => (r.properties?.[memo]?.rich_text ?? []).map((x) => x.text?.content ?? '').join(''))
    check('★ 그 덩이의 "새로 만들기"는 그 글(사과)을 채운다', added && texts.filter((s) => s === '사과').length === 3, JSON.stringify({ added, texts }))

    await waitHydrated('[data-testid="db-group-button"]')
    await clickSelector('[data-testid="db-group-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-group-text-by"]')`, 5000)
    await evaluate(`(() => { const s = document.querySelector('[data-testid="db-group-text-by"]')
        const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        set.call(s, 'first'); s.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
    const firsts = await headsAre([['', '메모 없음', 1], ['ㅂ', 'ㅂ', 1], ['ㅅ', 'ㅅ', 3]])
    const noAdd = await evaluate(`!document.querySelector('[data-testid="db-group"] [data-testid="db-add-row"]')`)
    check('그룹 패널에서 "첫 글자"로 — 초성으로 묶이고 덩이에 "새로 만들기"가 서지 않는다', firsts && noAdd,
      JSON.stringify({ heads: await evaluate(headsExpr), noAdd }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
