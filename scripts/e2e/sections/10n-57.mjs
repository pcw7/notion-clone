import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, createUser, evaluate, joinAs, json, key, move, press, rect, release, sectionIf, sectionThrew, send, waitFor,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('즐겨찾기 순서 바꾸기 (10n-57 · F-07-16)')) { try {
    // 사이드바의 즐겨찾기 줄을 끌면 놓을 자리에 가로 줄이 서고, 놓으면 그 차례가 된다 · 끌기를 마친 놓기는 페이지를 열지 않는다 · Alt+↓ ·
    // Alt+↑ 로도 옮기고 초점은 옮긴 줄에 남는다 · 다시 열어도 그 차례다(서버) · 남의 즐겨찾기는 옮길 수 없다(404). 정본 즐겨찾기 [보강 10n-57].
    // 자기 데이터를 스스로 만든다(API) — 앞 절이 남긴 즐겨찾기가 있어도 이 절의 셋만 센다.
    const stamp = Date.now()
    const pageOf = async (title) => (await api('POST', '/pages', { title: `${title} ${stamp}` })).body.page.id
    const [ga, na, da] = [await pageOf('즐겨 가'), await pageOf('즐겨 나'), await pageOf('즐겨 다')]
    for (const id of [ga, na, da]) await api('POST', `/pages/${id}/favorite`)
    const names = JSON.stringify({ [ga]: '가', [na]: '나', [da]: '다' })
    const FAV = 'section[aria-label="즐겨찾기"]'
    const orderExpr = `[...document.querySelectorAll('${FAV} [data-nav-id]')].map((a) => (${names})[a.dataset.navId] ?? '').join('')`
    const order = () => evaluate(orderExpr)
    // 화면의 차례 + 보내기가 끝났다(목록의 aria-busy 가 내려갔다)
    const orderIs = (expected) => waitFor(`${orderExpr} === ${JSON.stringify(expected)} && !document.querySelector('${FAV} ul[aria-busy]')`, 10000)
    const rowBox = (id) => rect(`${FAV} [data-nav-id="${id}"]`)
    const here = () => evaluate(`location.pathname`)
    const focusedName = () => evaluate(`(${names})[document.activeElement?.dataset?.navId] ?? document.activeElement?.tagName ?? null`)

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${ga}` })
    check('전제 — 즐겨찾기 셋(가 나 다) · 지금 페이지는 가', (await orderIs('가나다')) && (await waitHydrated(`${FAV} [data-nav-id="${da}"]`)), await order())

    // 다를 잡아 가의 위쪽 가장자리 근처로 — 가운데(가)를 넘지 않은 자리 = 가의 앞
    const from = await rowBox(da)
    const to = await rowBox(ga)
    const fx = from.x + 20
    const fy = from.y + from.h / 2
    await move(fx, fy)
    await press(fx, fy)
    for (let i = 1; i <= 10; i += 1) {
      await move(fx, fy + ((to.y + 3) - fy) * i / 10, true)
      await sleep(16)
    }
    const line = await waitFor(`!!document.querySelector('[data-testid="nav-drop-line"]') && document.querySelector('${FAV} [data-nav-id="${da}"]')?.dataset.dragging === 'true'`, 3000)
    await release(fx, to.y + 3)
    check('★ 끄는 동안 놓일 자리에 가로 줄 — 놓으면 그 차례(다 가 나) · 끌기를 마친 놓기는 페이지를 열지 않는다',
      line && (await orderIs('다가나')) && (await here()).endsWith(ga) && !(await evaluate(`!!document.querySelector('[data-testid="nav-drop-line"]')`)),
      JSON.stringify({ line, order: await order(), here: await here() }))

    // 4px 를 넘게 끌었지만 같은 줄 위에서 놓았다 — 제자리라 보내지 않고, 그 놓기의 클릭은 나를 열지 않는다(클릭이 그 줄의 링크에 떨어진다)
    const nb = await rowBox(na)
    const ny = nb.y + nb.h / 2
    await move(fx, ny)
    await press(fx, ny)
    for (let i = 1; i <= 4; i += 1) {
      await move(fx, ny + 2 * i, true)
      await sleep(16)
    }
    await release(fx, ny + 8)
    await sleep(1000)
    check('★ 같은 줄 위에서 놓으면 제자리 — 끌기를 마친 놓기의 클릭은 그 페이지를 열지 않는다',
      (await orderIs('다가나')) && (await here()).endsWith(ga), JSON.stringify({ order: await order(), here: await here() }))

    // 키보드 — 가에서 Alt+↓(나의 뒤 = 맨 뒤) · 그다음 Alt+↑(나의 앞). 줄이 DOM 에서 옮겨지며 초점이 잠깐 빠져도 React 가 돌려준다
    await evaluate(`document.querySelector('${FAV} [data-nav-id="${ga}"]').focus()`)
    await key('ArrowDown', 1)
    const down = (await orderIs('다나가')) && (await focusedName()) === '가'
    await key('ArrowUp', 1)
    const up = (await orderIs('다가나')) && (await focusedName()) === '가'
    check('★ Alt+↓ · Alt+↑ 로 한 칸씩 — 초점은 옮긴 줄에 남는다 · 페이지는 그대로', down && up && (await here()).endsWith(ga),
      JSON.stringify({ down, up, order: await order(), focused: await focusedName(), here: await here() }))

    await send('Page.reload', {})
    check('다시 열어도 그 차례다 — 서버에 남았다', await orderIs('다가나'), await order())

    // 남의 즐겨찾기는 옮길 수 없다 — 다른 사람이 같은 페이지를 옮기려 하면 404(이 사람의 즐겨찾기가 아니다)
    const stranger = await joinAs(workspaceId, await createUser(`즐겨 남 ${stamp}`), 'member')
    const strangerMove = await fetch(`${BASE}/api/workspaces/${workspaceId}/pages/${na}/favorite`, { method: 'PATCH', headers: { ...json, cookie: `nc_session=${stranger.token}` }, body: JSON.stringify({ before: null }) })
    check('남의 즐겨찾기는 옮길 수 없다 — 404', strangerMove.status === 404, String(strangerMove.status))
  } catch (thrown) { await sectionThrew(thrown) } }
}
