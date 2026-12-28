export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickUntil, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, waitFor, workspaceId,
  } = e2e

  if (sectionIf('MCP — 호출 기록 · 개발자 문서 (MC-3 · F-09-19)')) { try {
    // 정본 §3.1 [보강 MCP-3] — 토큰을 만들고 앱 서버의 `/mcp` 를 fetch 로 불러 호출을 남기면, 설정 → 내 계정 → API 토큰의 "MCP 호출" 에 그 줄이
    // 보인다(시각 · 도구 · 대상 · 상태). 개발자 문서는 MCP 절과 도구 이름(코드의 `MCP_TOOLS` 에서 뽑는다)을 보여 주고, 폰 폭(375)에서 가로로 넘치지 않는다.
    const stamp = Date.now()
    const mate = await joinAs(workspaceId, await createUser(`MCP 기록의 사람 ${stamp}`), 'member')
    const headers = { 'content-type': 'application/json', origin: BASE, cookie: `nc_session=${mate.token}` }
    const made = await fetch(`${BASE}/api/workspaces/${workspaceId}/api-tokens`, { method: 'POST', headers, body: JSON.stringify({ name: `MC-3 e2e ${stamp}` }) })
    const apiToken = (await made.json().catch(() => null))?.token
    if (made.status !== 201 || typeof apiToken !== 'string') throw new Error(`토큰을 만들지 못했다: ${made.status}`)
    const rpc = async (name, args) => {
      const res = await fetch(`${BASE}/mcp`, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call', 'mcp-name': name },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'e2e', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} } } }),
      })
      return res.status
    }
    const statuses = [await rpc('fetch', { id: 'self' }), await rpc('search', { query: '존재하지않는검색어' + stamp })]
    check('/mcp 를 fetch 로 부르면 200 — 도구를 두 번 불렀다', statuses.every((s) => s === 200), JSON.stringify(statuses))

    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=account.api` })
      await waitFor(`!!document.querySelector('[data-testid="api-token-mcp-calls"]')`, 15000)
      await clickUntil('[data-testid="api-token-mcp-calls"]', `document.querySelectorAll('[data-testid="mcp-call-row"]').length >= 2`, 5, 6000)
      const rowsShown = await evaluate(`JSON.stringify([...document.querySelectorAll('[data-testid="mcp-call-row"]')].map((tr) => [
          tr.querySelector('[data-testid="mcp-call-tool"]')?.textContent, tr.querySelector('[data-testid="mcp-call-target"]')?.textContent, tr.querySelector('[data-testid="mcp-call-status"]')?.textContent]))`).then((s) => JSON.parse(s))
      check('★ 설정의 "MCP 호출" — 방금 부른 두 호출이 최근 순으로 보인다(도구 · 대상 · 상태)',
        rowsShown.length === 2 && rowsShown[0][0] === 'search' && rowsShown[1][0] === 'fetch' && rowsShown.every((r) => r[2] === '성공'),
        JSON.stringify(rowsShown))
    } finally {
      await browseAs(session)
    }

    const docs = await (await fetch(`${BASE}/developers`)).text()
    const toolNames = Object.keys(JSON.parse(JSON.stringify(Object.fromEntries((await import(new URL('../../../src/lib/mcp/server.ts', import.meta.url).href)).MCP_TOOLS.map((t) => [t.name, 1])))))
    check('★ 개발자 문서에 MCP 절 · 주소 /mcp · 도구 이름이 모두 있다(코드의 MCP_TOOLS 와 같다)',
      docs.includes('data-testid="developer-docs-mcp"') && docs.includes('/mcp') && toolNames.length >= 6
        && toolNames.every((n) => docs.includes(`data-name="${n}"`)) && docs.includes('프롬프트 인젝션') && docs.includes('claude mcp add --transport http'),
      JSON.stringify(toolNames))

    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${BASE}/developers#mcp` })
      await waitFor(`!!document.querySelector('[data-testid="developer-docs-mcp"]')`, 15000)
      const overflow = await evaluate(`JSON.stringify({ doc: document.documentElement.scrollWidth, win: window.innerWidth })`).then((s) => JSON.parse(s))
      check('폰 폭(375) — 개발자 문서에 가로 스크롤이 없다', overflow.doc <= overflow.win + 1, JSON.stringify(overflow))
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings?s=account.api` })
      await waitFor(`!!document.querySelector('[data-testid="api-token-mcp-calls"]')`, 15000)
      const settingsOverflow = await evaluate(`JSON.stringify({ doc: document.documentElement.scrollWidth, win: window.innerWidth })`).then((s) => JSON.parse(s))
      check('폰 폭(375) — 설정 화면에 가로 스크롤이 없다', settingsOverflow.doc <= settingsOverflow.win + 1, JSON.stringify(settingsOverflow))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
