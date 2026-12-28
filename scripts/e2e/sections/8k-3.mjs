export default async function run(e2e) {
  const {
    BASE, browseAs, check, createUser, evaluate, joinAs, json, sectionIf, sectionThrew, send, session, setWorkspacePlan, textOf, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('요금제 패널 (8k-3 · F-13-18)')) { try {
    // 설정 → 워크스페이스 → 요금제: 지금 요금제 · 게스트 쓴 양 · 네 요금제의 비교 표(값은 표 그대로) — 소유자 · 멤버 관리자만. 요금제를
    // 올리면(운영자 명령) 패널이 따라온다. teamspace 설정의 private 고르개 — 이미 private 인 것은 내려도 그대로 · 닫힌 것은 막힌다. 이 절이
    // 만든 Free 워크스페이스에서 그 소유자로 진행하고 끝에 되돌린다.
    const stamp = Date.now()
    const bossSide = await joinAs(workspaceId, await createUser(`요금제 패널의 대표 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${bossSide.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `요금제 패널 ${stamp}` }) })).json()).workspaceId
    const doc = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title: `패널의 문서 ${stamp}` }) })).json()).page.id
    await fetch(`${BASE}/api/workspaces/${ws}/pages/${doc}/guests`, { method: 'POST', headers: asBoss, body: JSON.stringify({ email: `panel-${stamp}@example.com`, level: 'view' }) })
    const plain = await joinAs(ws, await createUser(`요금제 패널의 멤버 ${stamp}`), 'member')
    const PLAN = `${BASE}/w/${ws}/settings?s=workspace.plan`
    const cell = (key, plan) => textOf(`[data-testid="plan-compare"] tr[data-key="${key}"] td[data-plan="${plan}"]`)

    try {
      await browseAs(bossSide.token)
      await send('Page.navigate', { url: PLAN })
      await waitFor(`!!document.querySelector('[data-testid="plan-panel"]')`, 15000)
      check('★ 요금제 절 — 지금 요금제(Free) · 게스트 쓴 양(대기 초대 하나 / 10명) · 바꾸는 길은 운영자',
        (await textOf('[data-testid="plan-current"]')) === 'Free' && (await textOf('[data-testid="plan-usage-guests"]')) === '게스트 1 / 10명'
          && String(await textOf('[data-testid="plan-panel"]')).includes('운영자가 정합니다'),
        JSON.stringify([await textOf('[data-testid="plan-current"]'), await textOf('[data-testid="plan-usage-guests"]')]))
      // 좌석 — 서버가 아는 수(workspace_seat_count 뷰)와 같다 · 상한 없이 세기만 한다(SE-1)
      const { query: seatQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
      const knownSeats = Number((await seatQuery(`SELECT seats FROM workspace_seat_count WHERE workspace_id = $1`, [ws]))[0]?.seats ?? 0)
      const seatsShown = await evaluate(`document.querySelector('[data-testid="plan-seats"]')?.getAttribute('data-seats') ?? null`)
      check('★ 요금제 절 — 좌석 수가 서버가 아는 수와 같다(대표 + 멤버 · 게스트 · 대기 초대는 안 센다)',
        knownSeats === 2 && seatsShown === String(knownSeats) && String(await textOf('[data-testid="plan-seats"]')).startsWith(`좌석 ${knownSeats}`),
        JSON.stringify([knownSeats, seatsShown, await textOf('[data-testid="plan-seats"]')]))
      const header = await evaluate(`[...document.querySelectorAll('[data-testid="plan-compare"] thead th[data-plan]')].map((th) => th.dataset.plan + (th.getAttribute('aria-current') === 'true' ? '*' : ''))`)
      check('★ 비교 표 — 네 요금제(가격 순 · 지금 것 표시) · 값은 엔타이틀먼트 표 그대로',
        JSON.stringify(header) === JSON.stringify(['free*', 'plus', 'business', 'enterprise'])
          && (await cell('history.days', 'free')) === '7일' && (await cell('history.days', 'enterprise')) === '무제한'
          && (await cell('guests.max', 'free')) === '10명' && (await cell('teamspace.private', 'plus')) === '—'
          && (await cell('teamspace.private', 'business')) === '쓸 수 있음',
        JSON.stringify([header, await cell('history.days', 'free'), await cell('guests.max', 'free'), await cell('teamspace.private', 'business')]))

      await setWorkspacePlan(ws, 'business')
      await send('Page.navigate', { url: PLAN })
      check('요금제를 올리면(운영자 명령) 패널이 따라온다 — Business · 게스트는 무제한',
        await waitFor(`document.querySelector('[data-testid="plan-current"]')?.textContent === 'Business'
            && document.querySelector('[data-testid="plan-usage-guests"]')?.textContent === '게스트 1명 (무제한)'`, 15000),
        JSON.stringify([await textOf('[data-testid="plan-current"]'), await textOf('[data-testid="plan-usage-guests"]')]))

      // teamspace 설정의 private 고르개 — Business 에서 private 와 닫힌 것을 만들고 Free 로 내린다
      const mk = async (name, visibility) =>
        (await (await fetch(`${BASE}/api/workspaces/${ws}/teamspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name, visibility }) })).json()).teamspace?.id
      const secret = await mk(`비밀 ${stamp}`, 'private')
      const closed = await mk(`닫힌 ${stamp}`, 'closed')
      await setWorkspacePlan(ws, 'free')
      const radio = () => evaluate(`(() => { const r = document.querySelector('[data-testid="teamspace-settings-visibility-private"]'); return r ? { disabled: r.disabled, checked: r.checked, badge: !!document.querySelector('[data-testid="teamspace-settings-visibility-private-plan"]') } : null })()`)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/teamspaces/${secret}` })
      await waitFor(`!!document.querySelector('[data-testid="teamspace-settings-visibility-private"]')`, 15000)
      const secretRadio = await radio()
      await send('Page.navigate', { url: `${BASE}/w/${ws}/teamspaces/${closed}` })
      await waitFor(`!!document.querySelector('[data-testid="teamspace-settings-visibility-private"]')`, 15000)
      const closedRadio = await radio()
      check('★ 내린 뒤의 teamspace 설정 — 이미 private 인 것은 그대로 고를 수 있고, 닫힌 것은 private 가 막히고 "요금제 필요"',
        secretRadio?.checked === true && secretRadio.disabled === false && secretRadio.badge === false
          && closedRadio?.disabled === true && closedRadio.checked === false && closedRadio.badge === true,
        JSON.stringify([secretRadio, closedRadio]))

      await browseAs(plain.token)
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings` })
      await waitFor(`!!document.querySelector('[data-testid="settings-nav-link"][data-section="workspace.general"]')`, 15000)
      check('멤버에게는 요금제 절이 없다(일반 절은 선다)',
        !(await evaluate(`!!document.querySelector('[data-testid="settings-nav-link"][data-section="workspace.plan"]')`)))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
