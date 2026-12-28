export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickUntil, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('패스키 화면 — 계정 보안의 "패스키" · 로그인 화면의 "패스키로 로그인" · 가상 인증기 (PK-2 · F-14-04)')) { try {
    // 정본 §3.2 [보강 PK-1] · [보강 PK-2]. CDP 가상 인증기(ctap2 · internal · resident · UV)를 달고 실제 클릭으로: 설정에서 "패스키 추가"(최근 로그인이라
    // 재인증 없이) → 로그아웃 → 로그인 화면의 "패스키로 로그인" → 마지막 사용 → 이름 바꾸기 → 지우기 → 지운 패스키는 실패. 인증기는 try/finally 로 반드시 치운다.
    // 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다. (2단계 인증을 켠 사용자의 TOTP 건너뛰기는 DB 시험이 이미 본다 — 여기서 켜는 도우미가 없어 뺀다.)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const user = await joinAs(workspaceId, await createUser(`패스키 사용자 ${Date.now()}`), 'member')
    const SECURITY = `${BASE}/w/${workspaceId}/settings?s=account.security`
    const rowsOf = () => evaluate(`[...document.querySelectorAll('[data-testid="passkey-row"]')].map((r) => ({
        label: r.dataset.label, lastUsed: r.querySelector('[data-testid="passkey-last-used"]')?.innerText ?? null, used: r.querySelector('[data-testid="passkey-last-used"]')?.dataset.used ?? null,
        text: r.innerText }))`)
    const statusOf = () => evaluate(`(() => { const s = document.querySelector('[data-testid="passkey-status"]'); return s ? { kind: s.dataset.kind, text: s.innerText } : null })()`)
    const openSecurity = async () => {
      await send('Page.navigate', { url: SECURITY })
      await waitHydrated('[data-testid="passkey-add"]', 20000)
    }
    const sessionAuthMethods = async () => (await dbQuery(`SELECT auth_method FROM user_session WHERE user_id = $1 ORDER BY created_at DESC`, [user.userId])).map((r) => r.auth_method)
    let authenticatorId = null
    await send('WebAuthn.enable')
    try {
      ;({ authenticatorId } = await send('WebAuthn.addVirtualAuthenticator', {
        options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
      }))
      await browseAs(user.token)
      await openSecurity()
      check('패스키 패널이 계정 보안 절에 서고 처음엔 비어 있다', await waitFor(`!!document.querySelector('[data-testid="passkey-panel"]') && !!document.querySelector('[data-testid="passkey-empty"]')`, 5000))

      // ① 추가 — 최근 로그인한 세션이라 재인증 없이
      await clickUntil('[data-testid="passkey-add"]', `document.querySelectorAll('[data-testid="passkey-row"]').length === 1`, 5, 6000)
      const afterAdd = await rowsOf()
      const credentials = await send('WebAuthn.getCredentials', { authenticatorId })
      check('★ "패스키 추가" — 재인증 없이 목록에 한 줄(이름 · "사용 안 함") · 인증기에 resident 자격증명 하나',
        afterAdd.length === 1 && /패스키/.test(afterAdd[0].label) && afterAdd[0].lastUsed === '사용 안 함' && afterAdd[0].used === 'false'
          && credentials.credentials?.length === 1 && credentials.credentials[0].isResidentCredential === true,
        JSON.stringify({ afterAdd, credentials: credentials.credentials?.length, status: await statusOf() }))
      const storedPasskeys = await dbQuery(`SELECT kind FROM credential WHERE user_id = $1 AND kind = 'passkey'`, [user.userId])
      check('DB 에 passkey 자격증명이 하나 · 화면에 공개 키 · 자격증명 id 는 없다', storedPasskeys.length === 1 && !/[A-Za-z0-9_-]{40,}/.test(afterAdd[0].text), JSON.stringify(afterAdd[0].text))

      // ② 취소 — UV 를 실패시키면 오류 화면이 아니라 조용한 안내 · 목록은 그대로
      await send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false })
      await clickUntil('[data-testid="passkey-add"]', `!!document.querySelector('[data-testid="passkey-status"]')`, 5, 6000)
      const cancelled = await statusOf()
      const afterCancel = await rowsOf()
      check('★ 인증을 실패시키면(취소) "취소했습니다" 안내가 서고(오류 모양이 아니다) 목록은 그대로다',
        cancelled?.kind === 'cancelled' && /취소했습니다/.test(cancelled.text) && afterCancel.length === 1
          && !(await evaluate(`!!document.querySelector('[role="alert"][data-testid="passkey-status"]')`)),
        JSON.stringify({ cancelled, rows: afterCancel.length }))
      await send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: true })

      // ③ 로그아웃 → 로그인 화면의 "패스키로 로그인" (이메일 없이)
      await evaluate(`fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: '{}' }).then((r) => r.status)`)
      const before = (await sessionAuthMethods()).length
      await send('Page.navigate', { url: `${BASE}/login` })
      await waitHydrated('[data-testid="login-passkey"]', 20000)
      await clickUntil('[data-testid="login-passkey"]', `location.pathname !== '/login'`, 5, 8000)
      const landed = await waitFor(`location.pathname.startsWith('/w/') || location.pathname === '/'`, 15000)
      const methods = await sessionAuthMethods()
      check('★ 로그인 화면의 "패스키로 로그인" — 이메일 없이 로그인되어 로그인 화면을 떠난다 · 최신 세션의 auth_method 는 passkey',
        landed && methods.length === before + 1 && methods[0] === 'passkey', JSON.stringify({ landed, methods }))

      // ④ 마지막 사용이 채워졌다
      await openSecurity()
      const used = await rowsOf()
      check('★ 설정에서 그 패스키의 "마지막 사용" 이 채워졌다("사용 안 함" 이 아니다)', used.length === 1 && used[0].used === 'true' && used[0].lastUsed !== '사용 안 함' && /\d{4}년/.test(used[0].lastUsed ?? ''), JSON.stringify(used))

      // ⑤ 이름 바꾸기 — 새로고침 뒤에도
      await clickUntil('[data-testid="passkey-rename"]', `!!document.querySelector('[data-testid="passkey-rename-input"]')`, 5, 3000)
      await evaluate(`(() => { const i = document.querySelector('[data-testid="passkey-rename-input"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, '내 노트북'); i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
      await clickUntil('[data-testid="passkey-rename-save"]', `!document.querySelector('[data-testid="passkey-rename-input"]')`, 5, 5000)
      await waitFor(`document.querySelector('[data-testid="passkey-row"]')?.dataset.label === '내 노트북'`, 8000)
      await openSecurity()
      const renamed = await rowsOf()
      const renamedDb = (await dbQuery(`SELECT label FROM credential WHERE user_id = $1 AND kind = 'passkey'`, [user.userId])).map((r) => r.label)
      check('★ 이름 바꾸기 — 새로고침 뒤에도 "내 노트북" · DB 도 같다', renamed.length === 1 && renamed[0].label === '내 노트북' && JSON.stringify(renamedDb) === '["내 노트북"]', JSON.stringify({ renamed, renamedDb }))

      // ⑥ 지우기 — 앱의 확인 단추(브라우저 confirm 이 아니다) → 목록 0
      await clickUntil('[data-testid="passkey-delete"]', `!!document.querySelector('[data-testid="passkey-delete-confirm"]')`, 5, 3000)
      await clickUntil('[data-testid="passkey-delete-confirm"]', `document.querySelectorAll('[data-testid="passkey-row"]').length === 0`, 5, 6000)
      const afterDelete = await rowsOf()
      const left = await dbQuery(`SELECT 1 FROM credential WHERE user_id = $1 AND kind = 'passkey'`, [user.userId])
      const stillThere = await send('WebAuthn.getCredentials', { authenticatorId })
      check('★ 지우기(확인 단추) — 목록이 비고 DB 에도 없다 · 인증기에는 자격증명이 아직 남아 있다',
        afterDelete.length === 0 && left.length === 0 && stillThere.credentials?.length === 1,
        JSON.stringify({ rows: afterDelete.length, db: left.length, authenticator: stillThere.credentials?.length }))

      // ⑦ 서버에서 지운 패스키로는 로그인할 수 없다
      await evaluate(`fetch('/api/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: '{}' }).then((r) => r.status)`)
      await send('Page.navigate', { url: `${BASE}/login` })
      await waitHydrated('[data-testid="login-passkey"]', 20000)
      await clickUntil('[data-testid="login-passkey"]', `/패스키로 로그인하지 못했습니다/.test(document.body.innerText)`, 5, 8000)
      check('★ 서버에서 지운 패스키(인증기에는 남아 있다)로는 "패스키로 로그인하지 못했습니다" 가 서고 로그인 화면에 머문다',
        await evaluate(`/패스키로 로그인하지 못했습니다/.test(document.body.innerText) && location.pathname === '/login'`), await evaluate(`document.body.innerText.slice(0, 200)`))
    } finally {
      if (authenticatorId !== null) await send('WebAuthn.removeVirtualAuthenticator', { authenticatorId }).catch(() => undefined)
      await send('WebAuthn.disable').catch(() => undefined)
      await browseAs(session).catch(() => undefined) // 다음 절을 위해 주 세션으로 되돌린다
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
