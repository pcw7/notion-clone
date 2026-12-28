import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickReady, createBareWorkspace, createUser, evaluate, joinAs, move, press, rect, release, releasePaused,
    sectionIf, sectionThrew, send, session, snap, waitFor, waitHydrated, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('사이드바 — 큰 워크스페이스의 가지 (SL-3 · F-02-03)')) { try {
    // 서는 노드가 1,000개를 넘으면 사이드바는 뿌리만 싣고 접힌 가지는 펼칠 때 받는다(`tree/branches`). 자기 워크스페이스를 스스로 만든다 —
    // 주 워크스페이스에 페이지 천 개를 쌓지 않는다. 뿌리: 윗(아랫 · 손자 · 아랫둘) · 안(속) · 옮길 · 실패(속) · 더(속) · 큰(천 개 · 끝까지 접어 둔다).
    // E2E_PHOTOS 에 폴더를 주면 화면을 찍는다. 정본 [보강 SL-3].
    const stamp = Date.now().toString(36)
    const { createPage, titleFromPlainText } = await import(new URL('../../../src/lib/block/page.ts', import.meta.url).href)
    const { query } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const ws = await createBareWorkspace(`SL3 ${stamp}`)
    const owner = await joinAs(ws, await createUser('큰 소유자'), 'owner')
    const mate = await joinAs(ws, await createUser('큰 동료'), 'member')
    const small = await createBareWorkspace(`SL3 작은 ${stamp}`)
    const smallOwner = await joinAs(small, owner, 'owner')
    const mkAt = async (actorCtx, title, parentPageId = null) => (await createPage(actorCtx, { parentPageId, title: titleFromPlainText(title) })).id
    const mk = (title, parent = null) => mkAt(owner.ctx, `${title} ${stamp}`, parent)
    const R = await mk('윗')
    const C = await mk('아랫', R)
    const G = await mk('손자', C)
    const C2 = await mk('아랫둘', R)
    const M = await mk('안')
    const Mk = await mk('안의속', M)
    const X = await mk('옮길')
    const F = await mk('실패')
    const Fk = await mk('실패의속', F)
    const P = await mk('더')
    const Pk = await mk('더의속', P)
    const B = await mk('큰')
    await query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, ancestor_path, perm_scope_id, order_key, properties, created_by, created_at, last_edited_by, last_edited_at)
         SELECT gen_random_uuid(), p.workspace_id, 'page', 'block', p.id, p.ancestor_path || p.id, p.perm_scope_id, 'zz' || lpad(g::text, 6, '0'), '{}'::jsonb, p.created_by, now(), p.created_by, now()
           FROM block p, generate_series(1, 1000) g WHERE p.id = $1`,
      [B],
    )
    const ownerCookie = { cookie: `nc_session=${owner.token}` }
    const branchesUrl = `${BASE}/api/workspaces/${ws}/tree/branches`
    const link = (id) => `nav[aria-label="페이지 트리"] a[href="/w/${ws}/${id}"]`
    const has = (id) => evaluate(`!!document.querySelector('${link(id)}')`)
    const row = (id) => `[data-tree-id="${id}"]`
    const childOf = (parent, child) => `!!document.querySelector('${row(parent)}')?.closest('li')?.querySelector(':scope > ul ${row(child)}')`
    const chevron = (id) => `${row(id)} > button[aria-expanded]`
    const stateOf = (id) => evaluate(`document.querySelector('${row(id)}')?.closest('li')?.querySelector(':scope > [data-testid="tree-branch-state"]')?.textContent ?? null`)
    const asked = () => evaluate(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/tree/branches')).length`)
    /** 펼침 저장을 지우고 새 문서로 연다. */
    const openFresh = async (path, workspace = ws) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspace}` })
      await waitFor(`location.pathname === '/w/${workspace}' && !!document.querySelector('[data-testid="sidebar-nav"]')`, 15000)
      await evaluate(`localStorage.removeItem('nc:sidebar:${workspace}')`)
      await send('Page.navigate', { url: `${BASE}${path}` })
      await waitFor(`location.pathname === '${path}'`, 15000)
    }
    await send('Network.setCookie', { name: 'nc_session', value: owner.token, domain: 'localhost', path: '/', httpOnly: true })
    try {
      const html = await (await fetch(`${BASE}/w/${ws}`, { headers: ownerCookie })).text()
      check('★ 첫 HTML 에 뿌리의 제목은 있고 깊은 페이지의 제목은 없다', html.includes(`윗 ${stamp}`) && !html.includes(`아랫 ${stamp}`) && !html.includes(`손자 ${stamp}`), `${html.length}B`)
      const anon = await fetch(`${branchesUrl}?open=${R}`)
      const bad = await fetch(`${branchesUrl}?open=${R},x`, { headers: ownerCookie })
      const many = await fetch(`${branchesUrl}?open=${Array(201).fill(R).join(',')}`, { headers: ownerCookie })
      const good = await fetch(`${branchesUrl}?open=${R}`, { headers: ownerCookie })
      check('★ 가지 길 — 로그인하지 않으면 401 · uuid 가 아니거나 200개를 넘으면 400 · 캐시는 private, no-cache',
        anon.status === 401 && bad.status === 400 && many.status === 400 && good.status === 200 && good.headers.get('cache-control') === 'private, no-cache',
        JSON.stringify([anon.status, bad.status, many.status, good.status, good.headers.get('cache-control')]))

      // ① 펼치면 온다 — 불러오는 동안의 줄은 요청을 붙잡고 본다
      await openFresh(`/w/${ws}`)
      await waitSteady(chevron(R))
      check('전제 — 뿌리만 서 있다(가지 요청 0번)', (await has(R)) && !(await has(C)) && (await asked()) === 0, String(await asked()))
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern: '*/tree/branches*', requestStage: 'Request' }] })
      await clickReady(chevron(R))
      const loading = await waitFor(`document.querySelector('${row(R)}')?.closest('li')?.querySelector(':scope > [role="status"]')?.textContent === '불러오는 중…'`, 5000)
      await snap('sl3_loading.png')
      await releasePaused()
      await send('Fetch.disable')
      await send('Network.setBypassServiceWorker', { bypass: false })
      check('★ 펼치면 "불러오는 중…"이 서고 자식이 온다', loading && (await waitFor(childOf(R, C), 10000)) && (await stateOf(R)) === null && !(await has(G)), String(await stateOf(R)))
      await waitSteady(chevron(C))
      await clickReady(chevron(C))
      check('★ 두 층째도 펼치면 온다', await waitFor(childOf(C, G), 10000))
      await snap('sl3_two_levels.png')

      // ② 새로고침 — 저장된 두 층이 한 요청으로 되살아난다
      await send('Page.reload', {})
      const restored = await waitFor(`${childOf(R, C)} && ${childOf(C, G)}`, 15000)
      await sleep(500)
      check('★ 새로고침해도 저장된 펼침(두 층)이 되살아난다 · 가지 요청은 한 번', restored && (await asked()) === 1, String(await asked()))

      // ③ 깊은 페이지의 주소로 바로
      await openFresh(`/w/${ws}/${G}`)
      check('★ 깊은 페이지의 주소로 바로 열면 조상이 펼쳐지고 그 줄이 강조된다',
        await waitFor(`${childOf(R, C)} && ${childOf(C, G)} && document.querySelector('${link(G)}')?.getAttribute('aria-current') === 'page'`, 15000))
      // 접은 조상은 다른 가지를 펼쳐도 도로 열리지 않는다
      await waitSteady(chevron(R))
      await clickReady(chevron(R))
      await waitFor(`!document.querySelector('${link(C)}')`, 5000)
      await clickReady(chevron(P))
      await waitFor(childOf(P, Pk), 10000)
      await sleep(300)
      check('★ 접은 조상은 다른 가지를 받아도 도로 열리지 않는다', !(await has(C)) && (await has(Pk)))
      await clickReady(chevron(R))
      check('전제 — 다시 펼치면 두 층이 그대로 선다', await waitFor(`${childOf(R, C)} && ${childOf(C, G)}`, 10000))

      // ④ 다른 사람이 펼친 가지의 제목을 바꾼다 — 줄이 한 번도 사라지지 않고 바뀐다
      await evaluate(`(() => {
          window.__sl3Gone = 0
          window.__sl3Obs = new MutationObserver(() => { if (!document.querySelector('${link(G)}') || !document.querySelector('${link(C)}')) window.__sl3Gone += 1 })
          window.__sl3Obs.observe(document.body, { subtree: true, childList: true })
        })()`)
      const renamed = `손자 새 이름 ${stamp}`
      await fetch(`${BASE}/api/workspaces/${ws}/pages/${G}`, { method: 'PATCH', headers: { ...authed, cookie: `nc_session=${mate.token}` }, body: JSON.stringify({ title: renamed }) })
      const followed = await waitFor(`(document.querySelector('${link(G)}')?.textContent ?? '').includes(${JSON.stringify(renamed)})`, 20000)
      await sleep(500)
      const gone = await evaluate(`(() => { window.__sl3Obs?.disconnect(); return window.__sl3Gone })()`)
      check('★ 다른 사람이 바꾼 제목이 따라오고, 그 사이 가지는 한 번도 사라지지 않았다', followed && gone === 0, JSON.stringify({ followed, gone }))

      // ⑤ 화면에 있는 줄의 기능 — Alt+↓ · 항목 메뉴
      await evaluate(`document.querySelector('${link(C)}')?.focus()`)
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, modifiers: 1 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40, modifiers: 1 })
      const orderOfKids = `[...document.querySelector('${row(R)}').closest('li').querySelectorAll(':scope > ul > li > [data-tree-id]')].map((e) => e.dataset.treeId).join()`
      check('★ 받은 가지 안에서 Alt+↓ — 형제 차례가 바뀐다', await waitFor(`${orderOfKids} === '${C2},${C}'`, 15000), await evaluate(orderOfKids))
      await sleep(500)
      const kept = await evaluate(`document.activeElement === document.querySelector('${link(C)}')`)
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38, modifiers: 1 })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38, modifiers: 1 })
      const movedBack = await waitFor(`${orderOfKids} === '${C},${C2}'`, 15000)
      check('★ 새 값을 받아도 깊은 줄이 다시 만들어지지 않는다 — 포커스가 남아 이어서 Alt+↑ 가 된다', kept && movedBack, JSON.stringify({ kept, movedBack }))
      await waitSteady(`${row(C2)} [data-testid="sidebar-item-menu-open"]`)
      await clickReady(`${row(C2)} [data-testid="sidebar-item-menu-open"]`)
      await waitFor(`!!document.querySelector('[data-testid="sidebar-menu-trash"]')`, 5000)
      await waitHydrated('[data-testid="sidebar-menu-trash"]', 5000)
      await clickReady('[data-testid="sidebar-menu-trash"]')
      check('★ 받은 가지의 항목 메뉴로 휴지통 — 줄이 사라지고 형제는 남는다', (await waitFor(`!document.querySelector('${link(C2)}')`, 15000)) && (await has(C)))

      // ⑥ 끌어서 접힌(받지 않은) 줄의 안에 놓는다 — 머물면 펼쳐지며 그 가지가 온다
      await openFresh(`/w/${ws}`)
      await waitSteady(`${row(X)} a`)
      await evaluate(`document.querySelector('${row(M)}')?.scrollIntoView({ block: 'center' })`)
      const from = await rect(row(X))
      const fx = from.x + 60
      const fy = from.y + from.h / 2
      await move(fx, fy)
      await sleep(300)
      await press(fx, fy)
      const to = await rect(row(M))
      const ty = to.y + to.h / 2
      for (let i = 1; i <= 10; i += 1) {
        await move(fx, fy + (ty - fy) * i / 10, true)
        await sleep(16)
      }
      const hovered = await waitFor(childOf(M, Mk), 10000)
      await release(fx, ty)
      const dropped = await waitFor(childOf(M, X), 15000)
      await sleep(300)
      const parent = await query(`SELECT parent_id FROM block WHERE id = $1`, [X])
      const copies = await evaluate(`document.querySelectorAll('${row(X)}').length`)
      check('★ 접힌 줄 위에 머물면 펼쳐지며 가지를 받고, 안에 놓으면 그 자식이 된다(줄은 하나)',
        hovered && dropped && parent[0]?.parent_id === M && copies === 1, JSON.stringify({ hovered, dropped, parent: parent[0]?.parent_id === M, copies }))

      // ⑦ 접힌(받지 않은) 줄의 + — 펼쳐지며 있던 자식과 새 페이지가 함께 선다
      await waitSteady(`${row(P)} a`)
      await clickReady(`${row(P)} [aria-label$="아래에 페이지 추가"]`)
      const opened = await waitFor(`location.pathname !== '/w/${ws}' && ${childOf(P, Pk)} && !!document.querySelector('${row(P)}')?.closest('li')?.querySelector(':scope > ul a[href="' + location.pathname + '"][aria-current="page"]')`, 20000)
      check('★ 접힌 줄의 + — 새 페이지를 열고, 있던 자식과 함께 그 줄 아래에 선다', opened, await evaluate(`location.pathname`))

      // ⑧ 받기가 실패하면 글이 서고, 접었다 펴면 다시 된다
      await openFresh(`/w/${ws}`)
      await waitSteady(chevron(F))
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Network.setBlockedURLs', { urls: ['*/tree/branches*'] })
      await clickReady(chevron(F))
      const failedText = await waitFor(`document.querySelector('${row(F)}')?.closest('li')?.querySelector(':scope > [role="status"]')?.textContent === '불러오지 못했습니다 — 접었다 펴면 다시 시도합니다'`, 10000)
      const indent = await evaluate(`document.querySelector('[data-testid="tree-branch-state"]')?.style.paddingLeft`)
      await snap('sl3_failed.png')
      await send('Network.setBlockedURLs', { urls: [] })
      await send('Network.setBypassServiceWorker', { bypass: false })
      await sleep(500)
      const still = await stateOf(F)
      await clickReady(chevron(F))
      await waitFor(`!document.querySelector('[data-testid="tree-branch-state"]')`, 5000)
      await clickReady(chevron(F))
      check('★ 받기가 실패하면 글이 서고(자식 줄의 들여쓰기) 접었다 펴면 다시 받는다',
        failedText && indent === '16px' && still !== null && (await waitFor(childOf(F, Fk), 10000)), JSON.stringify({ failedText, indent, still }))

      // ⑨ 연 페이지의 조상이 접혀 그 가지가 화면에 없어도, 조상을 휴지통으로 보내면 화면이 빠져나온다(서버의 머리 경로로 안다)
      await openFresh(`/w/${ws}/${Fk}`)
      await waitFor(childOf(F, Fk), 20000)
      await waitSteady(chevron(F))
      await clickReady(chevron(F))
      const folded = await waitFor(`!(${childOf(F, Fk)})`, 5000)
      const failRenamed = `실패 새 이름 ${stamp}`
      await fetch(`${BASE}/api/workspaces/${ws}/pages/${F}`, { method: 'PATCH', headers: { ...authed, cookie: `nc_session=${mate.token}` }, body: JSON.stringify({ title: failRenamed }) })
      await waitFor(`(document.querySelector('${link(F)}')?.textContent ?? '').includes(${JSON.stringify(failRenamed)})`, 20000)
      await evaluate(`window.confirm = () => true`)
      await waitSteady(`${row(F)} [data-testid="sidebar-item-menu-open"]`)
      await clickReady(`${row(F)} [data-testid="sidebar-item-menu-open"]`)
      await waitFor(`!!document.querySelector('[data-testid="sidebar-menu-trash"]')`, 5000)
      await waitHydrated('[data-testid="sidebar-menu-trash"]', 5000)
      await clickReady('[data-testid="sidebar-menu-trash"]')
      const left = await waitFor(`location.pathname === '/w/${ws}' && !document.querySelector('${row(F)}')`, 15000)
      check('★ 접혀서 화면에 없는 하위를 보다가 그 조상을 휴지통으로 보내면 부모 자리로 간다', folded && left, JSON.stringify({ folded, at: await evaluate('location.pathname') }))

      // ⑩ 작은 워크스페이스는 가지 길을 한 번도 부르지 않는다
      const sp = await mkAt(smallOwner.ctx, `작은 윗 ${stamp}`)
      const sc = await mkAt(smallOwner.ctx, `작은 아랫 ${stamp}`, sp)
      await openFresh(`/w/${small}`, small)
      await waitSteady(`${row(sp)} > button[aria-expanded]`)
      await clickReady(`${row(sp)} > button[aria-expanded]`)
      const shown = await waitFor(childOf(sp, sc), 5000)
      await sleep(1000)
      check('★ 작은 워크스페이스는 tree/branches 를 한 번도 부르지 않는다', shown && (await asked()) === 0, String(await asked()))
    } finally {
      await send('Network.setBlockedURLs', { urls: [] }).catch(() => undefined)
      await send('Fetch.disable').catch(() => undefined)
      await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      await send('Network.setCookie', { name: 'nc_session', value: session, domain: 'localhost', path: '/', httpOnly: true })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}` })
      await waitFor(`location.pathname === '/w/${workspaceId}'`, 10000)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
