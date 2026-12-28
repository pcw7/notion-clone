import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickOn, evaluate, saveBody, sectionIf, sectionThrew, send, setSelect, textRun, waitFor, waitSteady,
    workspaceId,
  } = e2e

  if (sectionIf('보드 카드 미리보기 · 크기 · 맞춤 (BC-1 · F-04-04)')) { try {
    // 보드는 갤러리와 같은 `configuration.gallery` 를 쓴다 — 기본은 미리보기 없음(지금의 보드 그대로). 도구줄 "카드" 패널로 미리보기를
    // "본문의 첫 이미지"로 바꾸면 카드에 그림이 서고, 크기를 "크게"로 하면 열 폭이 커진다. 다시 열어도 그대로(서버에 저장).
    const stamp = Date.now()
    const form = new FormData()
    form.append('file', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')], { type: 'image/png' }), '보드표지.png')
    const uploaded = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/files`, { method: 'POST', headers: { cookie: authed.cookie, origin: BASE }, body: form })).json()
    const db = (await api('POST', '/databases', { name: `보드 미리보기 ${stamp}` })).body.database
    const done = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '완료', type: 'checkbox' })).body.property.id
    const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const row = async (title) => (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
    const withImage = await row('사진 있음')
    const plain = await row('사진 없음')
    const imageBlock = (source) => ({ id: randomUUID(), type: 'image', title: [], properties: { source }, format: {}, children: [] })
    await saveBody(withImage, { blocks: [imageBlock({ type: 'file', file_id: uploaded.file.id })] })
    await saveBody(plain, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('글뿐')], properties: {}, format: {}, children: [] }] })
    const board = (await api('POST', `/databases/${db.id}/views`, { name: '보드', type: 'board', groupBy: { property_id: done } })).body.view
    const url = `${BASE}/w/${workspaceId}/db/${db.id}?v=${board.id}`
    const card = (id) => `[data-testid="db-board-card"][data-row-id="${id}"]`
    const colWidth = `Math.round(document.querySelector('[data-testid="db-board-column"]').getBoundingClientRect().width)`
    const stored = async () => (await api('GET', `/views/${board.id}`)).body?.view?.gallery

    await send('Page.navigate', { url })
    await waitFor(`document.querySelectorAll('[data-testid="db-board-card"]').length === 2`, 15000)
    check('★ 보드의 기본은 미리보기 없음 — 카드에 그림 자리가 없다(지금의 보드 그대로) · 열 폭 보통(256px)',
      (await evaluate(`!document.querySelector('[data-testid="db-board-cover"]') && ${colWidth} === 256`)) && (await stored())?.cover === 'none')

    await waitSteady('[data-testid="db-gallery-layout-button"]')
    await clickOn('[data-testid="db-gallery-layout-button"]')
    await waitFor(`!!document.querySelector('[data-testid="db-gallery-cover-select"]')`, 3000)
    await setSelect('[data-testid="db-gallery-cover-select"]', 'page_content')
    check('★ "카드" 패널에서 미리보기를 본문의 첫 이미지로 — 카드에 그림이 서고 없는 카드도 빈 자리를 둔다',
      await waitFor(`(() => { const img = document.querySelector('${card(withImage)} [data-testid="db-board-cover-image"]')
          const b = document.querySelector('${card(plain)} [data-testid="db-board-cover"]')
          return !!img && img.getAttribute('src') === ${JSON.stringify(`/api/workspaces/${workspaceId}/files/${uploaded.file.id}/content`)}
            && img.complete && img.naturalWidth > 0 && !!b && !b.querySelector('img') })()`, 10000))
    await waitFor(`!!document.querySelector('[data-testid="db-gallery-size-select"]')`, 3000)
    await setSelect('[data-testid="db-gallery-size-select"]', 'large')
    check('★ 카드 크기를 "크게" — 열 폭이 커진다(320px)',
      await waitFor(`document.querySelector('[data-testid="db-board-column"]')?.dataset.cardSize === 'large' && ${colWidth} === 320`, 10000))
    await waitFor(`!!document.querySelector('[data-testid="db-gallery-aspect-select"]')`, 3000)
    await setSelect('[data-testid="db-gallery-aspect-select"]', 'contain')
    check('맞춤 "전체 보이기" — 그림이 object-contain 으로',
      await waitFor(`document.querySelector('${card(withImage)} [data-testid="db-board-cover-image"]')?.className.includes('object-contain')`, 10000))
    check('★ 서버에 저장됐다(세 키 모두)', JSON.stringify(await stored()) === JSON.stringify({ cover: 'page_content', cover_size: 'large', cover_aspect: 'contain' }), JSON.stringify(await stored()))

    await send('Page.navigate', { url })
    await waitFor(`document.querySelectorAll('[data-testid="db-board-card"]').length === 2`, 15000)
    check('★ 다시 열어도 그대로 — 그림 · 열 폭 · 맞춤',
      await waitFor(`!!document.querySelector('${card(withImage)} [data-testid="db-board-cover-image"].object-contain') && ${colWidth} === 320`, 10000))
  } catch (thrown) { await sectionThrew(thrown) } }
}
