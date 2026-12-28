export default async function run(e2e) {
  const { authed, BASE, check, createUser, joinAs, sectionIf, sectionThrew, teamspacesUrl, workspaceId } = e2e

  if (sectionIf('사이드바의 하위 페이지 추가는 만들 수 있는 노드에만 (SB-1 · F-02-03)')) { try {
    // 읽기 레벨 teamspace 멤버의 사이드바에는 그 노드 줄에 하위 페이지 `+` 가 없고, 편집 레벨로 올리면 선다. 소유자에게는 늘 있다.
    // 서버 렌더의 HTML 로 본다(줄의 `+` 는 서버가 그린다). 자기 데이터를 스스로 만들고 끝에 teamspace 를 보관한다.
    const stamp = Date.now()
    const pageTitle = `SB1 읽기 공지 ${stamp}`
    const team = (await (await fetch(teamspacesUrl, {
      method: 'POST', headers: authed, body: JSON.stringify({ name: `SB1팀 ${stamp}`, visibility: 'closed' }),
    })).json()).teamspace.id
    await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
      method: 'POST', headers: authed, body: JSON.stringify({ teamspaceId: team, title: pageTitle }),
    })
    const reader = await joinAs(workspaceId, await createUser(`SB1 멤버 ${stamp}`), 'member')
    const readerCookie = { cookie: `nc_session=${reader.token}` }
    await fetch(`${teamspacesUrl}/${team}/members`, {
      method: 'POST', headers: authed, body: JSON.stringify({ principal: { type: 'user', id: reader.userId }, role: 'member' }),
    })
    const plusLabel = `${pageTitle} 아래에 페이지 추가`
    const htmlOf = async (headers) => (await (await fetch(`${BASE}/w/${workspaceId}/teamspaces/${team}`, { headers })).text())
    const setLevel = (memberLevel) => fetch(`${teamspacesUrl}/${team}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ memberLevel }) })

    check('전제 — 전체 권한일 때 멤버의 사이드바 줄에 하위 페이지 + 가 있다', (await htmlOf(readerCookie)).includes(plusLabel))
    check('읽기로 낮춘다', (await setLevel('view')).ok)
    const readerView = await htmlOf(readerCookie)
    check('★ 읽기 멤버의 사이드바에는 그 페이지 줄이 있되 하위 페이지 + 가 없다',
      readerView.includes(pageTitle) && !readerView.includes(plusLabel))
    check('소유자의 줄에는 + 가 그대로 있다', (await htmlOf(authed)).includes(plusLabel))
    check('편집으로 올리면 멤버의 + 가 돌아온다', (await setLevel('edit')).ok && (await htmlOf(readerCookie)).includes(plusLabel))
    // 자기 데이터를 치운다 — teamspace 를 보관한다(페이지는 그 안에 남아 사이드바에서 사라진다)
    await fetch(`${teamspacesUrl}/${team}/archive`, { method: 'POST', headers: authed })
  } catch (thrown) { await sectionThrew(thrown) } }
}
