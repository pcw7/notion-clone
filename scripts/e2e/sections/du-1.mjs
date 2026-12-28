import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    api, authed, BASE, check, createPage, evaluate, makePage, readBody, saveBody, sectionIf, sectionThrew, send, textRun, uploadPixel, waitFor,
    workspaceId,
  } = e2e

  if (sectionIf('공개 페이지 복제 · 서버 (DU-1)')) { try {
    // 정본 §3.3 [보강 DU-1]. 게시 → 복제 허용은 기본 꺼짐 → 켠 뒤 브라우저의 fetch 로 **다른 워크스페이스**에 복제 → 사본의 제목 · 하위 페이지
    // 링크 · 이미지 → 원본을 고쳐도 그대로 → 해제하면 404. 화면(단추)은 DU-2 다.
    const stamp = Date.now()
    const title = `복제 원본 DU-1 ${stamp}`
    const childTitle = `복제 하위 DU-1 ${stamp}`
    const root = await makePage(title)
    const child = await createPage({ parentPageId: root, title: childTitle })
    const fileId = await uploadPixel()
    const blocks = (first) => [
      { id: randomUUID(), type: 'paragraph', title: [textRun(first)], properties: {}, format: {}, children: [] },
      { id: randomUUID(), type: 'image', title: [], properties: { source: { type: 'file', file_id: fileId } }, format: {}, children: [] },
      { id: child, type: 'page', title: [], properties: {}, format: {}, children: [] },
    ]
    await saveBody(root, { blocks: blocks('처음 글') })
    const published = await api('PUT', `/pages/${root}/publish`)
    const token = published.body?.token
    const created = await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `복제 받는 곳 ${stamp}` }) })).json()
    const target = created.workspaceId
    const endpoint = (ws) => `${BASE}/api/workspaces/${ws}/public-duplicates`
    const inBrowser = (body) => evaluate(`fetch(${JSON.stringify(endpoint(target))}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} })
        .then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))`)
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${root}` })
    await waitFor(`!!document.querySelector('[aria-label="페이지 제목"]')`, 15000)

    const closed = await inBrowser({ token })
    check('게시만 하면 복제는 꺼져 있다 — 403 not_allowed', published.body?.allowDuplicate === false && closed.status === 403 && closed.body?.error === 'not_allowed',
      JSON.stringify([published.body?.allowDuplicate, closed]))
    const opened = await api('PATCH', `/pages/${root}/publish`, { allowDuplicate: true })
    check('게시 설정으로 복제를 켠다', opened.status === 200 && opened.body?.allowDuplicate === true, JSON.stringify(opened))

    const anonymous = await fetch(endpoint(target), { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ token }) })
    check('로그인하지 않으면 401', anonymous.status === 401, String(anonymous.status))
    const stranger = await fetch(endpoint(randomUUID()), { method: 'POST', headers: authed, body: JSON.stringify({ token }) })
    check('내 것이 아닌 워크스페이스로는 404', stranger.status === 404, String(stranger.status))

    const made = await inBrowser({ token })
    check('브라우저에서 복제한다 — 201 · 페이지 둘', made.status === 201 && made.body?.pages === 2 && made.body?.skippedFiles === 0, JSON.stringify(made))
    const copyUrl = `${BASE}/w/${target}/${made.body?.pageId}`
    await send('Page.navigate', { url: copyUrl })
    const heading = `document.querySelector('[aria-label="페이지 제목"]')`
    check('사본에 원본 제목이 그대로 선다', await waitFor(`((${heading})?.value ?? (${heading})?.textContent ?? '').trim() === ${JSON.stringify(title)}`, 15000),
      await evaluate(`(${heading})?.textContent ?? null`))
    check('하위 페이지 링크가 사본을 가리킨다', await waitFor(`[...document.querySelectorAll('.blk-editor .blk-page-link')].some((e) => e.textContent.includes(${JSON.stringify(childTitle)}))
        && !document.querySelector('.blk-editor [data-block-id="${child}"]')`, 10000),
      await evaluate(`[...document.querySelectorAll('.blk-editor .blk-page-link')].map((e) => e.textContent).join() || '(참조 없음)'`))
    check('이미지가 받는 워크스페이스의 새 파일로 보인다', await waitFor(`[...document.querySelectorAll('.blk-editor img')].some((i) => i.complete && i.naturalWidth > 0
        && i.src.includes(${JSON.stringify(target)}) && !i.src.includes(${JSON.stringify(fileId)}))`, 10000),
      await evaluate(`[...document.querySelectorAll('.blk-editor img')].map((i) => i.src + ' ' + i.naturalWidth).join() || '(그림 없음)'`))

    const current = (await readBody(root)).doc.blocks
    await saveBody(root, { blocks: current.map((b) => (b.type === 'paragraph' ? { ...b, title: [textRun('고친 글')] } : b)) })
    await send('Page.navigate', { url: copyUrl })
    const kept = await waitFor(`document.querySelector('.blk-editor')?.textContent.includes('처음 글')`, 15000)
    check('원본을 고쳐도 사본은 그대로', kept && !(await evaluate(`document.querySelector('.blk-editor').textContent.includes('고친 글')`)))

    await api('DELETE', `/pages/${root}/publish`)
    const after = await inBrowser({ token })
    check('게시를 해제하면 404', after.status === 404, JSON.stringify(after))
  } catch (thrown) { await sectionThrew(thrown) } }
}
