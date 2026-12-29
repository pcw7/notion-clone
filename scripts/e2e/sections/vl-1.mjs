import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, authed, check, clickSelector, createUser, ctx, evaluate, joinAs, openPageEditor, openUntil, sectionIf, sectionThrew, send, setDark,
    snap, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('표의 세로 구분선 (VL-1 · F-04-02)')) { try {
    // 정본 [보강 VL-1]. 처음에는 선이 있다 → 속성 패널에서 끄면 선의 색만 사라진다(폭 · 줄 높이 그대로) → 새로고침 → 고정 열 · 계산 줄 · 그룹 ·
    // 본문 안의 표 · 공개 화면(밝음 · 어두움) → 다시 켜면 돌아온다.
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now().toString(36)
    const text = (value) => [textRun(value)]
    const prop = async (ds, name, type) => (await api('POST', `/data-sources/${ds}/properties`, { name, type })).body.property.id

    const page = (await api('POST', '/pages', { title: `구분선 ${stamp}`, privateTop: true })).body.page.id
    const made = (await api('POST', `/pages/${page}/databases`, { name: `구분선 표 ${stamp}` })).body.database
    const { id: dbId, dataSourceId: ds, defaultViewId: viewId } = made
    const memo = await prop(ds, '메모', 'rich_text')
    const stage = await prop(ds, '상태', 'status')
    const num = await prop(ds, '수', 'number')
    const schema = (await api('GET', `/data-sources/${ds}/properties`)).body.schema.properties
    const titleId = schema.find((p) => p.type === 'title').id
    const rows = []
    for (const [i, option] of ['진행 중', '완료'].entries()) {
      const id = schema.find((p) => p.id === stage).options.find((o) => o.name === option).id
      rows.push((await api('POST', `/views/${viewId}/rows`, {
        cells: [
          { propertyId: titleId, value: { type: 'title', title: text(`행 ${i + 1}`) } },
          { propertyId: memo, value: { type: 'rich_text', rich_text: text('짧은 글') } },
          { propertyId: stage, value: { type: 'status', status: { id } } },
          { propertyId: num, value: { type: 'number', number: i + 1 } },
        ],
      })).body.row.id)
    }
    await api('PATCH', `/views/${viewId}/columns/${num}`, { calculation: 'sum' })

    const TOGGLE = '[data-testid="db-vertical-lines"]'
    const checkedIs = (value) => `document.querySelector('${TOGGLE}')?.getAttribute('aria-checked') === '${value}'`
    const openPanel = () => openUntil('[data-testid="db-properties-button"]', TOGGLE)
    /** 칸마다 오른쪽 선이 보이는가 — 'on' 모두 보임 · 'off' 모두 투명 · 그 밖은 섞임. */
    const linesJs = (scope = '') => `(() => { const cells = [...document.querySelectorAll('${scope} [data-testid="db-table"] tbody td[role="gridcell"]')]
      const shown = cells.filter((td) => { const s = getComputedStyle(td); return s.borderRightWidth !== '0px' && s.borderRightColor !== 'rgba(0, 0, 0, 0)' }).length
      return cells.length === 0 ? 'none' : shown === cells.length ? 'on' : shown === 0 ? 'off' : 'mixed ' + shown + '/' + cells.length })()`
    /** 머리 · 칸 · 계산 줄의 자리와 크기 전부. */
    const boxesJs = (scope = '') => `JSON.stringify([...document.querySelectorAll('${scope} [data-testid="db-table"] :is(th, td)')].map((el) => { const r = el.getBoundingClientRect(); return [r.width, r.height, r.left - el.closest('table').getBoundingClientRect().left] }))`
    /** 칸의 아래 선은 그대로다. */
    const bottomJs = `[...document.querySelectorAll('[data-testid="db-table"] tbody td[role="gridcell"]')].every((td) => getComputedStyle(td).borderBottomColor !== 'rgba(0, 0, 0, 0)')`
    const open = async (view = viewId) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}?v=${view}` })
      await waitFor(`document.querySelectorAll('tbody td[role="gridcell"]').length >= 8 && !!document.querySelector('[data-testid="db-calc-row"]')`, 20000)
      await waitHydrated('[data-testid="db-properties-button"]', 20000)
      await sleep(500)
    }
    const press = async () => {
      await openPanel()
      await clickSelector(TOGGLE)
    }
    const closePanel = async () => {
      await clickSelector('[data-testid="db-properties-button"]')
      await waitFor(`!document.querySelector('[data-testid="db-properties-panel"]')`, 5000)
    }

    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      await open()
      const before = await evaluate(boxesJs())
      await openPanel()
      check('처음에는 단추가 켜짐 · 모든 칸에 오른쪽 선', await evaluate(`${checkedIs('true')} && ${linesJs()} === 'on'`), await evaluate(linesJs()))
      await snap('vl1-on.png')
      await clickSelector(TOGGLE)
      check('★ 끄면 모든 칸의 세로선이 사라지고 단추가 꺼짐', await waitFor(`${linesJs()} === 'off' && ${checkedIs('false')}`, 8000), await evaluate(linesJs()))
      await closePanel()
      const after = await evaluate(boxesJs())
      check('★ 모든 머리 · 칸 · 계산 줄의 폭 · 높이 · 자리가 그대로', after === before, JSON.stringify({ before, after }).slice(0, 600))
      check('★ 가로줄은 그대로', await evaluate(bottomJs))
      await snap('vl1-off.png')

      await sleep(800)
      await open()
      await openPanel()
      check('★ 새로고침 뒤에도 꺼짐', await waitFor(`${linesJs()} === 'off' && ${checkedIs('false')}`, 8000), await evaluate(linesJs()))
      // 다른 사람 · 다른 기기가 바꿨다 — 이 탭은 아무것도 누르지 않는다
      await api('PATCH', `/views/${viewId}`, { showVerticalLines: true })
      check('★ 다른 곳에서 켜면 새로 고치지 않고 선이 선다', await waitFor(`${linesJs()} === 'on'`, 8000), await evaluate(linesJs()))
      await api('PATCH', `/views/${viewId}`, { showVerticalLines: false })
      check('★ 다른 곳에서 끄면 새로 고치지 않고 사라진다', await waitFor(`${linesJs()} === 'off'`, 8000), await evaluate(linesJs()))

      // 고정 열 · 고른 칸
      await evaluate('window.__vl1 = 1')
      await api('PATCH', `/views/${viewId}`, { frozenUptoPropertyId: titleId })
      const frozenJs = `document.querySelectorAll('tbody td[data-frozen="true"]').length`
      check('★ 다른 곳에서 고정한 열도 새로 고치지 않고 따라온다', await waitFor(`${frozenJs} === 2 && window.__vl1 === 1`, 8000), String(await evaluate(frozenJs)))
      await api('PATCH', `/views/${viewId}`, { frozenUptoPropertyId: null })
      check('다른 곳에서 풀면 풀린다', await waitFor(`${frozenJs} === 0 && window.__vl1 === 1`, 8000), String(await evaluate(frozenJs)))
      await api('PATCH', `/views/${viewId}`, { frozenUptoPropertyId: titleId })
      await open()
      check('★ 고정 열의 칸에도 선이 없다', await evaluate(`document.querySelectorAll('tbody td[data-frozen="true"]').length === 2 && ${linesJs()} === 'off'`), await evaluate(linesJs()))
      check('고정 열의 경계 그림자는 그대로', await evaluate(`getComputedStyle(document.querySelector('tbody td[data-frozen="true"]'), '::after').backgroundImage.includes('gradient')`))
      await clickSelector(`tr[data-row-id="${rows[0]}"] td[data-property-id="${num}"]`)
      check('고른 칸의 테두리(안쪽 그림자)는 그대로', await waitFor(`getComputedStyle(document.querySelector('tr[data-row-id="${rows[0]}"] td[data-property-id="${num}"]')).boxShadow.includes('inset')`, 5000))
      await snap('vl1-off-frozen.png')

      // 그룹으로 묶은 덩이
      await api('PATCH', `/views/${viewId}`, { frozenUptoPropertyId: null, groupBy: { property_id: stage } })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}?v=${viewId}` })
      check('★ 묶은 표의 모든 덩이에 선이 없다',
        await waitFor(`document.querySelectorAll('[data-testid="db-group"] [data-testid="db-table"] tbody td[role="gridcell"]').length >= 8 && ${linesJs()} === 'off'`, 20000), await evaluate(linesJs()))
      await waitHydrated('[data-testid="db-properties-button"]', 20000)
      await press()
      check('★ 묶은 표 — 다시 켜면 새로 고치지 않고 모든 덩이에 선이 선다', await waitFor(`${linesJs()} === 'on' && ${checkedIs('true')}`, 8000), await evaluate(linesJs()))
      await clickSelector(TOGGLE)
      check('묶은 표 — 다시 끈다', await waitFor(`${linesJs()} === 'off' && ${checkedIs('false')}`, 8000), await evaluate(linesJs()))
      await api('PATCH', `/views/${viewId}`, { groupBy: null })

      // 본문 안의 표
      const IN = (testid) => `[data-block-id="${dbId}"] [data-testid="${testid}"]`
      await openPageEditor(page)
      await waitFor(`!!document.querySelector('${IN('inline-db-tools')}') && !!document.querySelector('tr[data-row-id="${rows[0]}"]')`, 20000)
      check('★ 본문 안의 표에도 선이 없다', await waitFor(`${linesJs()} === 'off'`, 8000), await evaluate(linesJs()))
      await openUntil(IN('inline-db-tools'), IN('db-toolbar'))
      await openUntil(IN('db-properties-button'), IN('db-vertical-lines'))
      await clickSelector(IN('db-vertical-lines'))
      check('★ 본문 안의 표 — 누르면 선이 선다', await waitFor(`${linesJs()} === 'on' && ${checkedIs('true')}`, 8000), await evaluate(linesJs()))
      await clickSelector(IN('db-vertical-lines'))
      check('본문 안의 표 — 다시 누르면 사라진다', await waitFor(`${linesJs()} === 'off' && ${checkedIs('false')}`, 8000), await evaluate(linesJs()))

      // 보기만 하는 사람 — 바꾸지 못한다
      const reader = await joinAs(workspaceId, await createUser(`구분선 독자 ${stamp}`), 'member')
      await aclMod.grantAccess(ctx, page, { type: 'user', id: reader.userId }, 'view')
      const denied = await api('PATCH', `/views/${viewId}`, { showVerticalLines: true }, { ...authed, cookie: `nc_session=${reader.token}` })
      check('★ 보기만 하는 사람의 요청은 거부된다', denied.status === 403 || denied.status === 404, String(denied.status))

      // 어두운 · 375px
      await setDark(true)
      await open()
      check('★ 어두운 화면에서도 선이 없다', await evaluate(`${linesJs()} === 'off'`), await evaluate(linesJs()))
      await snap('vl1-dark-off.png')
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      await open()
      await openPanel()
      check('★ 375px 에서도 단추가 화면 안에 선다',
        await evaluate(`(() => { const r = document.querySelector('${TOGGLE}').getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth })()`))
      await snap('vl1-dark-375.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

      // 공개 화면
      const token = (await api('PUT', `/pages/${dbId}/publish`)).body?.token
      try {
        /** 공개 표의 칸 · 머리의 좌우 선 — 'on' · 'off' · 'mixed'. 위아래 선은 따로 본다. */
        const pubJs = `(() => { const cells = [...document.querySelectorAll('.pub-db-table :is(th, td)')]
          const clear = (c) => c === 'rgba(0, 0, 0, 0)'
          const off = cells.filter((el) => { const s = getComputedStyle(el); return clear(s.borderLeftColor) && clear(s.borderRightColor) }).length
          const flat = cells.some((el) => clear(getComputedStyle(el).borderBottomColor))
          return cells.length === 0 ? 'none' : flat ? 'flat' : off === cells.length ? 'off' : off === 0 ? 'on' : 'mixed' })()`
        const pubBoxes = `JSON.stringify([...document.querySelectorAll('.pub-db-table :is(th, td)')].map((el) => { const r = el.getBoundingClientRect(); return [r.width, r.height] }))`
        const visit = async () => {
          await send('Page.navigate', { url: `${BASE}/p/${token}?v=${viewId}` })
          await waitFor(`document.querySelectorAll('.pub-db-table td').length >= 8`, 15000)
          await sleep(500)
        }
        await visit()
        check('★ 공개 화면의 표에도 세로선이 없고 가로줄은 있다', await evaluate(`${pubJs} === 'off'`), await evaluate(pubJs))
        const offBoxes = await evaluate(pubBoxes)
        await snap('vl1-public-off.png')
        await setDark(true)
        await visit()
        check('★ 어두운 공개 화면에서도 세로선이 없다', await evaluate(`${pubJs} === 'off'`), await evaluate(pubJs))
        await snap('vl1-public-dark-off.png')
        await setDark(false)
        await api('PATCH', `/views/${viewId}`, { showVerticalLines: true })
        await visit()
        check('★ 켜면 공개 화면에 선이 돌아오고 칸 크기는 같다', await evaluate(`${pubJs} === 'on' && ${pubBoxes} === ${JSON.stringify(offBoxes)}`), await evaluate(`[${pubJs}, ${pubBoxes}]`).then(JSON.stringify))
      } finally {
        await api('DELETE', `/pages/${dbId}/publish`)
      }

      await open()
      await openPanel()
      check('★ 다시 켠 표는 새로 읽어도 선이 있다', await waitFor(`${linesJs()} === 'on' && ${checkedIs('true')}`, 8000), await evaluate(linesJs()))
    } finally {
      await setDark(false)
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
