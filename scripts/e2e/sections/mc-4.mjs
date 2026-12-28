export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, textOf, typeText, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('API 토큰 — 능력 고르기 (MC-4 · F-09-02)')) { try {
    // 정본 §3.1 [보강 API-1] ⑮ — 설정 → 내 계정 → API 토큰에서 "읽기 전용"으로 만들면 목록에 "읽기 전용" 이 보이고, 그 토큰의 /v1 쓰기는 403
    // restricted_resource(노션의 글) · 읽기는 된다. 줄의 "능력" 으로 "전부" 로 고치면 곧바로 쓰기 주소가 열린다(403 이 아니다). 폰 폭(375)에서 가로 스크롤이 없다.
    // 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const mate = await joinAs(workspaceId, await createUser(`능력의 사람 ${stamp}`), 'member')
    const SETTINGS = `${BASE}/w/${workspaceId}/settings?s=account.api`
    const VERSION = '2025-09-03'
    const api = async (token, method, path, body) => {
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'notion-version': VERSION, 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: res.status, body: await res.json().catch(() => null) }
    }
    // 하이드레이션 전의 클릭은 상태에 닿지 않는다 — 켜질 때까지 다시 누른다
    const pressUntil = async (sel, done) => {
      for (let i = 0; i < 6; i += 1) {
        await clickSelector(sel)
        if (await waitFor(done, 1500)) return true
      }
      return false
    }

    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: SETTINGS })
      await waitFor(`!!document.querySelector('[data-testid="api-token-panel"]')`, 15000)
      const name = `읽기 전용 e2e ${stamp}`
      for (let i = 0; i < 6; i += 1) {
        await clickSelector('[data-testid="api-token-name"]')
        await evaluate(`(() => { const el = document.querySelector('[data-testid="api-token-name"]'); el?.focus(); el?.select() })()`)
        await typeText(name)
        if (await waitFor(`document.querySelector('[data-testid="api-token-create"]')?.disabled === false`, 1500)) break
      }
      check('만들기 폼의 능력 — 기본은 "전부"(지금 동작 · 노션 통합의 기본)',
        await evaluate(`document.querySelector('[data-testid="api-token-preset-all"]')?.checked === true`),
        String(await textOf('[data-testid="api-token-capabilities"]')))
      check('"읽기 전용" 을 고른다', await pressUntil('[data-testid="api-token-preset-read_only"]', `document.querySelector('[data-testid="api-token-preset-read_only"]')?.checked === true`))
      await clickSelector('[data-testid="api-token-create"]')
      await waitFor(`!!document.querySelector('[data-testid="api-token-value"]')`, 10000)
      const token = String(await textOf('[data-testid="api-token-value"]') ?? '')

      check('★ 목록에 "읽기 전용" 이 보인다',
        String(await textOf('[data-testid="api-token-row-capabilities"]')).trim() === '읽기 전용',
        String(await textOf('[data-testid="api-token-row-capabilities"]')))
      const write = await api(token, 'POST', '/v1/pages', { parent: { page_id: '00000000-0000-4000-8000-000000000000' }, properties: {} })
      check('★ 읽기 전용 토큰의 /v1 쓰기는 403 restricted_resource · 노션의 글',
        write.status === 403 && write.body?.code === 'restricted_resource' && write.body?.message === 'Insufficient permissions for this endpoint.',
        JSON.stringify(write))
      const read = await api(token, 'GET', '/v1/users/me')
      check('읽기 전용 토큰의 읽기(GET /v1/users/me)는 200', read.status === 200 && read.body?.id === mate.userId, JSON.stringify(read))

      // 만든 뒤에 고친다 — 줄의 "능력" → "전부" → 저장
      check('줄의 "능력" 이 고치기 칸을 연다', await pressUntil('[data-testid="api-token-capabilities-edit"]', `!!document.querySelector('[data-testid="api-token-capabilities-editor"]')`))
      const EDITOR = '[data-testid="api-token-capabilities-editor"]'
      check('고치기 칸의 "전부" 를 고른다',
        await pressUntil(`${EDITOR} [data-testid="api-token-preset-all"]`, `document.querySelector('${EDITOR} [data-testid="api-token-preset-all"]')?.checked === true`))
      await clickSelector('[data-testid="api-token-capabilities-save"]')
      check('★ 저장하면 목록이 "전부" 로 바뀐다',
        await waitFor(`document.querySelector('[data-testid="api-token-row-capabilities"]')?.textContent?.trim() === '전부'`, 8000),
        String(await textOf('[data-testid="api-token-row-capabilities"]')))
      const after = await api(token, 'POST', '/v1/pages', { parent: { page_id: '00000000-0000-4000-8000-000000000000' }, properties: {} })
      check('★ 고친 뒤에는 곧바로 쓰기 주소가 열린다(403 이 아니다 — 없는 부모라 404 · 400)', after.status !== 403 && after.status < 500, JSON.stringify(after))

      // 폰 폭 — 고치기 칸을 연 채로
      try {
        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
        await send('Page.navigate', { url: SETTINGS })
        await waitFor(`!!document.querySelector('[data-testid="api-token-capabilities-edit"]')`, 15000)
        await pressUntil('[data-testid="api-token-capabilities-edit"]', `!!document.querySelector('[data-testid="api-token-capabilities-editor"]')`)
        await pressUntil(`${EDITOR} [data-testid="api-token-preset-custom"]`, `!!document.querySelector('${EDITOR} [data-testid="api-token-cap-read_content"]')`)
        const overflow = await evaluate(`JSON.stringify({ doc: document.documentElement.scrollWidth, win: window.innerWidth })`).then((s) => JSON.parse(s))
        check('폰 폭(375) — 능력 고치기 칸을 연 설정 화면에 가로 스크롤이 없다', overflow.doc <= overflow.win + 1, JSON.stringify(overflow))
      } finally {
        await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
      }
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
