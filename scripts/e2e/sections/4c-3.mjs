export default async function run(e2e) {
  const { api, BASE, check, clickSelector, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, workspaceId } = e2e

  if (sectionIf('리마인더 — 화면 (4c-3 · F-11-10)')) { try {
    // 날짜 칸의 종 — 없으면 마우스를 올리면 서고, 누르면 값의 모양(날짜만)에 맞는 리드 넷이 메뉴로 선다. 고르면 종이 선다(다시 열어도) ·
    // 지난 날짜는 빨갛다 · "알림 없음"으로 푼다. 울리면(워커 대신 이 판이 울리기를 부른다) 인박스에 리마인더 줄이 선다. 자기 데이터를
    // 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { runReminderFire } = await import(new URL('../../../src/lib/notification/reminder-fire.ts', import.meta.url).href)
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `리마인더 ${stamp}` })).body.database
    const view = db.defaultViewId
    const due = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '마감', type: 'date' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const rowOf = async (t, start) => (await api('POST', `/views/${view}/rows`, {
      cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(t)] } }, { propertyId: due, value: { type: 'date', date: { start } } }],
    })).body.row.id
    const future = await rowOf('앞으로', '2030-05-01')
    const past = await rowOf('지난', '2020-01-01')
    const bell = (row) => `tr[data-row-id="${row}"] td[data-property-id="${due}"] [data-testid="db-reminder-bell"]`
    const stateOf = (row) => evaluate(`document.querySelector(${JSON.stringify(bell(row))})?.dataset.state ?? null`)
    const MENU = '[data-testid="db-reminder-menu"]'
    const stored = async (row) => (await dbQuery(`SELECT lead_minutes, timezone, fired_at FROM reminder WHERE page_id = $1`, [row]))[0] ?? null
    const openMenu = async (row) => {
      for (let i = 0; i < 6; i += 1) {
        await clickSelector(bell(row))
        if (await waitFor(`!!document.querySelector('${MENU}')`, 1500)) return true
      }
      return false
    }
    const pick = async (selector) => {
      await clickSelector(selector)
      return waitFor(`!document.querySelector('${MENU}')`, 8000)
    }

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    await waitFor(`!!document.querySelector(${JSON.stringify(bell(future))})`, 15000)
    check('처음에는 리마인더가 없다 — 종은 마우스를 올려야 보이는 자리만 있다', (await stateOf(future)) === 'none', String(await stateOf(future)))

    const opened = await openMenu(future)
    const labels = await evaluate(`[...document.querySelectorAll('${MENU} [data-testid="db-reminder-option"]')].map((b) => b.textContent.trim())`)
    check('★ 종을 누르면 날짜만인 값의 리드 넷이 선다(모두 오전 9시) · 걸려 있지 않으니 "알림 없음"은 없다',
      opened && JSON.stringify(labels) === JSON.stringify(['그날 오전 9시', '하루 전 오전 9시', '이틀 전 오전 9시', '일주일 전 오전 9시'])
        && !(await evaluate(`!!document.querySelector('${MENU} [data-testid="db-reminder-off"]')`)),
      JSON.stringify([opened, labels]))
    const closed = await pick(`${MENU} [data-testid="db-reminder-option"][data-lead="1440"]`)
    const saved = await stored(future)
    check('★ "하루 전"을 고르면 메뉴가 닫히고 종이 선다 — 서버에는 리드 1440 · 이 브라우저의 타임존',
      closed && (await waitFor(`document.querySelector(${JSON.stringify(bell(future))})?.dataset.state === 'armed'`, 8000))
        && saved?.lead_minutes === 1440 && typeof saved?.timezone === 'string' && saved.timezone.length > 0 && saved.fired_at === null,
      JSON.stringify([closed, await stateOf(future), saved]))

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    check('다시 열어도 종이 서 있다 — 제목이 리드를 말한다',
      (await waitFor(`document.querySelector(${JSON.stringify(bell(future))})?.dataset.state === 'armed'`, 15000))
        && (await evaluate(`document.querySelector(${JSON.stringify(bell(future))})?.getAttribute('title')`)) === '알림 — 하루 전 오전 9시',
      String(await evaluate(`document.querySelector(${JSON.stringify(bell(future))})?.getAttribute('title') ?? null`)))

    await openMenu(past)
    await pick(`${MENU} [data-testid="db-reminder-option"][data-lead="0"]`)
    check('★ 지난 날짜에 걸면 울리지 않고 "지남" — 종이 빨갛다',
      (await waitFor(`document.querySelector(${JSON.stringify(bell(past))})?.dataset.state === 'passed'`, 8000))
        && (await stored(past))?.fired_at !== null,
      JSON.stringify([await stateOf(past), await stored(past)]))

    await openMenu(past)
    const checked = await evaluate(`document.querySelector('${MENU} [data-testid="db-reminder-option"][data-lead="0"]')?.getAttribute('aria-checked')`)
    await pick(`${MENU} [data-testid="db-reminder-off"]`)
    check('★ 걸린 리드에 표시가 있고 "알림 없음"으로 푼다 — 종이 내려가고 서버에서도 지워진다',
      checked === 'true' && (await waitFor(`document.querySelector(${JSON.stringify(bell(past))})?.dataset.state === 'none'`, 8000))
        && (await stored(past)) === null,
      JSON.stringify([checked, await stateOf(past), await stored(past)]))

    // 울린다 — 워커 대신 이 판이 울리기를 부른다(시각을 2030년 뒤로)
    const fired = await runReminderFire(new Date('2030-06-01T00:00:00Z'), { workspaces: [workspaceId] })
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
    check('★ 울리면 인박스에 리마인더 줄이 선다 — 울린 날짜 속성의 이름을 말한다',
      fired.fired >= 1 && (await waitFor(`(document.body?.textContent ?? '').includes('"마감" 날짜의 리마인더가 울렸습니다.')`, 15000)),
      JSON.stringify(fired))
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    check('울린 리마인더의 종은 빨갛다',
      await waitFor(`document.querySelector(${JSON.stringify(bell(future))})?.dataset.state === 'passed'`, 15000), String(await stateOf(future)))
  } catch (thrown) { await sectionThrew(thrown) } }
}
