export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickText, createUser, ctx, evaluate, joinAs, sectionIf, sectionThrew, send, session, setSelect, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('공유 패널의 페이지 단위 접근 (6f-2c · F-06-10)')) { try {
    // 데이터베이스의 공유 패널 — "페이지 단위 접근" 절의 "만든 사람" 줄에서 레벨을 고르면 규칙이 서고 "없음" 이면 지워진다 · 추가 고르개의
    // "만들기만" 으로 동료를 들인다 · 보는 사람에게는 고르개 없이 레벨만. 브라우저 세션은 끝에 반드시 소유자로 되돌린다.
    const stamp = Date.now()
    const db = (await api('POST', '/databases', { name: `페이지 단위 ${stamp}` })).body.database
    const makerName = `만들기만 동료 ${stamp}`
    const maker = await joinAs(workspaceId, await createUser(makerName), 'member')
    const viewer = await joinAs(workspaceId, await createUser(`보는 동료 ${stamp}`), 'member')
    const access = (body) => api('POST', `/pages/${db.id}/access`, body)
    await access({ action: 'restrict' })
    await access({ action: 'grant', principal: { type: 'user', id: ctx.userId }, level: 'full_access' })
    await access({ action: 'revoke', principal: { type: 'workspace_everyone' } })
    await access({ action: 'grant', principal: { type: 'user', id: viewer.userId }, level: 'view' })
    const rulesOf = async () => ((await api('GET', `/databases/${db.id}/access-rules`)).body?.rules ?? []).map((r) => `${r.source}:${r.level}`).join(',')

    const dialog = '[role="dialog"][aria-label="공유 설정"]'
    const openPanel = async () => {
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '공유')`, 15000)
      for (let i = 0; i < 5; i += 1) {
        await clickText('공유')
        if (await waitFor(`!!document.querySelector('${dialog}')`, 3000)) break
      }
      return waitFor(`!!document.querySelector('${dialog} [data-testid="page-access-rule"]')`, 10000)
    }
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
    const opened = await openPanel()
    const rowText = await evaluate(`document.querySelector('${dialog} [data-testid="page-access-rule"]')?.textContent ?? '(줄 없음)'`)
    const levelValue = () => evaluate(`document.querySelector('${dialog} [data-testid="page-access-level"]')?.value ?? '(고르개 없음)'`)
    check('★ 데이터베이스의 공유 패널에 "페이지 단위 접근" — "만든 사람" 줄 · 처음은 "없음"',
      opened && rowText.startsWith('만든 사람') && (await levelValue()) === '', `${rowText} ${await levelValue()}`)

    await setSelect(`${dialog} [data-testid="page-access-level"]`, 'edit')
    const set = await waitFor(`document.querySelector('${dialog} [data-testid="page-access-level"]')?.value === 'edit' && !document.querySelector('${dialog} [data-testid="page-access-level"]')?.disabled`, 10000)
    check('★ "편집" 을 고르면 규칙이 선다(만든 사람 → 편집)', set && (await rulesOf()) === 'created_by:edit', await rulesOf())

    // 추가 고르개의 "만들기만" 으로 동료를 들인다 — 둘을 함께 쓰면 06 의 권고 조합이다
    await setSelect(`${dialog} select[aria-label="추가할 사람"]`, `user:${maker.userId}`)
    await setSelect(`${dialog} select[aria-label="줄 권한"]`, 'create')
    await clickText('추가', `${dialog} button`)
    const added = await waitFor(`[...document.querySelectorAll('${dialog} li')].some((li) => li.textContent.includes(${JSON.stringify(makerName)}) && li.querySelector('select')?.value === 'create')`, 10000)
    const entries = (await api('GET', `/pages/${db.id}/access`)).body?.entries ?? []
    check('★ 추가 고르개의 "만들기만" 으로 들인다',
      added && entries.some((e) => e.principalId === maker.userId && e.level === 'create'), JSON.stringify(entries.map((e) => e.level)))

    await setSelect(`${dialog} [data-testid="page-access-level"]`, '')
    const cleared = await waitFor(`document.querySelector('${dialog} [data-testid="page-access-level"]')?.value === '' && !document.querySelector('${dialog} [data-testid="page-access-level"]')?.disabled`, 10000)
    check('"없음" 이면 규칙을 지운다', cleared && (await rulesOf()) === '', await rulesOf())
    await api('PUT', `/databases/${db.id}/access-rules`, { dataSourceId: db.dataSourceId, source: 'created_by', level: 'comment' })
    await clickText('공유')

    try {
      await browseAs(viewer.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await openPanel()
      const viewerSees = await evaluate(`({
          text: document.querySelector('${dialog} [data-testid="page-access-level-text"]')?.textContent ?? '(없음)',
          select: !!document.querySelector('${dialog} [data-testid="page-access-level"]'),
        })`)
      check('보는 사람에게는 고르개 없이 레벨만("댓글")', viewerSees.text === '댓글' && !viewerSees.select, JSON.stringify(viewerSees))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
