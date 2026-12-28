import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, authed, browseAs, check, clickSelector, createUser, ctx, evaluate, joinAs, key, openPageEditor, openTab, openUntil, sectionIf,
    sectionThrew, send, session, setDark, snap, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('모든 열 줄바꿈 (WR-1 · F-04-02)')) { try {
    // 정본 [보강 WR-1]. 속성 패널의 "모든 열 줄바꿈" → 행 높이 → 새로고침 → 열 하나 끄기(섞임) → 다시 켜기 → 열 더하기 → 끄기 → 동료의 변경이
    // 새로고침 없이(편집 중인 칸 · 스크롤 그대로) → 실패면 되돌림 → 고정 열 → 뷰 복제 → 읽기 전용 → 공개 페이지 → 어두운 · 375px.
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now().toString(36)
    const created = (await api('POST', '/databases', { name: `모든줄바꿈 ${stamp}`, privateTop: true })).body.database
    const { id: dbId, dataSourceId: ds, defaultViewId: viewId } = created
    const addProp = async (name, type) => (await api('POST', `/data-sources/${ds}/properties`, { name, type })).body.property.id
    const memo = await addProp('긴 글', 'rich_text')
    const tags = await addProp('꼬리표', 'multi_select')
    const titleId = (await api('GET', `/views/${viewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const options = []
    for (let i = 0; i < 8; i += 1) options.push({ id: (await api('POST', `/data-sources/${ds}/properties/${tags}/options`, { name: `꼬리표 이름 ${i + 1}` })).body.option.id })
    const long = '줄바꿈을 켜면 잘리던 글이 여러 줄로 다 보입니다. '.repeat(5).trim()
    const text = (value) => [textRun(value)]
    const row = (await api('POST', `/views/${viewId}/rows`, { cells: [{ propertyId: titleId, value: { type: 'title', title: text('긴 행') } }] })).body.row.id
    await api('PATCH', `/rows/${row}`, {
      cells: [{ propertyId: memo, value: { type: 'rich_text', rich_text: text(long) } }, { propertyId: tags, value: { type: 'multi_select', multi_select: options } }],
    })
    for (const id of [titleId, memo, tags]) await api('PATCH', `/views/${viewId}/columns/${id}`, { width: 200 })

    const TD = (id) => `tr[data-row-id="${row}"] td[data-property-id="${id}"]`
    const TOGGLE = '[data-testid="db-wrap-all"]'
    const heightJs = `Math.round(document.querySelector('tr[data-row-id="${row}"]').getBoundingClientRect().height)`
    const height = () => evaluate(heightJs)
    /** 머리에 선 열의 수와 그 가운데 그 행에서 줄바꿈인 칸의 수. */
    const wrapped = () => evaluate(`[document.querySelectorAll('thead th[data-property-id]').length, document.querySelectorAll('tr[data-row-id="${row}"] td[data-wrap="true"]').length]`)
    const allWrapped = (n) => `document.querySelectorAll('thead th[data-property-id]').length === ${n} && document.querySelectorAll('tr[data-row-id="${row}"] td[data-wrap="true"]').length === ${n}`
    const noneWrapped = `document.querySelectorAll('tr[data-row-id="${row}"] td[data-wrap="true"]').length === 0`
    const checkedIs = (value) => `document.querySelector('${TOGGLE}')?.getAttribute('aria-checked') === '${value}'`
    const openPanel = () => openUntil('[data-testid="db-properties-button"]', TOGGLE)
    const open = async (view = viewId, columns = 3) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}?v=${view}` })
      await waitFor(`document.querySelectorAll('thead th[data-property-id]').length === ${columns}`, 20000)
      await waitHydrated('[data-testid="db-properties-button"]', 20000)
    }
    const press = async () => {
      await openPanel()
      await clickSelector(TOGGLE)
    }

    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      await open()
      const low = await height()
      await openPanel()
      check('처음에는 단추가 꺼짐 · 줄바꿈인 칸이 없다', await evaluate(`${checkedIs('false')} && ${noneWrapped}`), JSON.stringify(await wrapped()))
      await clickSelector(TOGGLE)
      check('★ 켜면 모든 열이 줄바꿈이고 단추가 켜짐', await waitFor(`${allWrapped(3)} && ${checkedIs('true')}`, 5000), JSON.stringify(await wrapped()))
      const high = await height()
      check('★ 긴 글 · 여러 칩이 감겨 행이 높아진다', high > low + 40, JSON.stringify({ low, high }))
      check('칩 목록도 잘리지 않는다', await evaluate(`(() => { const l = document.querySelector('${TD(tags)} [data-testid="db-multi-select"]'); return l.scrollWidth <= l.clientWidth + 1 })()`))
      await snap('wr1-on.png')

      await sleep(800)
      await open()
      await openPanel()
      check('★ 새로고침 뒤에도 켜짐 · 행 높이 그대로', await waitFor(`${allWrapped(3)} && ${checkedIs('true')} && ${heightJs} === ${high}`, 5000), JSON.stringify([await wrapped(), await height()]))

      // 열 하나 끄기 — 열 메뉴(패널이 머리를 가리므로 먼저 닫는다). 패널의 단추가 섞임으로 따라온다
      await clickSelector('[data-testid="db-properties-button"]')
      await openUntil(`thead th[data-property-id="${memo}"] [data-testid="db-column-menu"]`, '[data-testid="db-column-wrap"]')
      await clickSelector('[data-testid="db-column-wrap"]')
      check('★ 열 하나를 끄면 그 열만 한 줄', await waitFor(`!document.querySelector('${TD(memo)}').dataset.wrap && document.querySelector('${TD(tags)}').dataset.wrap === 'true'`, 5000))
      await openPanel()
      check('★ 섞이면 aria-checked="mixed"', await waitFor(checkedIs('mixed'), 5000), String(await evaluate(`document.querySelector('${TOGGLE}')?.getAttribute('aria-checked')`)))
      await snap('wr1-mixed.png')
      await clickSelector(TOGGLE)
      check('★ 섞임에서 누르면 모두 켠다', await waitFor(`${allWrapped(3)} && ${checkedIs('true')}`, 5000), JSON.stringify(await wrapped()))

      // 뒤에 더하는 열
      await sleep(800)
      const later = await addProp('뒤에 더한 글', 'rich_text')
      await open(viewId, 4)
      check('★ 더한 열도 줄바꿈으로 시작한다', await waitFor(allWrapped(4), 5000), JSON.stringify(await wrapped()))

      // 끄기
      await press()
      check('★ 끄면 모든 열이 한 줄 · 행 높이가 돌아온다', await waitFor(`${noneWrapped} && ${heightJs} === ${low} && ${checkedIs('false')}`, 5000), JSON.stringify([await wrapped(), await height()]))
      await sleep(800)

      // 동료(편집 권한) — 새로 고치지 않고 따라온다. 편집 중인 칸과 가로 스크롤은 그대로
      const mate = await joinAs(workspaceId, await createUser(`줄바꿈 동료 ${stamp}`), 'member')
      await aclMod.grantAccess(ctx, dbId, { type: 'user', id: mate.userId }, 'full_access')
      const asMate = { ...authed, cookie: `nc_session=${mate.token}` }
      await send('Emulation.setDeviceMetricsOverride', { width: 700, height: 800, deviceScaleFactor: 1, mobile: false })
      await open(viewId, 4)
      await evaluate(`window.__wr1 = 1`)
      await openUntil(TD(later), `${TD(later)} textarea`)
      check('칸을 편집 중이다', await waitFor(`!!document.querySelector('${TD(later)} textarea')`, 3000))
      await typeText('적는 중')
      await evaluate(`document.querySelector('[data-testid="db-table-scroll"]').scrollLeft = 120`)
      const scrolled = await evaluate(`document.querySelector('[data-testid="db-table-scroll"]').scrollLeft`)
      const byMate = await api('PATCH', `/views/${viewId}`, { wrapCells: true }, asMate)
      check('동료가 모두 켠다', byMate.status === 200, JSON.stringify(byMate).slice(0, 200))
      check('★ 동료의 "모두 켜기"가 새로 고치지 않고 온다', await waitFor(`${allWrapped(4)} && window.__wr1 === 1`, 20000), JSON.stringify(await wrapped()))
      check('★ 편집 중인 칸 · 적던 글 · 가로 스크롤이 그대로',
        await evaluate(`document.querySelector('${TD(later)} textarea')?.value === '적는 중' && document.querySelector('[data-testid="db-table-scroll"]').scrollLeft === ${scrolled}`),
        JSON.stringify(await evaluate(`[document.querySelector('${TD(later)} textarea')?.value, document.querySelector('[data-testid="db-table-scroll"]').scrollLeft, ${scrolled}]`)))
      await key('Escape')
      await openPanel()
      check('★ 단추도 따라와 켜짐', await waitFor(checkedIs('true'), 5000))
      await api('PATCH', `/views/${viewId}/columns/${tags}`, { wrap: false }, asMate)
      check('★ 동료가 열 하나를 끄면 그 열만 따라오고 단추는 섞임', await waitFor(`!document.querySelector('${TD(tags)}').dataset.wrap && ${checkedIs('mixed')} && window.__wr1 === 1`, 20000), JSON.stringify(await wrapped()))

      // 같은 사람의 다른 탭
      const tab = await openTab(`${BASE}/w/${workspaceId}/db/${dbId}?v=${viewId}`)
      try {
        const ready = await tab.waitFor(`document.querySelectorAll('thead th[data-property-id]').length === 4`, 20000)
        await sleep(1500)
        await clickSelector(TOGGLE)
        check('★ 다른 탭의 표도 따라온다', ready && (await tab.waitFor(allWrapped(4), 20000)))
      } finally {
        await tab.close().catch(() => {})
      }
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

      // 실패 — 되돌리고 까닭을 보인다
      await sleep(800)
      await open(viewId, 4)
      await openPanel()
      await evaluate(`(() => { const real = window.fetch; window.__wr1fetch = real
        window.fetch = (url, init) => init?.method === 'PATCH' && String(url).includes('/views/') ? Promise.resolve(new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { 'content-type': 'application/json' } })) : real(url, init) })()`)
      await clickSelector(TOGGLE)
      check('★ 저장에 실패하면 되돌리고 까닭을 보인다',
        await waitFor(`!!document.querySelector('[data-testid="db-toolbar-error"]')?.textContent && ${allWrapped(4)} && ${checkedIs('true')}`, 8000), JSON.stringify(await wrapped()))
      await evaluate(`window.fetch = window.__wr1fetch`)

      // 고정 열과 함께 — 같은 행의 칸 높이가 어긋나지 않는다
      await api('PATCH', `/views/${viewId}`, { frozenUptoPropertyId: titleId })
      await open(viewId, 4)
      const heights = () => evaluate(`[...document.querySelectorAll('tr[data-row-id="${row}"] td[data-property-id]')].map((td) => Math.round(td.getBoundingClientRect().height))`)
      check('★ 고정 열의 칸 높이가 다른 칸과 같다',
        await waitFor(`document.querySelectorAll('tr[data-row-id="${row}"] td[data-frozen="true"]').length === 1 && new Set([...document.querySelectorAll('tr[data-row-id="${row}"] td[data-property-id]')].map((td) => Math.round(td.getBoundingClientRect().height))).size === 1 && ${heightJs} > ${low} + 40`, 8000),
        JSON.stringify(await heights()))
      await snap('wr1-frozen.png')

      // 뷰 복제 — 줄바꿈과 뒤에 더하는 값이 함께
      const copy = (await api('POST', `/views/${viewId}/duplicate`, {})).body.view.id
      await open(copy, 4)
      check('★ 복제한 뷰도 모두 줄바꿈', await waitFor(allWrapped(4), 5000), JSON.stringify(await wrapped()))
      await addProp('복제 뒤의 글', 'rich_text')
      await open(copy, 5)
      check('★ 복제한 뷰에 더한 열도 줄바꿈(wrap_cells 가 옮겨 갔다)', await waitFor(allWrapped(5), 5000), JSON.stringify(await wrapped()))

      // 어두운 · 375px
      await setDark(true)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      await open(viewId, 5)
      await openPanel()
      check('★ 375px · 어두운 화면에서도 단추가 화면 안에 선다',
        await evaluate(`(() => { const r = document.querySelector('${TOGGLE}').getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth && ${checkedIs('true')} })()`))
      await snap('wr1-dark-375.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

      // 표가 아닌 모양에는 없다
      const list = (await api('POST', `/views/${viewId}/duplicate`, {})).body.view.id
      await api('PATCH', `/views/${list}`, { type: 'list' })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}?v=${list}` })
      await waitHydrated('[data-testid="db-properties-button"]', 20000)
      await openUntil('[data-testid="db-properties-button"]', '[data-testid="db-properties-panel"]')
      check('목록 모양의 속성 패널에는 단추가 없다', await evaluate(`!!document.querySelector('[data-testid="db-properties-panel"]') && !document.querySelector('${TOGGLE}')`))

      // 보기만 하는 사람 — 단추가 없다(속성 단추째). 표는 줄바꿈 그대로
      const reader = await joinAs(workspaceId, await createUser(`줄바꿈 독자 ${stamp}`), 'member')
      await aclMod.grantAccess(ctx, dbId, { type: 'user', id: reader.userId }, 'view')
      const denied = await api('PATCH', `/views/${viewId}`, { wrapCells: false }, { ...authed, cookie: `nc_session=${reader.token}` })
      check('★ 보기만 하는 사람의 요청은 거부된다', denied.status === 403, String(denied.status))
      try {
        await browseAs(reader.token)
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}?v=${viewId}` })
        await waitHydrated('[data-testid="db-filter-button"]', 20000)
        check('★ 보기만 하는 사람에게는 단추가 없고 표는 줄바꿈이다',
          await evaluate(`!document.querySelector('[data-testid="db-properties-button"]') && !document.querySelector('${TOGGLE}') && ${allWrapped(5)}`), JSON.stringify(await wrapped()))
      } finally {
        await browseAs(session)
      }

      // 공개 페이지 — 켠 표는 글이 감겨 보인다
      const token = (await api('PUT', `/pages/${dbId}/publish`)).body?.token
      try {
        await send('Page.navigate', { url: `${BASE}/p/${token}?v=${viewId}` })
        check('★ 공개 페이지의 표도 긴 글이 여러 줄이다',
          await waitFor(`(() => { const td = [...document.querySelectorAll('.pub-db-table td')].find((c) => c.textContent.includes('줄바꿈을 켜면')); return !!td && getComputedStyle(td).whiteSpace !== 'nowrap' && td.getBoundingClientRect().height > 60 })()`, 15000))
        await snap('wr1-public.png')
      } finally {
        await api('DELETE', `/pages/${dbId}/publish`)
      }

      // 묶은 표와 본문 안의 표 — 덩이마다 표가 따로라 하나에서 바꾼 것이 모두에 닿아야 한다. 제안 모드 · 보기만 하는 사람에게 인라인의
      // "속성" 단추째 없는 것은 IB-3 절의 ⑧ · ⑩ 이 본다
      const page = (await api('POST', '/pages', { title: `묶은 줄바꿈 ${stamp}`, privateTop: true })).body.page.id
      const made = (await api('POST', `/pages/${page}/databases`, { name: `본문 줄바꿈 ${stamp}` })).body.database
      const prop = async (name, type) => (await api('POST', `/data-sources/${made.dataSourceId}/properties`, { name, type })).body.property.id
      const body = await prop('긴 글', 'rich_text')
      const stage = await prop('상태', 'status')
      const schema = (await api('GET', `/data-sources/${made.dataSourceId}/properties`)).body.schema.properties
      const name = schema.find((p) => p.type === 'title').id
      const rows = []
      const groups = []
      for (const option of ['진행 중', '완료']) {
        const id = schema.find((p) => p.id === stage).options.find((o) => o.name === option).id
        groups.push(id)
        rows.push((await api('POST', `/views/${made.defaultViewId}/rows`, {
          cells: [
            { propertyId: name, value: { type: 'title', title: text(option) } },
            { propertyId: body, value: { type: 'rich_text', rich_text: text(long) } },
            { propertyId: stage, value: { type: 'status', status: { id } } },
          ],
        })).body.row.id)
      }
      await api('PATCH', `/views/${made.defaultViewId}/columns/${body}`, { width: 200 })
      await api('PATCH', `/views/${made.defaultViewId}`, { groupBy: { property_id: stage } })
      /** 두 행(덩이마다 하나)의 '긴 글' 칸이 줄바꿈인가. */
      const both = `[${rows.map((id) => JSON.stringify(id))}].map((id) => document.querySelector('tr[data-row-id="' + id + '"] td[data-property-id="${body}"]')?.dataset.wrap === 'true').join()`
      const bothAre = (value) => `${both} === '${value},${value}' && window.__wr1 === 2`
      const GROUP = (id) => `[data-testid="db-group"][data-group-key="${id}"]`

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${made.defaultViewId}` })
      await waitFor(`${both} === 'false,false'`, 20000)
      await waitHydrated('[data-testid="db-properties-button"]', 20000)
      await waitHydrated(`${GROUP(groups[1])} [data-testid="db-column-menu"]`, 20000)
      await evaluate(`window.__wr1 = 2`)
      check('묶은 표 — 덩이가 둘 이상이고 두 행이 서로 다른 덩이다',
        await evaluate(`${JSON.stringify(rows)}.every((id, i) => !!document.querySelector('[data-testid="db-group"][data-group-key="' + ${JSON.stringify(groups)}[i] + '"] tr[data-row-id="' + id + '"]'))`))
      await press()
      check('★ 묶은 표 — 켜면 모든 덩이의 칸이 새로 고치지 않고 줄바꿈', await waitFor(`${bothAre(true)} && ${checkedIs('true')}`, 8000), await evaluate(both))
      await clickSelector('[data-testid="db-properties-button"]')
      await openUntil(`${GROUP(groups[0])} th[data-property-id="${body}"] [data-testid="db-column-menu"]`, '[data-testid="db-column-wrap"]')
      await clickSelector('[data-testid="db-column-wrap"]')
      check('★ 한 덩이의 열 메뉴에서 끄면 다른 덩이도 따라온다', await waitFor(bothAre(false), 8000), await evaluate(both))
      await openPanel()
      check('★ 묶은 표의 단추는 섞임', await waitFor(checkedIs('mixed'), 5000))

      await api('PATCH', `/views/${made.defaultViewId}`, { groupBy: null, wrapCells: false })
      const IN = (testid) => `[data-block-id="${made.id}"] [data-testid="${testid}"]`
      const openInline = async () => {
        await openPageEditor(page)
        await waitFor(`${both} !== '' && !!document.querySelector('${IN('inline-db-tools')}') && !!document.querySelector('tr[data-row-id="${rows[0]}"]')`, 20000)
        await openUntil(IN('inline-db-tools'), IN('db-toolbar'))
        await openUntil(IN('db-properties-button'), IN('db-wrap-all'))
      }
      const inlineChecked = (value) => `document.querySelector('${IN('db-wrap-all')}')?.getAttribute('aria-checked') === '${value}'`
      await openInline()
      await evaluate(`window.__wr1 = 2`)
      check('본문 안의 표 — 단추가 꺼진 채로 선다', await evaluate(`${bothAre(false)} && ${inlineChecked('false')}`), await evaluate(both))
      await clickSelector(IN('db-wrap-all'))
      check('★ 본문 안의 표 — 누르면 칸이 새로 고치지 않고 줄바꿈', await waitFor(`${bothAre(true)} && ${inlineChecked('true')}`, 8000), await evaluate(both))
      await snap('wr1-inline.png')
      await sleep(800)
      await openInline()
      check('★ 본문 안의 표 — 새로 고쳐도 남는다', await waitFor(`${both} === 'true,true' && ${inlineChecked('true')}`, 8000), await evaluate(both))
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
