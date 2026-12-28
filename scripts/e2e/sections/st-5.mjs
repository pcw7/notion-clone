import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    apiUrl, authed, BASE, block, check, evaluate, pagesUrl, patchPage, saveBody, sectionIf, sectionThrew, send, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('페이지 머리 경로 실시간 (ST-5 · F-07-16)')) { try {
    // 다른 쪽(API)이 윗 페이지의 이름 · 아이콘을 바꾸거나 이 페이지를 다른 윗 페이지로 옮기면, 열려 있는 페이지의 머리 경로(상위 경로)와 본문의
    // breadcrumb 블록이 새로 고침 없이 따라간다(묻기 5초 + 여유 → 15초 안에). 행 페이지는 데이터베이스 이름이 따라간다. 정본 [보강 ST-4] 끝 "ST-5".
    const stamp = Date.now().toString(36)
    const mk = async (title, parentPageId) => (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title, ...(parentPageId === undefined ? {} : { parentPageId }) }) })).json()).page.id
    const upA = await mk(`머리윗글A ${stamp}`)
    const upB = await mk(`머리윗글B ${stamp}`)
    const leaf = await mk(`머리아랫글 ${stamp}`, upA)
    const crumbId = randomUUID()
    await saveBody(leaf, { blocks: [block(randomUUID(), 'paragraph', '맨 위'), { id: crumbId, type: 'breadcrumb', title: [], properties: {}, format: {}, children: [] }] })
    const db = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `머리표${stamp}` }) })).json()).database
    const titleProp = (await (await fetch(`${apiUrl}/views/${db.defaultViewId}`, { headers: authed })).json()).view.columns.find((c) => c.type === 'title').propertyId
    const rowRes = await (await fetch(`${apiUrl}/views/${db.defaultViewId}/rows`, { method: 'POST', headers: authed, body: JSON.stringify({ cells: [{ propertyId: titleProp, value: { type: 'title', title: [{ type: 'text', text: { content: '머리행', link: null }, plain_text: '머리행', href: null, annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' } }] } }] }) })).json()
    const rowId = rowRes.row?.id
    const header = () => evaluate(`JSON.stringify([...document.querySelectorAll('nav[aria-label="상위 경로"] a, nav[aria-label="상위 경로"] span.text-neutral-400')].map((e) => e.textContent.trim()))`)
    const block_ = () => evaluate(`JSON.stringify([...document.querySelectorAll('[data-block-id="${crumbId}"] nav.blk-breadcrumb .blk-breadcrumb-item')].map((li) => li.textContent.trim()))`)
    const hasText = (sel, text) => waitFor(`(document.querySelector(${JSON.stringify(sel)})?.textContent ?? '').includes(${JSON.stringify(text)})`, 15000)
    const NAVSEL = 'nav[aria-label="상위 경로"]'
    const renderedAt = () => evaluate(`document.querySelector('[data-testid="sidebar-nav"]')?.dataset.renderedAt ?? null`)
    try {
      // 게이트 — 세션이 없으면 401 · 볼 수 없는(없는) 페이지는 404 · 있으면 줄을 준다(`private, no-cache`)
      const anon = await fetch(`${pagesUrl}/${leaf}/trail`)
      const missing = await fetch(`${pagesUrl}/${randomUUID()}/trail`, { headers: authed })
      const okRes = await fetch(`${pagesUrl}/${leaf}/trail`, { headers: authed })
      const okBody = await okRes.json().catch(() => ({}))
      check('★ /trail — 세션이 없으면 401 · 없는 페이지는 404 · 있으면 줄을 준다(no-store 가 아니다)',
        anon.status === 401 && missing.status === 404 && okRes.status === 200 && Array.isArray(okBody.trail) && okBody.trail.at(-1)?.label === `머리아랫글 ${stamp}`
          && okRes.headers.get('cache-control') === 'private, no-cache',
        JSON.stringify({ anon: anon.status, missing: missing.status, ok: okRes.status, cc: okRes.headers.get('cache-control') }))

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${leaf}` })
      await waitFor(`!!document.querySelector('[data-block-id="${crumbId}"] .blk-breadcrumb-item') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitHydrated(`${NAVSEL} a`, 15000)
      await sleep(1500)
      await evaluate(`window.__st5Mark = '${stamp}'`)
      const at0 = await renderedAt()
      check('전제 — 머리 경로 · 블록이 처음 이름이다', (await header()) === JSON.stringify(['워크스페이스', `머리윗글A ${stamp}`, `머리아랫글 ${stamp}`]) && (await block_()) === (await header()), `${await header()} / ${await block_()}`)

      // ① 윗 페이지 이름
      await patchPage(upA, { title: `머리윗글A 새 이름 ${stamp}` })
      check('★ 윗 페이지 이름을 바꾸면 머리 경로가 새로고침 없이 따라간다', await hasText(NAVSEL, `머리윗글A 새 이름 ${stamp}`), String(await header()))
      check('★ 본문의 breadcrumb 블록도 따라간다', await waitFor(`(document.querySelector('[data-block-id="${crumbId}"] nav.blk-breadcrumb')?.textContent ?? '').includes(${JSON.stringify(`머리윗글A 새 이름 ${stamp}`)})`, 15000), String(await block_()))
      // ② 아이콘
      await patchPage(upA, { icon: { type: 'emoji', emoji: '🔥' } })
      check('★ 윗 페이지 아이콘을 바꾸면 머리 경로가 따라간다', await hasText(NAVSEL, '🔥'), String(await header()))
      // ③ 이동
      const moved = await fetch(`${pagesUrl}/${leaf}/move`, { method: 'POST', headers: authed, body: JSON.stringify({ targetParentId: upB }) })
      check('전제 — 다른 윗 페이지로 옮겼다', moved.ok, String(moved.status))
      check('★ 다른 윗 페이지로 옮기면 머리 경로가 바뀐다', await hasText(NAVSEL, `머리윗글B ${stamp}`) && !((await header()).includes('머리윗글A')), String(await header()))
      check('★ 본문의 breadcrumb 블록도 바뀐다', await waitFor(`(document.querySelector('[data-block-id="${crumbId}"] nav.blk-breadcrumb')?.textContent ?? '').includes(${JSON.stringify(`머리윗글B ${stamp}`)})`, 15000), String(await block_()))
      // 새로 고침이 아니다
      check('★ 이 탭을 새로 읽지 않았다 — 표지 · 사이드바 렌더 시각이 그대로다',
        (await evaluate(`window.__st5Mark`)) === stamp && (await renderedAt()) === at0, `${await evaluate('window.__st5Mark')} ${at0} → ${await renderedAt()}`)

      // ④ 행 페이지 — 데이터베이스 이름
      check('전제 — 행이 만들어졌다', !!rowId, JSON.stringify(rowRes).slice(0, 200))
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${rowId}` })
      await waitFor(`(document.querySelector('${NAVSEL}')?.textContent ?? '').includes(${JSON.stringify(`머리표${stamp}`)})`, 15000)
      await waitHydrated(`${NAVSEL} a`, 15000)
      await sleep(1500)
      await evaluate(`window.__st5Mark = '${stamp}'`)
      await fetch(`${apiUrl}/databases/${db.id}`, { method: 'PATCH', headers: authed, body: JSON.stringify({ name: `머리표 새 이름 ${stamp}` }) })
      check('★ 데이터베이스 이름을 바꾸면 행 페이지의 머리 경로가 따라간다', await hasText(NAVSEL, `머리표 새 이름 ${stamp}`), String(await header()))
      check('★ 행 페이지도 새로 읽지 않았다', (await evaluate(`window.__st5Mark`)) === stamp)
    } finally {
      for (const id of [leaf, upA, upB, db.id]) await fetch(`${pagesUrl}/${id}/trash`, { method: 'POST', headers: authed, body: '{}' }).catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
