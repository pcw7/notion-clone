export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, snap, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('행 페이지의 속성 칸 — 값만큼 높이 (PH-1 · F-03-16)')) { try {
    // 속성 칸이 36px 로 고정이라 여러 줄로 감긴 파일 · 옵션이 위아래로 넘쳐 옆 속성에 겹쳤다. 이제 값만큼 는다 · 한 줄이면 36px 그대로 · 긴 글도 다 보인다.
    // 정본 §3.4 [보강 PH-1]. 자기 데이터를 스스로 만든다. E2E_PHOTOS 에 폴더를 주면 찍는다.
    const stamp = Date.now().toString(36)
    const api = async (method, path, body) =>
      (await fetch(`${BASE}/api/workspaces/${workspaceId}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json().catch(() => null)
    const db = (await api('POST', '/databases', { name: `높이 ${stamp}` })).database
    const titleId = (await api('GET', `/views/${db.defaultViewId}`)).view.columns.find((c) => c.type === 'title').propertyId
    const addProp = async (name, type) => (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name, type })).property.id
    const num = await addProp('수', 'number')
    const files = await addProp('첨부', 'files')
    const tags = await addProp('꼬리표', 'multi_select')
    const memo = await addProp('메모', 'rich_text')
    const last = await addProp('끝수', 'number')
    const uploaded = []
    for (let i = 0; i < 6; i += 1) {
      const name = `아주 긴 이름의 첨부 파일 ${i + 1} — ${stamp}.txt`
      const form = new FormData()
      form.append('file', new Blob([`내용 ${i}`], { type: 'text/plain' }), name)
      form.append('kind', 'file')
      const { 'content-type': _drop, ...headers } = authed
      uploaded.push({ id: (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/files`, { method: 'POST', headers, body: form })).json()).file?.id, name })
    }
    const options = []
    for (let i = 0; i < 14; i += 1) options.push({ id: (await api('POST', `/data-sources/${db.dataSourceId}/properties/${tags}/options`, { name: `꼬리표 이름 ${i + 1}` })).option.id })
    const long = `${'긴 글이 한 줄에 다 들어가지 않습니다. '.repeat(14)}맨끝`
    const row = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('여러 줄')] } }] })).row.id
    const saved = await api('PATCH', `/rows/${row}`, { cells: [
      { propertyId: num, value: { type: 'number', number: 7 } },
      { propertyId: files, value: { type: 'files', files: uploaded } },
      { propertyId: tags, value: { type: 'multi_select', multi_select: options } },
      { propertyId: memo, value: { type: 'rich_text', rich_text: [textRun(long)] } },
      { propertyId: last, value: { type: 'number', number: 9 } },
    ] })
    check('전제 — 파일 여섯 · 옵션 열넷 · 긴 글이 든 행', uploaded.every((f) => typeof f.id === 'string') && options.every((o) => typeof o.id === 'string') && saved?.error === undefined, JSON.stringify(saved).slice(0, 300))

    /** 칸마다 — 높이 · 이름표와 값의 자리 · 값이 칸 밖으로 넘친 만큼(위 · 아래). */
    const layout = (root) => evaluate(`(() => {
        const cells = [...document.querySelectorAll('${root} td[data-property-id]')]
        return cells.map((td) => {
          const box = td.getBoundingClientRect()
          const slot = td.lastElementChild
          const range = document.createRange(); range.selectNodeContents(slot)
          const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
          const label = td.firstElementChild.getBoundingClientRect()
          return { id: td.dataset.propertyId, top: box.top, bottom: box.bottom, height: Math.round(box.height),
            over: Math.round(Math.max(0, box.top - Math.min(...rects.map((r) => r.top)), Math.max(...rects.map((r) => r.bottom)) - box.bottom)),
            labelMid: label.top + label.height / 2, firstMid: rects.length === 0 ? null : rects.reduce((a, r) => r.top < a.top ? r : a).top + 10 }
        })
      })()`)
    /** 레코드가 놓인 자리의 폭을 다 쓰고 넘지 않는다 — 가로 굴림이 없다. */
    const fits = (root) => evaluate(`(() => {
        const table = document.querySelector('${root} table[data-variant="record"]'); if (!table) return null
        const box = table.parentElement.getBoundingClientRect(), own = table.getBoundingClientRect()
        const right = Math.max(...[...table.querySelectorAll('td[data-property-id] *')].map((e) => e.getBoundingClientRect().right))
        return { box: Math.round(box.width), own: Math.round(own.width), spill: Math.round(right - box.right), scroll: table.parentElement.scrollWidth - table.parentElement.clientWidth }
      })()`)
    const fitting = (f) => f !== null && f.scroll <= 0 && f.spill <= 0 && Math.abs(f.box - f.own) <= 1
    const verdict = (cells) => {
      const by = new Map(cells.map((c) => [c.id, c]))
      const stacked = cells.every((c, i) => i === 0 || c.top >= cells[i - 1].bottom - 1)
      return { by, stacked, inside: cells.every((c) => c.over <= 1) }
    }

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${row}` })
    const CHIP = (root) => `${root} [data-testid="db-file-chip"][data-file-id="${uploaded[0].id}"]`
    const PAGE = '[data-testid="row-properties"]'
    await waitHydrated(CHIP(PAGE), 15000)
    await waitFor(`document.querySelectorAll('${PAGE} td[data-property-id]').length >= 5`, 10000)
    const cells = await layout(PAGE)
    const page = verdict(cells)
    check('★ 여러 줄로 감긴 파일 · 옵션 · 긴 글의 칸이 값만큼 늘고, 값이 칸 밖으로 넘치지 않는다',
      page.inside && page.stacked && [files, tags, memo].every((id) => (page.by.get(id)?.height ?? 0) > 40), JSON.stringify(cells))
    const pageFit = await fits(PAGE)
    check('★ 레코드는 본문의 폭을 다 쓰고 가로로 넘치지 않는다', fitting(pageFit), JSON.stringify(pageFit))
    check('★ 한 줄인 칸은 36px 그대로', page.by.get(num)?.height === 36 && page.by.get(last)?.height === 36, JSON.stringify([page.by.get(num), page.by.get(last)]))
    check('이름표는 첫 줄에 선다', [files, tags, memo].every((id) => { const c = page.by.get(id); return c !== undefined && Math.abs(c.labelMid - c.top - 18) <= 1 }), JSON.stringify(cells.map((c) => [c.id, c.labelMid - c.top])))
    const hit = (selector) => evaluate(`(() => { const el = document.querySelector('${selector}'); const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) })()`)
    check('★ 첫 파일을 누를 수 있다 — 그 자리에 다른 것이 겹치지 않는다', await hit(CHIP(PAGE)))
    check('★ 긴 글이 끝까지 보인다 — 말줄임이 아니다', await evaluate(`(() => {
        const td = document.querySelector('${PAGE} td[data-property-id="${memo}"]')
        const el = [...td.querySelectorAll('*')].findLast((e) => e.textContent.endsWith('맨끝')) ?? td
        return td.textContent.includes('맨끝') && el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis'
      })()`))
    await snap('ph1-page.png')

    // 고치기 — 편집칸이 늘어난 값 자리를 덮는다(뒤의 글이 비치지 않는다)
    await clickSelector(`${PAGE} td[data-property-id="${memo}"]`)
    await waitFor(`document.querySelector('${PAGE} td[data-property-id="${memo}"]')?.getAttribute('aria-selected') === 'true'`, 5000)
    await key('Enter')
    const editing = await waitFor(`!!document.querySelector('${PAGE} [data-testid="db-cell-input"]')`, 5000)
    const cover = await evaluate(`(() => { const i = document.querySelector('${PAGE} [data-testid="db-cell-input"]'); if (!i) return null
        const a = i.getBoundingClientRect(), b = i.parentElement.getBoundingClientRect(); return { a: [a.top, a.bottom, a.left, a.right].map(Math.round), b: [b.top, b.bottom, b.left, b.right].map(Math.round) } })()`)
    check('고치는 칸이 값 자리를 다 덮는다', editing && cover !== null && JSON.stringify(cover.a) === JSON.stringify(cover.b), JSON.stringify(cover))
    await key('Escape')

    // 행 피크 — 같은 레코드 · 좁은 폭
    await api('PATCH', `/views/${db.defaultViewId}`, { openPagesIn: 'side_peek' })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${db.defaultViewId}` })
    const OPENER = `tr[data-row-id="${row}"] [data-testid="db-row-open"]`
    await waitHydrated(OPENER, 15000)
    await clickSelector(OPENER)
    const PEEK = '[data-testid="row-peek"]'
    await waitHydrated(CHIP(PEEK), 15000)
    const peekCells = await layout(PEEK)
    const peek = verdict(peekCells)
    const peekFit = await fits(PEEK)
    check('★ 피크에서도 넘치지 않고 첫 파일을 누를 수 있다', peek.inside && peek.stacked && fitting(peekFit) && peek.by.get(num)?.height === 36 && (await hit(CHIP(PEEK))), JSON.stringify({ peekFit, peekCells }))
    await snap('ph1-peek.png')
    check('표의 줄 높이는 그대로 — 행 페이지의 규칙이 새지 않는다', (await evaluate(`Math.round(document.querySelector('tbody tr[data-row-id="${row}"] td[data-property-id="${num}"]').getBoundingClientRect().height)`)) >= 37)
  } catch (thrown) { await sectionThrew(thrown) } }
}
