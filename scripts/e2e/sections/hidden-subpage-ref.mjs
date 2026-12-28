export default async function run(e2e) {
  const { authed, BASE, check, createUser, evaluate, joinAs, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('볼 수 없는 하위 페이지의 참조 (HANDOFF §3.2-22)')) { try {
    // 새 페이지에서 따로 본다 — 앞 절의 페이지에 "소유자도 못 보는 하위 페이지"를 남기지 않는다.
    const createAt = async (parentPageId) =>
      (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify(parentPageId ? { parentPageId } : {}) })).json()).page.id
    const refParent = await createAt(null)
    const hiddenChild = await createAt(refParent)
    const hiddenTitle = `숨긴 하위 ${Date.now()}`
    const access = (body) =>
      fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${hiddenChild}/access`, { method: 'POST', headers: authed, body: JSON.stringify(body) })
    await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${hiddenChild}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ title: hiddenTitle }) })
    // 상속을 끊고, 다른 멤버 하나에게만 남긴다 — 이 세션(소유자)도 그 페이지를 볼 수 없다. 워크스페이스 밖의 id 에는
    // 이제 줄 수 없다(7d-2 — 전에는 임의의 uuid 에 주던 자리다).
    await access({ action: 'restrict' })
    const keeper = await joinAs(workspaceId, await createUser('숨긴 참조의 관리자'), 'member')
    await access({ action: 'grant', principal: { type: 'user', id: keeper.userId }, level: 'full_access' })
    const revoked = await access({ action: 'revoke', principal: { type: 'workspace_everyone' } })
    // 페이지 라우트에는 GET 이 없다(PATCH 뿐 — 처음에 그것으로 재서 405 로 실패했다). 권한을 거치는 제목 맵 라우트로 본다.
    const hiddenTitles = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${hiddenChild}/page-ref-titles`, { headers: authed })
    check('전제: 하위 페이지를 이 세션이 볼 수 없게 됐다', revoked.ok && hiddenTitles.status === 404, `revoke ${revoked.status} · titles ${hiddenTitles.status}`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${refParent}` })
    await waitFor(`!!document.querySelector('.blk-editor .blk-page-link')`, 15000)
    check('★ 볼 수 없는 하위 페이지의 참조는 "접근 권한 없음"으로 그리고 열리지 않는다',
      await waitFor(`[...document.querySelectorAll('.blk-editor .blk-page-link')].some((e) => e.textContent === '접근 권한 없음' && e.disabled)`, 5000))
    check('★ 그 제목은 페이지 어디에도 없다', !(await evaluate(`document.documentElement.outerHTML.includes(${JSON.stringify(hiddenTitle)})`)))
  } catch (thrown) { await sectionThrew(thrown) } }
}
