export default async function run(e2e) {
  const {
    authed, BASE, check, evaluate, pagesUrl, patchPage, sectionIf, sectionThrew, send, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('사이드바 트리의 실시간 갱신 (ST-1 · F-07-16)')) { try {
    // 다른 사람(여기서는 API — 이 탭이 하지 않은 쓰기)이 제목 · 아이콘을 바꾸고 · 휴지통에 넣으면 이 탭의 사이드바가 새로고침 없이 따라간다.
    // 본문을 치던 편집기의 글자 · 캐럿은 그대로다(ST-4 — 화면 전체를 다시 읽지 않고 사이드바 데이터만 받는다 — FX-15 부터는 트리 묻기의 답에 실려 온다). 정본 [보강 ST-1] · [보강 ST-4].
    const stamp = Date.now().toString(36)
    const mk = async (title, parentPageId) => (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title, ...(parentPageId === undefined ? {} : { parentPageId }) }) })).json()).page.id
    const parent = await mk(`실시간 윗글 ${stamp}`)
    const mine = await mk(`실시간 내 글 ${stamp}`, parent)
    const other = await mk(`실시간 남의 글 ${stamp}`)
    const gone = await mk(`실시간 지울 글 ${stamp}`)
    // 사이드바 데이터(ST-4) — 트리 묻기의 답에 실린다(FX-15 · 따로 된 `GET /sidebar` 는 지웠다). 세션 없이는 401, 있으면 이 사람의 트리를 준다
    const sideAnon = await fetch(`${BASE}/api/workspaces/${workspaceId}/tree/changes?since=0`)
    const sideAuthed = await fetch(`${BASE}/api/workspaces/${workspaceId}/tree/changes?since=0`, { headers: authed })
    const sideBody = (await sideAuthed.json().catch(() => ({}))).sidebar ?? {}
    check('★ 트리 묻기(옛 since) — 세션이 없으면 401 · 있으면 트리와 읽은 시각을 싣는다',
      sideAnon.status === 401 && sideAuthed.status === 200 && typeof sideBody.at === 'number' && Array.isArray(sideBody.tree) && JSON.stringify(sideBody.tree).includes(other),
      JSON.stringify({ anon: sideAnon.status, authed: sideAuthed.status, keys: Object.keys(sideBody) }))
    const link = (id) => `nav[aria-label="페이지 트리"] a[href="/w/${workspaceId}/${id}"]`
    const linkText = (id) => evaluate(`document.querySelector('${link(id)}')?.textContent ?? null`)
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${mine}` })
      await waitFor(`!!document.querySelector('${link(other)}') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitHydrated(link(other), 15000)
      // 본문을 친다 — 캐럿을 글 끝에 두고, 이 탭을 새로 읽지 않았다는 표지를 건다
      await evaluate(`(() => {
          const editor = document.querySelector('.blk-editor')
          editor.focus()
          const p = editor.querySelector('p')
          const range = document.createRange()
          range.selectNodeContents(p)
          range.collapse(false)
          const selection = window.getSelection()
          selection.removeAllRanges()
          selection.addRange(range)
          window.__st1Mark = '${stamp}'
        })()`)
      await typeText('치던 글')
      const caret = () => evaluate(`(() => {
          const pm = document.querySelector('.ProseMirror')
          const s = window.getSelection()
          return { text: pm?.textContent ?? '', offset: s?.anchorOffset ?? -1, inEditor: !!s?.anchorNode && !!pm?.contains(s.anchorNode), mark: window.__st1Mark ?? null }
        })()`)
      const typed = await caret()

      // ① 제목 — 다른 사람이 남의 글 제목을 바꾼다
      const renamed = `실시간 새 이름 ${stamp}`
      await patchPage(other, { title: renamed })
      check('★ 다른 사람이 제목을 바꾸면 사이드바가 새로고침 없이 따라간다', await waitFor(`(document.querySelector('${link(other)}')?.textContent ?? '').includes(${JSON.stringify(renamed)})`, 15000), String(await linkText(other)))
      // ② 아이콘
      await patchPage(other, { icon: { type: 'emoji', emoji: '🔥' } })
      check('★ 아이콘을 바꾸면 따라간다', await waitFor(`(document.querySelector('${link(other)}')?.textContent ?? '').includes('🔥')`, 15000), String(await linkText(other)))
      // ③ 지금 연 글의 제목도 — 편집기 밖(사이드바)이 따라간다
      const mineRenamed = `실시간 내 글 새 이름 ${stamp}`
      await patchPage(mine, { title: mineRenamed })
      check('★ 지금 보는 글의 제목을 바꿔도 사이드바가 따라간다', await waitFor(`(document.querySelector('${link(mine)}')?.textContent ?? '').includes(${JSON.stringify(mineRenamed)})`, 15000), String(await linkText(mine)))
      // ③' 윗글의 제목 — 사이드바가 따라간다. 머리의 경로도 따라간다(ST-5 — 그 절이 본다). 아래 사이드바 줄이 윗글이다
      const parentRenamed = `실시간 윗글 새 이름 ${stamp}`
      await patchPage(parent, { title: parentRenamed })
      check('★ 윗글의 제목을 바꾸면 사이드바가 따라간다',
        await waitFor(`(document.querySelector('${link(parent)}')?.textContent ?? '').includes(${JSON.stringify(parentRenamed)})`, 15000),
        String(await linkText(parent)))
      // ④ 휴지통
      check('전제 — 지울 글이 사이드바에 있다', await waitFor(`!!document.querySelector('${link(gone)}')`, 5000))
      await fetch(`${pagesUrl}/${gone}/trash`, { method: 'POST', headers: authed, body: '{}' })
      check('★ 휴지통에 넣으면 사이드바에서 사라진다', await waitFor(`!document.querySelector('${link(gone)}')`, 15000))

      // 본문을 치던 편집기는 흔들리지 않았다 — 글 · 캐럿 · 이 탭을 새로 읽지 않았다는 표지
      const after = await caret()
      check('★ 본문을 치던 편집기의 글 · 캐럿 · 새로 읽지 않음이 그대로다',
        after.text.includes('치던 글') && after.inEditor && after.offset === typed.offset && after.mark === stamp, JSON.stringify({ typed, after }))
      await typeText(' 이어서')
      const continued = await caret()
      check('★ 다시 읽은 뒤에도 이어서 칠 수 있다 — 캐럿이 편집기에 있다', continued.text.includes('치던 글 이어서') && continued.inEditor, JSON.stringify(continued))
    } finally {
      for (const id of [mine, parent, other, gone]) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
