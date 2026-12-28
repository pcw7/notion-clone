export default async function run(e2e) {
  const { authed, BASE, check, evaluate, sectionIf, sectionThrew, send, teamspacesUrl, waitFor, waitHydrated, workspaceId } = e2e

  if (sectionIf('teamspace 이름 · 아이콘의 실시간 (ST-3 · F-07-16)')) { try {
    // 다른 쪽(API)이 teamspace 의 이름 · 아이콘을 바꾸면 이 탭의 사이드바 teamspace 머리가 새로고침 없이 따라간다. 정본 [보강 ST-3].
    const stamp = Date.now().toString(36)
    const created = await fetch(teamspacesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ name: `실시간팀 ${stamp}`, visibility: 'open' }) })
    const team = (await created.json()).teamspace?.id
    check('전제 — teamspace 가 만들어졌다', !!team)
    const row = `[data-testid="sidebar-teamspace"][data-teamspace-id="${team}"]`
    const patch = (body) => fetch(`${teamspacesUrl}/${team}`, { method: 'PATCH', headers: authed, body: JSON.stringify(body) })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitFor(`!!document.querySelector('${row}')`, 15000)
      await waitHydrated(`${row} a`, 15000)
      await evaluate(`window.__st3Mark = '${stamp}'`)
      const renamed = `실시간팀 새 이름 ${stamp}`
      await patch({ name: renamed })
      check('★ 다른 쪽이 teamspace 이름을 바꾸면 사이드바 머리가 새로고침 없이 따라간다',
        await waitFor(`(document.querySelector('${row} [data-testid="sidebar-teamspace-link"]')?.textContent ?? '').includes(${JSON.stringify(renamed)})`, 15000),
        String(await evaluate(`document.querySelector('${row}')?.textContent ?? null`)))
      await patch({ icon: '🚀' })
      check('★ 아이콘을 바꾸면 따라간다',
        await waitFor(`document.querySelector('${row} [data-testid="sidebar-teamspace-icon"]')?.textContent === '🚀'`, 15000),
        String(await evaluate(`document.querySelector('${row} [data-testid="sidebar-teamspace-icon"]')?.textContent ?? null`)))
      await fetch(`${teamspacesUrl}/${team}/archive`, { method: 'POST', headers: authed, body: '{}' })
      check('★ 보관하면 사이드바에서 사라진다', await waitFor(`!document.querySelector('${row}')`, 15000))
      check('이 탭을 새로 읽지 않았다', (await evaluate(`window.__st3Mark`)) === stamp)
    } finally {
      await fetch(`${teamspacesUrl}/${team}/archive`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
