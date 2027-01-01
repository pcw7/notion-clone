export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createBareWorkspace, createUser, evaluate, joinAs, json, pressEnter, sectionIf, sectionThrew, send,
    session, setDark, snap, src, waitFor, waitHydrated, waitSteady,
  } = e2e

  if (sectionIf('기한이 있는 임시 멤버 (TM-1 · F-06-02)')) { try {
    // 정본 [보강 TM-1]. 소유자가 날짜를 정한다 → "임시 · …까지" 꼬리표 → DB 로 기한을 앞당기면 그 사람의 열린 편집기가 닫히고 다시 들어오지
    // 못한다 → 워커의 훑기 뒤 목록에서 빠진다 → 다시 초대하면 들어온다. 자기 워크스페이스를 새로 만들어 쓴다.
    const stamp = Date.now() % 100000
    const workspaceId = await createBareWorkspace(`임시 멤버 ${stamp}`)
    const owner = await joinAs(workspaceId, await createUser(`임시소유자 ${stamp}`), 'owner')
    const tempUser = await createUser(`임시사람 ${stamp}`)
    const temp = await joinAs(workspaceId, tempUser, 'member')
    const { query } = await import(src('db/pool.ts'))
    const { runMemberExpiry } = await import(src('workspace/member.ts'))
    const { expiryDayLabel } = await import(new URL('../../../src/app/w/[workspaceId]/member-messages.ts', import.meta.url).href)
    const { endOfDayExpiresAt } = await import(src('database/verification-ui.ts'))
    const call = async (who, method, path, body) => {
      const r = await fetch(`${BASE}/api/workspaces/${workspaceId}${path}`, {
        method, headers: { ...json, cookie: `nc_session=${who.token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const pageId = (await call(temp, 'POST', '/pages', {})).body?.page?.id
    const memberRow = async () =>
      (await query(`SELECT status, is_temporary, expires_at FROM workspace_member WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, temp.userId]))[0]

    const people = `${BASE}/w/${workspaceId}/settings?s=workspace.people`
    const row = `[data-testid="workspace-members"] [data-testid="member-row"][data-user-id="${temp.userId}"]`
    const textOfRow = () => evaluate(`document.querySelector('${row}')?.textContent ?? '(줄 없음)'`)
    const tag = () => evaluate(`document.querySelector('${row} [data-testid="member-temporary"]')?.textContent ?? '(꼬리표 없음)'`)
    const show = () => evaluate(`document.querySelector('${row}')?.scrollIntoView({ block: 'center' })`)
    const narrow = async (on) => {
      if (on) await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 900, deviceScaleFactor: 1, mobile: false })
      else await send('Emulation.clearDeviceMetricsOverride')
      await waitFor(on ? 'innerWidth === 375' : 'innerWidth > 600', 10000)
      await evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))')
    }
    const inside = () => evaluate(`(() => { const all = [...document.querySelectorAll('${row} button, ${row} input, ${row} select, ${row} [data-testid="member-temporary"]')]; return all.length > 0 && document.documentElement.scrollWidth <= innerWidth && all.every((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth }) })()`)
    const photograph = async (name) => {
      await show()
      await snap(`tm1-${name}.png`)
      await setDark(true)
      await snap(`tm1-${name}-dark.png`)
      await setDark(false)
      await narrow(true)
      await show()
      await snap(`tm1-${name}-375.png`)
      await narrow(false)
    }
    const press = async (selector) => {
      await waitSteady(selector)
      await clickSelector(selector)
    }
    /** 날짜 칸에 값을 넣는다 — React 가 듣는 입력 사건까지. */
    const pick = (value) => evaluate(`(() => {
      const input = document.querySelector('${row} [data-testid="member-expiry-date"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)

    try {
      await browseAs(owner.token)
      await send('Page.navigate', { url: people })
      await waitHydrated(`${row} [data-testid="member-expiry"]:not(:disabled)`, 20000)
      check('전제 — 꼬리표가 없다 · "기한 정하기" 만 있다',
        (await tag()) === '(꼬리표 없음)' && (await textOfRow()).includes('기한 정하기') && !(await textOfRow()).includes('기한 없애기'), await textOfRow())

      const zone = await evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone')
      const day = new Date(Date.now() + 30 * 86_400_000)
      const date = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(day)
      const expiresAt = endOfDayExpiresAt(date, zone)
      const label = expiryDayLabel(expiresAt, zone, new Date())
      await press(`${row} [data-testid="member-expiry"]`)
      check('날짜를 고르기 전에는 저장할 수 없다',
        await waitFor(`document.querySelector('${row} [data-testid="member-expiry-save"]')?.disabled === true`, 5000), await textOfRow())
      await pick(date)
      check('★ 고르면 "…이 끝날 때까지" 를 말한다',
        await waitFor(`(document.querySelector('${row} [data-testid="member-expiry-note"]')?.textContent ?? '').includes(${JSON.stringify(`${label}이 끝날 때까지`)})`, 5000),
        await textOfRow())
      await photograph('picker')
      await narrow(true)
      await show()
      check('375px — 날짜 고르기의 칸 · 단추가 화면 안이다', await inside())
      await narrow(false)
      await evaluate(`document.querySelector('${row} [data-testid="member-expiry-save"]').focus()`)
      await pressEnter()
      check('★ 저장하면 "임시 · …까지" 꼬리표가 선다',
        await waitFor(`(document.querySelector('${row} [data-testid="member-temporary"]')?.textContent ?? '') === ${JSON.stringify(`임시 · ${label}까지`)}`, 15000),
        await textOfRow())
      const saved = await memberRow()
      check('서버 — 고른 날의 끝', saved.is_temporary === true && saved.expires_at?.toISOString() === expiresAt, JSON.stringify(saved))
      check('단추가 "기한 바꾸기 · 기한 없애기"로', (await textOfRow()).includes('기한 바꾸기') && (await textOfRow()).includes('기한 없애기'), await textOfRow())
      await photograph('set')
      await narrow(true)
      await show()
      check('375px — 임시 멤버의 줄이 화면 안이다', await inside())
      await narrow(false)

      // 그 사람 — 열어 둔 편집기
      await browseAs(temp.token)
      await send('Page.navigate', { url: people })
      // 날짜는 마운트 뒤(보는 사람의 시간대를 안 뒤)에 붙는다 — 요소가 아니라 글을 기다린다
      await waitFor(`(document.querySelector('${row} [data-testid="member-temporary"]')?.textContent ?? '').includes('까지')`, 20000)
      check('★ 본인에게도 자기 줄의 꼬리표가 보인다 · 고칠 단추는 없다',
        (await tag()).includes('까지') && !(await evaluate(`!!document.querySelector('${row} [data-testid="member-expiry"]')`)), await textOfRow())
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      const editable = `document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`
      check('전제 — 편집기가 열려 고칠 수 있다', await waitFor(editable, 20000))
      // 명령은 지난 기한을 받지 않는다 — DB 로 몇 초 앞에 둔다(멤버십 행의 신호로 협업 서버가 새 기한의 타이머를 건다)
      await query(`UPDATE workspace_member SET expires_at = now() + interval '3 seconds' WHERE workspace_id = $1 AND user_id = $2`, [workspaceId, temp.userId])
      const closed = `document.body.innerText.includes('이 페이지에 접근할 수 없습니다')`
      check('★ 기한이 지나면 열린 편집기가 닫힌다(워커 전)', await waitFor(closed, 20000), await evaluate(`document.body.innerText.slice(0, 200)`))
      check('고칠 수 없다', !(await evaluate(editable)))
      await snap('tm1-editor-closed.png')
      const again = await fetch(`${BASE}/w/${workspaceId}/${pageId}`, { headers: { cookie: `nc_session=${temp.token}` }, redirect: 'manual' })
      const api = await call(temp, 'GET', `/pages/${pageId}`)
      check('★ 다시 들어오지 못한다 — 화면도 API 도', api.status >= 400 && !(await again.text()).includes('ProseMirror'), `${again.status} ${api.status}`)

      // 아직 내보내기 전의 목록 → 워커
      await browseAs(owner.token)
      await send('Page.navigate', { url: people })
      await waitFor(`!!document.querySelector('${row} [data-testid="member-expired"]')`, 15000)
      check('★ 내보내기 전에는 "기한이 지났습니다"', (await textOfRow()).includes('기한이 지났습니다'), await textOfRow())
      await photograph('expired')
      await runMemberExpiry(new Date())
      await send('Page.navigate', { url: people })
      await waitFor(`!!document.querySelector('[data-testid="workspace-members"] [data-user-id="${owner.userId}"]')`, 15000)
      check('★ 워커 뒤에는 목록에서 빠진다 — 서버는 removed',
        !(await evaluate(`!!document.querySelector('${row}')`)) && (await memberRow()).status === 'removed', JSON.stringify(await memberRow()))

      // 다시 초대
      const { acceptInvite, createEmailInvite } = await import(src('workspace/invite.ts'))
      const made = await createEmailInvite(owner.ctx, { email: tempUser.email, role: 'member' })
      const accepted = made.ok ? await acceptInvite(made.token, temp.userId) : made
      check('★ 다시 초대해 받으면 들어온다 — 기한은 지워졌다',
        accepted.ok === true && (await memberRow()).is_temporary === false && (await memberRow()).expires_at === null,
        `${JSON.stringify(accepted)} ${JSON.stringify(await memberRow())}`)
      await browseAs(temp.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${pageId}` })
      check('★ 편집기가 다시 열린다', await waitFor(editable, 20000))
    } finally {
      await narrow(false)
      await setDark(false)
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
