export default async function run(e2e) {
  const { authed, BASE, check, evaluate, sectionIf, sectionThrew, send, snap, textRun, waitHydrated, workspaceId } = e2e

  if (sectionIf('표의 칩 목록은 줄바꿈을 켤 때만 감긴다 (CW-2 · F-04-02)')) { try {
    // 줄바꿈을 끈 컬럼에서 글은 잘리는데 칩(다중 선택 · 파일 · 사람)은 감겨 줄이 부풀었다. 이제 끄면 한 줄 · 켜면 감긴다. 정본 [보강 CW-1] ② [보강 CW-2].
    // 자기 데이터를 스스로 만든다. E2E_PHOTOS 에 폴더를 주면 찍는다.
    const stamp = Date.now().toString(36)
    const api = async (method, path, body) =>
      (await fetch(`${BASE}/api/workspaces/${workspaceId}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).json().catch(() => null)
    const db = (await api('POST', '/databases', { name: `한 줄 ${stamp}` })).database
    const titleId = (await api('GET', `/views/${db.defaultViewId}`)).view.columns.find((c) => c.type === 'title').propertyId
    const tags = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '꼬리표', type: 'multi_select' })).property.id
    const num = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수', type: 'number' })).property.id
    const options = []
    for (let i = 0; i < 8; i += 1) options.push({ id: (await api('POST', `/data-sources/${db.dataSourceId}/properties/${tags}/options`, { name: `꼬리표 이름 ${i + 1}` })).option.id })
    const mk = async (title, many) => {
      const id = (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun(title)] } }] })).row.id
      await api('PATCH', `/rows/${id}`, { cells: [{ propertyId: tags, value: { type: 'multi_select', multi_select: many } }, { propertyId: num, value: { type: 'number', number: 5 } }] })
      return id
    }
    const full = await mk('많은 행', options)
    const one = await mk('하나인 행', options.slice(0, 1))
    const cellOf = (row) => `tr[data-row-id="${row}"] td[data-property-id="${tags}"]`
    const height = (row) => evaluate(`Math.round(document.querySelector('tr[data-row-id="${row}"]').getBoundingClientRect().height)`)
    /** 첫 칩의 폭 · 칩의 수 · 옆 칸 위로 넘쳤나(그 자리의 맨 위 요소가 옆 칸의 것인가). */
    const chips = () => evaluate(`(() => {
        const td = document.querySelector('${cellOf(full)}'), list = td.querySelector('[data-testid="db-multi-select"]')
        const next = td.nextElementSibling.getBoundingClientRect()
        const at = document.elementFromPoint(next.left + 6, next.top + next.height / 2)
        return { n: list.children.length, first: Math.round(list.children[0].getBoundingClientRect().width), cut: list.scrollWidth > list.clientWidth, over: td.contains(at) }
      })()`)
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${db.defaultViewId}` })
      await waitHydrated(`${cellOf(full)} [data-testid="db-multi-select"]`, 15000)
    }
    await open()
    const off = { full: await height(full), one: await height(one), chips: await chips() }
    check('★ 줄바꿈을 끈 컬럼 — 옵션이 여덟이어도 줄 높이가 하나인 행과 같다', off.full === off.one && off.full <= 40, JSON.stringify(off))
    const oneChip = await evaluate(`Math.round(document.querySelector('${cellOf(one)} [data-testid="db-multi-select"]').children[0].getBoundingClientRect().width)`)
    check('★ 칩은 줄어들지 않고 칸 끝에서 잘린다 — 옆 칸 위로 넘치지 않는다', off.chips.n === 8 && off.chips.first === oneChip && off.chips.cut && !off.chips.over, JSON.stringify({ off, oneChip }))
    await snap('cw2-off.png')
    await api('PATCH', `/views/${db.defaultViewId}/columns/${tags}`, { wrap: true })
    await open()
    const on = { full: await height(full), one: await height(one), chips: await chips() }
    check('★ 켜면 칩이 감겨 줄이 는다 — 하나인 행은 그대로', on.full > on.one + 40 && on.one === off.one && !on.chips.cut, JSON.stringify(on))
    const pad = await evaluate(`(() => {
        const td = document.querySelector('${cellOf(full)}').getBoundingClientRect(), list = document.querySelector('${cellOf(full)} [data-testid="db-multi-select"]').getBoundingClientRect()
        return { top: Math.round(list.top - td.top), bottom: Math.round(td.bottom - list.bottom) }
      })()`)
    check('줄바꿈을 켠 칸 — 여러 줄인 칩이 칸의 위아래 선에 붙지 않는다', pad.top >= 3 && pad.bottom >= 3, JSON.stringify(pad))
    await snap('cw2-on.png')
  } catch (thrown) { await sectionThrew(thrown) } }
}
