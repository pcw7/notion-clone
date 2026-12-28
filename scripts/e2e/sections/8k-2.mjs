export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, clickText, createUser, evaluate, joinAs, json, openUntil, sectionIf, sectionThrew, send, session,
    setWorkspacePlan, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('요금제 게이트 (8k-2 · F-13-18)')) { try {
    // 이 절이 만든 **Free** 워크스페이스에서(주 워크스페이스는 Business 다): private teamspace 를 만들려 하면 요금제의 말이 서고 만들어지지
    // 않는다 · 게스트 한도(10 — 계정 없는 이메일의 대기 초대 열 개로 채운다)에서 이메일 초대가 한도의 말을 하고 초대가 남지 않는다 · 요금제를
    // 올리면(운영자 명령) 같은 초대가 된다. 브라우저 세션을 그 워크스페이스의 소유자로 바꿔 진행하고 끝에 되돌린다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const bossSide = await joinAs(workspaceId, await createUser(`요금제의 대표 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${bossSide.token}` }
    const freeWs = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `무료 ${stamp}` }) })).json()).workspaceId
    const doc = (await (await fetch(`${BASE}/api/workspaces/${freeWs}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title: `한도의 문서 ${stamp}` }) })).json()).page.id
    const guestsUrl = `${BASE}/api/workspaces/${freeWs}/pages/${doc}/guests`
    for (let i = 0; i < 10; i += 1) {
      await fetch(guestsUrl, { method: 'POST', headers: asBoss, body: JSON.stringify({ email: `seat-${i}-${stamp}@example.com`, level: 'view' }) })
    }
    const pending = async () => Number((await dbQuery(`SELECT count(*)::int AS n FROM workspace_invite WHERE workspace_id = $1 AND role = 'guest' AND accepted_at IS NULL AND revoked_at IS NULL`, [freeWs]))[0]?.n)
    const teamspaces = async () => Number((await dbQuery(`SELECT count(*)::int AS n FROM teamspace WHERE workspace_id = $1`, [freeWs]))[0]?.n)
    const DIALOG = '[role="dialog"][aria-label="공유 설정"]'
    const EMAIL = `${DIALOG} input[aria-label="초대할 이메일"]`
    const panelSays = (text) => waitFor(`(document.querySelector('${DIALOG}')?.textContent ?? '').includes(${JSON.stringify(text)})`, 10000)
    const inviteInPanel = async (email) => {
      await clickSelector(EMAIL)
      await evaluate(`document.querySelector(${JSON.stringify(EMAIL)})?.select()`)
      await send('Input.insertText', { text: email })
      await clickSelector('[data-testid="share-invite-guest-submit"]')
    }

    try {
      check('준비 — Free 워크스페이스에 대기 초대 열 개(게스트 한도)', (await pending()) === 10, String(await pending()))
      await browseAs(bossSide.token)
      await send('Page.navigate', { url: `${BASE}/w/${freeWs}` })
      await waitFor(`!!document.querySelector('[data-testid="teamspace-create-open"]')`, 15000)
      await openUntil('[data-testid="teamspace-create-open"]', '[data-testid="teamspace-create-visibility"]')
      await clickSelector('[data-testid="teamspace-visibility-private"]')
      // 8k-3 부터 화면이 private 를 막는다 — 눌러도 고르지 않고 "요금제 필요"가 붙는다. 서버의 거부는 화면을 건너뛰어 본다.
      check('★ Free 에서는 만들기 폼의 private 가 막혀 있고 "요금제 필요"가 붙는다(눌러도 고르지 않는다)',
        await evaluate(`(() => {
            const radio = document.querySelector('[data-testid="teamspace-visibility-private"]')
            return !!radio && radio.disabled && !radio.checked
              && (document.querySelector('[data-testid="teamspace-visibility-private-plan"]')?.textContent ?? '') === '요금제 필요'
          })()`))
      const direct = await fetch(`${BASE}/api/workspaces/${freeWs}/teamspaces`, {
        method: 'POST', headers: asBoss, body: JSON.stringify({ name: `비밀 ${stamp}`, visibility: 'private' }),
      })
      const directBody = await direct.json().catch(() => null)
      check('★ 화면을 건너뛰어도 서버가 막는다 — 403 plan_required · 만들어지지 않는다',
        direct.status === 403 && directBody?.error === 'plan_required' && (await teamspaces()) === 0,
        JSON.stringify([direct.status, directBody, await teamspaces()]))

      await send('Page.navigate', { url: `${BASE}/w/${freeWs}/${doc}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`, 15000)
      // 하이드레이션 전의 클릭은 버려진다 — 패널이 설 때까지 3번까지 다시 누른다(전체 판 f1dfc1d · 28e8890 에서 "(패널 없음)" · FX-6)
      for (let i = 0; i < 3; i += 1) {
        await clickText('공유')
        if (await waitFor(`!!document.querySelector(${JSON.stringify(EMAIL)})`, 5000)) break
      }
      // 패널이 살아나기 전에 치면 초대가 가지 않는다(전체 판 a0ad1f2 · 홀로 다시 한 판 — 대기 초대가 10 그대로 · 둘째 초대도 같이 떨어졌다)
      await waitHydrated(EMAIL)
      const newcomer = `newcomer-${stamp}@example.com`
      // 진단 — 떨어지면 패널의 글 · 칸의 값 · 단추 상태 · 그 사이에 나간 요청을 싣는다(waitHydrated 뒤에도 a0ad1f2 뒤 홀로 세 판 중 한 판)
      const inviteState = async (since) => JSON.stringify({
        pending: await pending(),
        panel: await evaluate(`(document.querySelector('${DIALOG}')?.textContent ?? '(패널 없음)').slice(-200)`),
        input: await evaluate(`document.querySelector(${JSON.stringify(EMAIL)})?.value ?? '(칸 없음)'`),
        submit: await evaluate(`(() => { const b = document.querySelector('[data-testid="share-invite-guest-submit"]'); return b ? { disabled: b.disabled, text: b.textContent } : null })()`),
        requests: e2e.cdp.recentRequests(since).filter((r) => !r.includes('/_next/')).slice(-12),
      })
      const firstAt = Date.now()
      await inviteInPanel(newcomer)
      const limitSaid = await panelSays('게스트 한도에 닿았습니다')
      check('★ 게스트 한도에서 이메일 초대가 한도의 말을 하고 초대는 남지 않는다',
        limitSaid && (await pending()) === 10, await inviteState(firstAt))

      await setWorkspacePlan(freeWs, 'business')
      const secondAt = Date.now()
      await inviteInPanel(newcomer)
      const sentSaid = await panelSays('초대 메일을 보냈습니다')
      check('요금제를 올리면(운영자 명령) 같은 초대가 된다', sentSaid && (await pending()) === 11, await inviteState(secondAt))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
