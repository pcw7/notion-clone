export default async function run(e2e) {
  const { api, BASE, check, clickOn, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('차트 — 꾸밈 (CH-7 · F-04-08)')) { try {
    // 차트 패널(지연 로드)의 꾸밈 — 축 이름 두 칸 · 색 · 격자선. 고치면 PATCH chart 가 가고 그림이 바뀐다 · 새로고침 뒤에도 남는다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `차트 꾸밈 ${stamp}`, privateTop: true })).body.database
    const ds = db.dataSourceId
    const stage = (await api('POST', `/data-sources/${ds}/properties`, { name: '단계', type: 'select' })).body.property.id
    const opt = async (name) => (await api('POST', `/data-sources/${ds}/properties/${stage}/options`, { name })).body.option.id
    const ga = await opt('가')
    const na = await opt('나')
    for (const o of [ga, ga, na]) {
      await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: stage, value: { type: 'select', select: { id: o } } }] })
    }
    const made = await api('POST', `/databases/${db.id}/views`, { type: 'chart' })
    const chartId = made.body?.view?.id
    await api('PATCH', `/views/${chartId}`, { groupBy: { property_id: stage }, chart: { kind: 'column' } })
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${chartId}` })
      return waitFor(`document.querySelectorAll('[data-testid="chart-mark"]').length >= 2`, 20000)
    }
    // 하이드레이션 전의 클릭은 버려지고 패널 조각은 지연 로드다 — 칸이 설 때까지 세 번까지 다시 누른다
    const openPanel = async (testId) => {
      for (let i = 0; i < 3 && !(await evaluate(`!!document.querySelector('[data-testid="${testId}"]')`)); i += 1) {
        if (!(await evaluate(`!!document.querySelector('[data-testid="chart-panel"]')`))) await clickOn('[data-testid="chart-settings"]')
        await waitFor(`!!document.querySelector('[data-testid="${testId}"]')`, 6000)
      }
    }
    const typeName = (testId, text) => evaluate(`(() => {
        const e = document.querySelector('[data-testid="${testId}"]')
        if (!e) return false
        e.focus()
        e.value = ${JSON.stringify(text)}
        e.blur()
        return true
      })()`)
    const names = () => evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid="chart-axis-name"]')].map((e) => e.dataset.axis + ':' + e.textContent).sort())`).then((v) => JSON.parse(v))
    const fills = () => evaluate(`JSON.stringify([...new Set([...document.querySelectorAll('[data-testid="chart-mark"]')].map((e) => e.getAttribute('fill')))])`).then((v) => JSON.parse(v))
    const gridCount = (zero) => evaluate(`document.querySelectorAll('[data-testid="chart-grid-line"][data-zero="${zero}"]').length`).then(Number)
    const saved = async () => (await api('GET', `/views/${chartId}`)).body?.view?.chart

    await open()
    check('꾸밈 전 — 축 이름 없음 · 눈금선이 있다 · 색은 옵션마다 다르다', (await names()).length === 0 && (await gridCount(false)) > 0 && (await fills()).length >= 2,
      JSON.stringify({ n: await names(), g: await gridCount(false), f: await fills() }))
    const before = await fills()
    await openPanel('chart-x-axis-name')

    // 축 이름 두 칸
    for (let attempt = 0; attempt < 3 && JSON.stringify(await names()) !== JSON.stringify(['x:단계 이름', 'y:건수']); attempt += 1) {
      await typeName('chart-x-axis-name', '  단계 이름 ')
      await waitFor(`document.querySelectorAll('[data-testid="chart-axis-name"]').length >= 1`, 8000)
      await openPanel('chart-y-axis-name')
      await typeName('chart-y-axis-name', '건수')
      await waitFor(`document.querySelectorAll('[data-testid="chart-axis-name"]').length === 2`, 8000)
    }
    check('★ 축 이름이 그려진다(X = 단계 이름 · 앞뒤 공백은 정리 · Y = 건수)', JSON.stringify(await names()) === JSON.stringify(['x:단계 이름', 'y:건수']), JSON.stringify(await names()))
    const afterNames = await saved()
    check('축 이름이 저장된다', afterNames?.x_axis_name === '단계 이름' && afterNames?.y_axis_name === '건수', JSON.stringify(afterNames))

    // 격자선을 끈다 — 0 의 기준선만 남는다
    await openPanel('chart-grid-toggle')
    for (let attempt = 0; attempt < 3 && (await gridCount(false)) > 0; attempt += 1) {
      await clickOn('[data-testid="chart-grid-toggle"]')
      await waitFor(`document.querySelectorAll('[data-testid="chart-grid-line"][data-zero="false"]').length === 0`, 8000)
    }
    check('★ 격자선을 끄면 눈금선이 사라지고 0 의 기준선만 남는다', (await gridCount(false)) === 0 && (await gridCount(true)) === 1, `${await gridCount(false)} / ${await gridCount(true)}`)

    // 색을 바꾼다 — 모든 막대가 그 색
    await openPanel('chart-color-red')
    for (let attempt = 0; attempt < 3 && (await fills()).length !== 1; attempt += 1) {
      await clickOn('[data-testid="chart-color-red"]')
      await waitFor(`new Set([...document.querySelectorAll('[data-testid="chart-mark"]')].map((e) => e.getAttribute('fill'))).size === 1`, 8000)
    }
    const painted = await fills()
    check('★ 색을 빨강으로 고르면 모든 막대가 같은 한 색이 된다(전에는 옵션마다 달랐다)', painted.length === 1 && before.length >= 2, JSON.stringify({ before, painted }))
    const afterColor = await saved()
    check('꾸밈이 한 번에 저장된다(color · grid_lines · 두 이름)', afterColor?.color === 'red' && afterColor?.grid_lines === false && afterColor?.x_axis_name === '단계 이름' && afterColor?.legend === true, JSON.stringify(afterColor))

    // 새로고침 뒤에도 남는다
    await open()
    check('★ 새로고침 뒤에도 축 이름 · 색 · 격자선 없음이 남는다',
      JSON.stringify(await names()) === JSON.stringify(['x:단계 이름', 'y:건수']) && (await fills()).length === 1 && (await gridCount(false)) === 0, JSON.stringify({ n: await names(), f: await fills(), g: await gridCount(false) }))

    // 너무 긴 이름은 서버가 거부한다
    const tooLong = await api('PATCH', `/views/${chartId}`, { chart: { x_axis_name: 'a'.repeat(61) } })
    check('61자 축 이름은 거부된다(400)', tooLong.status === 400, String(tooLong.status))
  } catch (thrown) { await sectionThrew(thrown) } }
}
