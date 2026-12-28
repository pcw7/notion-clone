export default async function run(e2e) {
  const {
    api, authed, BASE, check, clickSelector, evaluate, HOOK_PORT, sectionIf, sectionThrew, send, setSelect, textRun, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('페이지 커버 — 갤러리 카드 (PC-5 · F-04-05 · F-02-06)')) { try {
    // 갤러리 카드의 페이지 커버(정본 §3.4 [보강 PC-5]) — "카드" 패널에서 미리보기를 "페이지 커버" 로 고르면 저장되고, 내장 커버의 카드는 그
    // 그라디언트 배경 · 주소 커버의 카드는 그 그림 · 커버가 없는 카드는 같은 높이의 빈 자리 · 다시 열어도 그대로.
    const stamp = Date.now().toString(36)
    const { createServer } = await import('node:http')
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    const images = createServer((req, res) => res.writeHead(200, { 'content-type': 'image/png' }).end(PNG))
    await new Promise((r) => images.listen(HOOK_PORT, '127.0.0.1', r))
    try {
      const db = (await api('POST', '/databases', { name: `커버 갤러리 ${stamp}` })).body.database
      const titleProp = (await api('GET', `/views/${db.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const row = async (title) => (await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(title)] } }] })).body.row.id
      const [withGallery, withImage, plain] = [await row('내장 커버'), await row('그림 커버'), await row('커버 없음')]
      const imageUrl = `http://127.0.0.1:${HOOK_PORT}/card-${stamp}.png`
      await api('PATCH', `/pages/${withGallery}`, { cover: { type: 'gallery', gallery: 'gradient_6' } })
      await api('PATCH', `/pages/${withImage}`, { cover: { type: 'external', url: imageUrl } })
      const gallery = (await api('POST', `/databases/${db.id}/views`, { type: 'gallery' })).body.view
      const card = (id) => `[data-testid="db-gallery-card"][data-row-id="${id}"]`

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}?v=${gallery.id}` })
      await waitFor(`document.querySelectorAll('[data-testid="db-gallery-card"]').length === 3`, 15000)
      await waitHydrated('[data-testid="db-gallery-layout-button"]')
      await clickSelector('[data-testid="db-gallery-layout-button"]')
      await waitFor(`!!document.querySelector('[data-testid="db-gallery-cover-select"]')`, 3000)
      check('"카드" 패널의 미리보기에 "페이지 커버" 가 있다',
        await evaluate(`[...document.querySelectorAll('[data-testid="db-gallery-cover-select"] option')].some((o) => o.value === 'page_cover' && o.textContent === '페이지 커버')`))
      await setSelect('[data-testid="db-gallery-cover-select"]', 'page_cover')
      const shown = await waitFor(`(() => {
          const g = document.querySelector('${card(withGallery)} [data-testid="db-gallery-cover"]')
          const img = document.querySelector('${card(withImage)} [data-testid="db-gallery-cover-image"]')
          return !!g && g.hasAttribute('data-cover-background') && g.style.background.includes('linear-gradient') && !g.querySelector('img')
            && !!img && img.getAttribute('src') === ${JSON.stringify(imageUrl)} && img.complete && img.naturalWidth > 0 })()`, 10000)
      check('★ "페이지 커버" 를 고르면 내장 커버의 카드는 그 그라디언트 · 그림 커버의 카드는 그 그림 — 저장된다',
        shown && (await api('GET', `/views/${gallery.id}`)).body?.view?.gallery?.cover === 'page_cover',
        String(await evaluate(`document.querySelector('${card(withGallery)}')?.outerHTML?.slice(0, 300) ?? '(없음)'`)))
      check('커버가 없는 카드는 같은 높이의 빈 자리', await evaluate(`(() => {
          const a = document.querySelector('${card(withImage)} [data-testid="db-gallery-cover"]'), b = document.querySelector('${card(plain)} [data-testid="db-gallery-cover"]')
          return !!a && !!b && !b.querySelector('img') && !b.hasAttribute('data-cover-background') && a.getBoundingClientRect().height === b.getBoundingClientRect().height })()`))
      await send('Page.reload', {})
      check('★ 다시 열어도 페이지 커버의 카드다(서버 렌더)', await waitFor(`(() => {
          const g = document.querySelector('${card(withGallery)} [data-testid="db-gallery-cover"]')
          return !!g && g.style.background.includes('linear-gradient') && !!document.querySelector('${card(withImage)} [data-testid="db-gallery-cover-image"]') })()`, 15000))

      // GF-1 — 파일 속성의 첫 이미지(정본 §3.6 [보강 GF-1]): 미리보기 고르개에 "속성: 첨부" 가 서고, 고르면 그 행의 첫 이미지가 카드에 선다 — 저장 · 다시 열어도
      const form = new FormData()
      form.append('file', new Blob([PNG], { type: 'image/png' }), 'gf1.png')
      const up = await (await fetch(`${BASE}/api/workspaces/${workspaceId}/files`, { method: 'POST', headers: { cookie: authed.cookie, origin: BASE }, body: form })).json()
      const filesProp = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '첨부', type: 'files' })).body.property.id
      await api('PATCH', `/rows/${plain}`, { cells: [{ propertyId: filesProp, value: { type: 'files', files: [{ id: up.file.id, name: 'gf1.png' }] } }] })
      const fileSrc = `/api/workspaces/${workspaceId}/files/${up.file.id}/content`
      await send('Page.reload', {})
      await waitFor(`document.querySelectorAll('[data-testid="db-gallery-card"]').length === 3`, 15000)
      await waitHydrated('[data-testid="db-gallery-layout-button"]')
      await clickSelector('[data-testid="db-gallery-layout-button"]')
      await waitFor(`!!document.querySelector('[data-testid="db-gallery-cover-select"]')`, 3000)
      check('★ 미리보기 고르개에 그 표의 파일 속성이 "속성: 첨부" 로 선다',
        await evaluate(`[...document.querySelectorAll('[data-testid="db-gallery-cover-select"] option')].some((o) => o.value === ${JSON.stringify(`property:${filesProp}`)} && o.textContent === '속성: 첨부')`))
      await setSelect('[data-testid="db-gallery-cover-select"]', `property:${filesProp}`)
      const fromFile = await waitFor(`(() => {
          const img = document.querySelector('${card(plain)} [data-testid="db-gallery-cover-image"]')
          return !!img && img.getAttribute('src') === ${JSON.stringify(fileSrc)} && img.complete && img.naturalWidth > 0
            && !document.querySelector('${card(withImage)} [data-testid="db-gallery-cover-image"]') && !document.querySelector('${card(withGallery)} [data-testid="db-gallery-cover-image"]') })()`, 10000)
      const savedGallery = (await api('GET', `/views/${gallery.id}`)).body?.view?.gallery
      check('★ 파일 속성을 고르면 그 행의 첫 이미지가 카드에 선다 — 속성이 없는 행은 빈 자리 · 저장된다',
        fromFile && savedGallery?.cover === 'property' && savedGallery?.cover_property_id === filesProp, JSON.stringify(savedGallery))
      await send('Page.reload', {})
      check('★ 다시 열어도 파일 속성의 카드다(서버 렌더)', await waitFor(`(() => {
          const img = document.querySelector('${card(plain)} [data-testid="db-gallery-cover-image"]')
          return !!img && img.getAttribute('src') === ${JSON.stringify(fileSrc)} })()`, 15000))
    } finally {
      images.closeAllConnections()
      await new Promise((r) => images.close(() => r()))
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
