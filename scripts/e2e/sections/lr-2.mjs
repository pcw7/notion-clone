export default async function run(e2e) {
  const {
    BASE, callJson, check, clickSelector, evaluate, sectionIf, sectionThrew, send, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('언어와 지역 — 설정 화면 (LR-2 · F-12-14)')) { try {
    // 설정 "환경설정" 의 언어(읽기 전용 "한국어") · 시간대(자동 ↔ 직접 고르기 — 검색되는 목록) · 한 주의 시작. 시간대를 기기와 날짜가 갈리는 곳(키리티마티)으로
    // 고르면 데이터베이스의 "오늘" 이 그 시간대의 날짜가 된다(서버의 상대 날짜 그룹 · 클라이언트의 만든 시각 칸) · 자동으로 되돌리면 원래대로. 주 시작을
    // 월요일로 고르면 캘린더 뷰 첫 칸이 "월" · 뷰가 고른 일요일은 설정(월요일)보다 이긴다 · "설정을 따름" 이면 다시 설정. 정본 §3.1 [보강 LR-1] · LR-2.
    // 자기 데이터를 스스로 만든다(API) — E2E_ONLY 로 홀로 돈다. 끝에 두 설정 · 흉내 낸 시간대 · 쿠키를 되돌린다.
    const stamp = Date.now()
    const EAST = 'Pacific/Kiritimati'
    const WEST = 'Pacific/Pago_Pago'
    const todayInZone = (zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
    const k = todayInZone(EAST)
    const resetSettings = async () => {
      await callJson('PUT', '/settings/account.time_zone', { value: 'auto' })
      await callJson('PUT', '/settings/account.week_start', { value: 'auto' })
    }
    await resetSettings()
    const made = (await callJson('POST', '/databases', { name: `언어와 지역 ${stamp}` })).database
    const due = (await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '마감', type: 'date' })).property.id
    await callJson('POST', `/data-sources/${made.dataSourceId}/properties`, { name: '만든 시각', type: 'created_time' })
    const titleProp = (await callJson('GET', `/data-sources/${made.dataSourceId}/properties`)).schema.properties.find((p) => p.type === 'title').id
    await callJson('POST', `/views/${made.defaultViewId}/rows`, { cells: [
      { propertyId: titleProp, value: { type: 'title', title: [textRun('키리티마티의 오늘')] } },
      { propertyId: due, value: { type: 'date', date: { start: k } } },
    ] })
    await callJson('PATCH', `/views/${made.defaultViewId}`, { groupBy: { property_id: due, date_unit: 'relative' } })
    const calView = (await callJson('POST', `/databases/${made.id}/views`, { type: 'calendar', name: '달력' })).view.id

    const SETTINGS = `${BASE}/w/${workspaceId}/settings?s=account.preferences`
    const ROW = (key) => `[data-testid="setting-row"][data-setting-key="${key}"]`
    const setSelect = (sel, value) => evaluate(`(() => { const s = document.querySelector(${JSON.stringify(sel)})
        if (!s) return false
        const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
        set.call(s, ${JSON.stringify(value)}); s.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
    const setText = (sel, text) => evaluate(`(() => { const i = document.querySelector(${JSON.stringify(sel)})
        if (!i) return false
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
    const textOf = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent?.trim() ?? null`)
    const saved = (key) => waitFor(`document.querySelector('${ROW(key)} [data-testid="setting-status"]')?.textContent === '저장했습니다.'`, 10000)
    const head = () => evaluate(`[...document.querySelectorAll('[data-testid="db-cal-weekdays"] > div')].map((d) => d.textContent.trim()).join(',')`)
    const firstDay = () => evaluate(`document.querySelector('[data-testid="db-cal-day"]')?.dataset.day ?? ''`)
    const openCalPanel = async () => {
      await waitHydrated('[data-testid="db-cal-layout-button"]')
      if (!(await evaluate(`!!document.querySelector('[data-testid="db-cal-week-start"]')`))) await clickSelector('[data-testid="db-cal-layout-button"]')
      return waitFor(`!!document.querySelector('[data-testid="db-cal-week-start"]')`, 5000)
    }
    const calendarAt = (extra = '') => send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${calView}&m=2026-03${extra}` })
    const autoTime = () => evaluate(`(() => { const e = document.querySelector('[data-testid="db-auto-time"]'); return e ? { iso: e.dataset.iso, text: e.textContent.trim() } : null })()`)
    const render = (iso, tz) => {
      const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))
      const g = (t) => p.find((x) => x.type === t)?.value ?? ''
      return `${Number(g('year'))}년 ${Number(g('month'))}월 ${Number(g('day'))}일 ${g('hour') === '24' ? '00' : g('hour')}:${g('minute')}`
    }
    const groupHas = (key) => evaluate(`document.querySelectorAll('[data-testid="db-group"][data-group-key="${key}"] [data-testid="db-table"] tbody tr[data-row-id]').length`)
    try {
      // 브라우저는 파고파고(UTC-11) — 키리티마티(UTC+14)와는 늘 하루 이상 다르다
      await send('Emulation.setTimezoneOverride', { timezoneId: WEST })
      await send('Page.navigate', { url: SETTINGS })
      await waitHydrated(`${ROW('account.time_zone')} [data-testid="setting-control"]`, 20000)
      await waitFor(`document.cookie.includes('nc_tz=${encodeURIComponent(WEST)}')`, 8000)

      // ── 언어 · 시간대 행 ──
      const lang = await evaluate(`(() => { const r = document.querySelector('[data-testid="language-row"]'); return r ? { text: r.textContent, controls: r.querySelectorAll('select, input, button, textarea').length, value: r.querySelector('[data-testid="language-value"]')?.textContent ?? null } : null })()`)
      check('★ 언어 행 — "한국어" 읽기 전용(고르는 컨트롤이 없다) · 다른 언어는 아직이라는 안내', lang !== null && lang.value === '한국어' && lang.controls === 0 && lang.text.includes('다른 언어는 아직'), JSON.stringify(lang))
      const autoLabel = await waitFor(`document.querySelector('${ROW('account.time_zone')} select option[value="auto"]')?.textContent === '자동(지금 기기: ${WEST})'`, 8000)
      check('시간대 — 기본은 자동 · 지금 기기의 시간대를 같이 말한다', autoLabel && (await evaluate(`document.querySelector('${ROW('account.time_zone')} select').value`)) === 'auto',
        await textOf(`${ROW('account.time_zone')} select option[value="auto"]`))

      // ── 직접 고르기 — 검색되는 목록 ──
      await setSelect(`${ROW('account.time_zone')} select`, 'manual')
      check('직접 고르기 — 검색 칸과 목록이 선다(고르기 전에는 저장하지 않는다)',
        await waitFor(`!!document.querySelector('[data-testid="time-zone-search"]') && document.querySelectorAll('[data-testid="time-zone-option"]').length > 20`, 5000))
      await setText('[data-testid="time-zone-search"]', 'kiritimati')
      const onlyOne = await waitFor(`(() => { const o = [...document.querySelectorAll('[data-testid="time-zone-option"]')]; return o.length === 1 && o[0].dataset.zone === '${EAST}' })()`, 5000)
      check('★ 검색 — "kiritimati" 한 줄 · 표시는 (UTC+14:00) 이름 꼴', onlyOne && (await textOf('[data-testid="time-zone-option"]')) === `(UTC+14:00) ${EAST}`, await textOf('[data-testid="time-zone-option"]'))
      await setText('[data-testid="time-zone-search"]', '+14')
      check('검색 — 오프셋(+14)으로도 찾는다', await waitFor(`[...document.querySelectorAll('[data-testid="time-zone-option"]')].some((o) => o.dataset.zone === '${EAST}')`, 5000))
      await setText('[data-testid="time-zone-search"]', 'kiritimati')
      await waitFor(`document.querySelectorAll('[data-testid="time-zone-option"]').length === 1`, 5000)
      await clickSelector('[data-testid="time-zone-option"]')
      check('고르면 저장한다("저장했습니다.") · 지금 값이 보인다', (await saved('account.time_zone')) && (await waitFor(`document.querySelector('[data-testid="time-zone-current"]')?.textContent === '지금: (UTC+14:00) ${EAST}'`, 5000)),
        await textOf('[data-testid="time-zone-current"]'))

      // ── 오늘 — 서버(상대 날짜 그룹) · 클라이언트(만든 시각 칸) ──
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${made.defaultViewId}` })
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length >= 1`, 15000)
      check('★ 오늘 — 설정(키리티마티)의 오늘로 상대 날짜를 묶는다(브라우저는 파고파고 · 그 날짜 행이 "오늘" 덩이에)', await waitFor(`document.querySelectorAll('[data-testid="db-group"][data-group-key="today"] tbody tr[data-row-id]').length === 1`, 15000),
        JSON.stringify({ today: await groupHas('today'), tomorrow: await groupHas('tomorrow'), k }))
      const t1 = await waitFor(`!!document.querySelector('[data-testid="db-auto-time"]')?.textContent`, 15000).then(() => autoTime())
      check('★ 오늘 — 만든 시각 칸이 설정의 시간대(키리티마티)로 그려진다(기기의 파고파고가 아니다)', t1 !== null && t1.text === render(t1.iso, EAST) && t1.text !== render(t1.iso, WEST), JSON.stringify({ got: t1, east: t1 && render(t1.iso, EAST), west: t1 && render(t1.iso, WEST) }))

      // ── 자동으로 되돌리면 원래대로 ──
      await send('Page.navigate', { url: SETTINGS })
      await waitHydrated(`${ROW('account.time_zone')} [data-testid="setting-control"]`, 20000)
      check('다시 열어도 직접 고르기 · 고른 시간대 그대로', await waitFor(`document.querySelector('[data-testid="time-zone-current"]')?.textContent === '지금: (UTC+14:00) ${EAST}'`, 8000))
      await setSelect(`${ROW('account.time_zone')} select`, 'auto')
      check('자동으로 되돌린다 — 저장하고 목록이 접힌다', (await saved('account.time_zone')) && (await waitFor(`!document.querySelector('[data-testid="time-zone-search"]')`, 5000)))
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${made.id}?v=${made.defaultViewId}` })
      await waitFor(`document.querySelectorAll('[data-testid="db-table"] tbody tr[data-row-id]').length >= 1`, 15000)
      const t2 = await waitFor(`!!document.querySelector('[data-testid="db-auto-time"]')?.textContent`, 15000).then(() => autoTime())
      check('★ 오늘 — 자동이면 다시 기기(파고파고)의 오늘 · 시각도 기기의 시간대 · "오늘" 덩이에 그 행이 없다',
        t2 !== null && t2.text === render(t2.iso, WEST) && (await groupHas('today')) === 0, JSON.stringify({ got: t2, today: await groupHas('today') }))

      // ── 한 주의 시작 ──
      await calendarAt()
      check('전제 — 설정이 자동이면 캘린더는 일요일 시작(3/1 이 첫 칸 · 일 ~ 토)',
        (await waitFor(`(document.querySelector('[data-testid="db-cal-day"]')?.dataset.day ?? '') === '2026-03-01'`, 15000)) && (await head()) === '일,월,화,수,목,금,토', JSON.stringify({ head: await head(), first: await firstDay() }))
      await openCalPanel()
      check('뷰 도구막대 — "설정을 따름(지금: 일요일)" · 일요일 · 월요일 셋', (await evaluate(`[...document.querySelectorAll('[data-testid="db-cal-week-start"] option')].map((o) => o.textContent).join(',')`)) === '설정을 따름(지금: 일요일),일요일,월요일'
        && (await evaluate(`document.querySelector('[data-testid="db-cal-week-start"]').value`)) === 'follow')

      await send('Page.navigate', { url: SETTINGS })
      await waitHydrated(`${ROW('account.week_start')} [data-testid="setting-control"]`, 20000)
      await setSelect(`${ROW('account.week_start')} [data-testid="setting-control"]`, 'monday')
      check('한 주의 시작을 월요일로 — 저장한다', await saved('account.week_start'))
      await calendarAt()
      check('★ 월 — 설정이 월요일이면 캘린더 뷰의 첫 칸이 2/23(월) · 머리도 "월" 부터',
        (await waitFor(`(document.querySelector('[data-testid="db-cal-day"]')?.dataset.day ?? '') === '2026-02-23'`, 15000)) && (await head()) === '월,화,수,목,금,토,일', JSON.stringify({ head: await head(), first: await firstDay() }))
      await openCalPanel()
      check('도구막대는 "설정을 따름(지금: 월요일)" 으로 말한다', (await textOf('[data-testid="db-cal-week-start"] option')) === '설정을 따름(지금: 월요일)')

      // 뷰가 일요일을 골랐다 — 설정(월요일)보다 이긴다 · 고른 값을 그대로 저장한다
      await setSelect('[data-testid="db-cal-week-start"]', 'sunday')
      check('★ 뷰가 고른 일요일은 설정(월요일)보다 이긴다 — 첫 칸 3/1 · 머리 "일" 부터',
        (await waitFor(`(document.querySelector('[data-testid="db-cal-day"]')?.dataset.day ?? '') === '2026-03-01'`, 15000)) && (await head()) === '일,월,화,수,목,금,토', JSON.stringify({ head: await head(), first: await firstDay() }))
      const calStored = (await callJson('GET', `/views/${calView}`))?.view
      check('일요일도 그대로 저장한다(기본값이어도 · 뷰의 week_start)', JSON.stringify(calStored?.calendar ?? null).includes('"week_start":"sunday"') && JSON.stringify(calStored?.calendar).includes('"week_start_chosen":true'), JSON.stringify(calStored?.calendar))
      await openCalPanel()
      await setSelect('[data-testid="db-cal-week-start"]', 'follow')
      check('"설정을 따름" 이면 키를 지우고 다시 설정(월요일)을 따른다',
        (await waitFor(`(document.querySelector('[data-testid="db-cal-day"]')?.dataset.day ?? '') === '2026-02-23'`, 15000)) && (await head()) === '월,화,수,목,금,토,일', JSON.stringify({ head: await head(), first: await firstDay() }))

      // 자동으로 되돌리면 원래대로(일요일)
      await send('Page.navigate', { url: SETTINGS })
      await waitHydrated(`${ROW('account.week_start')} [data-testid="setting-control"]`, 20000)
      await setSelect(`${ROW('account.week_start')} [data-testid="setting-control"]`, 'auto')
      check('한 주의 시작을 자동으로 — 저장한다', await saved('account.week_start'))
      await calendarAt()
      check('자동으로 되돌리면 캘린더는 다시 일요일 시작(첫 칸 3/1)', (await waitFor(`(document.querySelector('[data-testid="db-cal-day"]')?.dataset.day ?? '') === '2026-03-01'`, 15000)) && (await head()) === '일,월,화,수,목,금,토',
        JSON.stringify({ head: await head(), first: await firstDay() }))
    } finally {
      await resetSettings().catch(() => undefined)
      await send('Emulation.setTimezoneOverride', { timezoneId: '' }).catch(() => undefined)
      await evaluate(`document.cookie = 'nc_tz=' + encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone) + '; Path=/; Max-Age=31536000; SameSite=Lax'`).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
