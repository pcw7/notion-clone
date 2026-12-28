export default async function run(e2e) {
  const { BASE, check, clickSelector, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, session, waitFor, workspaceId } = e2e

  if (sectionIf('설정 — 사람 · 내보내기 (8g-2 · F-17-12)')) { try {
    // 홈의 관리 절(멤버 · 초대 · 게스트 · 그룹 · 내보내기)이 설정으로 옮겨 갔다 — 사람 절의 패널 넷 · 일반 절의 내보내기. 패널은 그 기능의
    // 판정 그대로 선다(멤버 관리자: 내보내기 · 보안 없음 / 멤버: 목록 · 그룹뿐 / 게스트: 내 계정만). 자기 데이터를 스스로 만든다.
    const stamp = Date.now()
    const PEOPLE = `${BASE}/w/${workspaceId}/settings?s=workspace.people`
    const GENERAL = `${BASE}/w/${workspaceId}/settings?s=workspace.general`
    const PANELS = ['workspace-members', 'invite-form', 'workspace-guests', 'group-panel']
    const panelsIn = (html) => PANELS.filter((id) => html.includes(`data-testid="${id}"`))
    const navIn = (html) => [...html.matchAll(/data-testid="settings-nav-link" data-section="([^"]+)"/g)].map((m) => m[1])
    const htmlAs = async (url, token) => (await fetch(url, { headers: { cookie: `nc_session=${token}` } })).text()

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/settings` })
    await waitFor(`!!document.querySelector('[data-testid="settings-nav-link"][data-section="workspace.people"]')`, 15000)
    await clickSelector('[data-testid="settings-nav-link"][data-section="workspace.people"]')
    check('★ 내비의 "사람"을 누르면 멤버 · 초대 · 게스트 · 그룹 패널이 선다',
      await waitFor(`document.querySelector('[data-testid="settings-title"]')?.textContent === '사람'
          && ${JSON.stringify(PANELS)}.every((id) => !!document.querySelector('[data-testid="' + id + '"]'))`, 15000),
      JSON.stringify(await evaluate(`${JSON.stringify(PANELS)}.filter((id) => !!document.querySelector('[data-testid="' + id + '"]'))`)))
    const ownerGeneral = await htmlAs(GENERAL, session)
    check('★ 일반 절 — 워크스페이스 이름 뒤에 전체 내보내기 · 사람 패널은 자기 절에만 선다',
      ownerGeneral.includes('data-setting-key="workspace.name"') && ownerGeneral.includes('data-testid="export-button"') && panelsIn(ownerGeneral).length === 0,
      JSON.stringify(panelsIn(ownerGeneral)))

    const home = await htmlAs(`${BASE}/w/${workspaceId}`, session)
    check('★ 홈에는 관리 절이 없다 — "설정 → 사람" 안내와 설정 링크만',
      panelsIn(home).length === 0 && !home.includes('data-testid="export-button"') && home.includes('settings?s=workspace.people') && home.includes('data-testid="home-settings"'),
      JSON.stringify(panelsIn(home)))

    const admin = await joinAs(workspaceId, await createUser(`사람 절의 멤버 관리자 ${stamp}`), 'membership_admin')
    const adminPeople = await htmlAs(PEOPLE, admin.token)
    const adminGeneral = await htmlAs(GENERAL, admin.token)
    // 분석(VA-4) — 게스트가 아닌 멤버에게 콘텐츠 탭이 선다(감사 로그 · 사이트처럼 소유자만의 절은 여전히 없다)
    check('★ 멤버 관리자 — 사람 절의 패널 넷 · 내보내기와 보안 절은 없다',
      JSON.stringify(panelsIn(adminPeople)) === JSON.stringify(PANELS) && !adminGeneral.includes('data-testid="export-button"')
        && JSON.stringify(navIn(adminPeople)) === JSON.stringify(['account.profile', 'account.preferences', 'account.notifications', 'account.security', 'account.offline', 'account.api', 'workspace.general', 'workspace.people', 'workspace.emoji', 'workspace.ai', 'workspace.plan', 'workspace.analytics', 'workspace.skills']),
      JSON.stringify([panelsIn(adminPeople), navIn(adminPeople)]))

    const mate = await joinAs(workspaceId, await createUser(`사람 절의 멤버 ${stamp}`), 'member')
    const matePeople = await htmlAs(PEOPLE, mate.token)
    check('★ 멤버 — 멤버 목록과 그룹만(초대 · 게스트 없음)',
      JSON.stringify(panelsIn(matePeople)) === JSON.stringify(['workspace-members', 'group-panel']), JSON.stringify(panelsIn(matePeople)))

    const visitor = await joinAs(workspaceId, await createUser(`사람 절의 게스트 ${stamp}`), 'guest')
    const guestPeople = await htmlAs(PEOPLE, visitor.token)
    const guestHome = await htmlAs(`${BASE}/w/${workspaceId}`, visitor.token)
    // RQ-5 부터 게스트의 사람 절에는 "멤버 요청" 패널 하나가 선다(정책 기본 켬) — 멤버 · 초대 · 그룹은 여전히 없다. 홈의 "멤버 · 초대 · 그룹은
    // 설정 → 사람" 안내는 그 패널만으로는 서지 않는다(FX-10 · 전체 판 40e5f23 에서 게스트에게 떴다)
    check('게스트 — 사람 절에는 "멤버 요청" 하나뿐(멤버 · 초대 · 그룹 없음) · 홈에 "설정 → 사람" 안내도 없다',
      panelsIn(guestPeople).length === 0 && guestPeople.includes('data-testid="membership-request-panel"') && !guestHome.includes('settings?s=workspace.people'),
      JSON.stringify({ panels: panelsIn(guestPeople), request: guestPeople.includes('data-testid="membership-request-panel"'), hint: guestHome.includes('settings?s=workspace.people') }))
  } catch (thrown) { await sectionThrew(thrown) } }
}
