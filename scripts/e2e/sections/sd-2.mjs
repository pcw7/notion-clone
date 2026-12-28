import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, createUser, evaluate, joinAs, key, move, press, rect, release, sectionIf, sectionThrew, send, waitFor, waitSteady,
    workspaceId,
  } = e2e

  if (sectionIf('사이드바 끌어 놓기 — 앞 · 뒤 · 안 · Alt+↑↓ · 자손 위는 거부 (SD-2 · F-02-08)')) { try {
    // 사이드바 페이지 트리의 줄을 끌면 놓일 자리가 표시되고(앞 · 뒤는 가로선 · 안은 줄 강조) 놓으면 서버가 옮긴다 · Esc 는 취소 · 자기
    // 자손 위에는 놓을 수 없다(표시도 없고 아무 일도 없다) · Alt+↓ · Alt+↑ 는 형제 안에서 한 칸 · 초점은 그 줄에 남는다. 확인은 **서버 기준**
    // — 페이지를 다시 열어 서버가 그린 사이드바로 본다. 정본 [보강 SD-1]. 자기 데이터를 스스로 만든다(API) — 워크스페이스 직속 셋(A B C).
    const stamp = Date.now()
    const pageOf = async (title) => (await api('POST', '/pages', { title: `끌기 ${title} ${stamp}` })).body.page.id
    const [A, B, C] = [await pageOf('가'), await pageOf('나'), await pageOf('다')]
    const names = JSON.stringify({ [A]: 'A', [B]: 'B', [C]: 'C' })
    const ROW = (id) => `[data-tree-id="${id}"]`
    // 셋만 센다 — 화면(DOM)의 차례 · 줄이 몇 단 안에 있는가(자식이면 부모 줄의 li 안)
    const orderExpr = `[...document.querySelectorAll('[data-tree-id]')].map((e) => (${names})[e.dataset.treeId] ?? '').join('')`
    const childOfExpr = (parent, child) => `!!document.querySelector('${ROW(parent)}')?.closest('li')?.querySelector(':scope > ul ${ROW(child)}')`
    const order = () => evaluate(orderExpr)
    const noTrace = `!document.querySelector('[data-testid="tree-drop-line"]') && !document.querySelector('[data-tree-drop]') && !document.querySelector('[data-dragging="true"]')`
    const noConfirm = `!document.querySelector('[data-testid="tree-move-preview"]')`
    const here = () => evaluate(`location.pathname`)
    // 다시 열어 서버가 그린 사이드바 — 펼침은 이 브라우저가 기억한다(localStorage)
    const reopen = async () => {
      await send('Page.reload', {})
      return waitSteady(`${ROW(C)} a`)
    }
    const serverOrder = async () => (await reopen(), await order())
    const centerRow = (id) => evaluate(`document.querySelector('${ROW(id)}')?.scrollIntoView({ block: 'center' })`)
    const rowBox = (id) => rect(ROW(id))
    /** `fromId` 줄을 잡아 `toId` 줄의 세로 `frac`(0~1) 자리까지 끈다 — 손은 떼지 않는다. */
    const dragTo = async (fromId, toId, frac) => {
      await centerRow(toId)
      const from = await rowBox(fromId)
      const fx = from.x + 60
      const fy = from.y + from.h / 2
      await move(fx, fy)
      await sleep(300) // 줄에 올리면 끌기 처리를 미리 받는다(지연 로드)
      await press(fx, fy)
      const to = await rowBox(toId)
      const ty = to.y + to.h * frac
      for (let i = 1; i <= 10; i += 1) {
        await move(fx, fy + (ty - fy) * i / 10, true)
        await sleep(16)
      }
      return { fx, ty }
    }

    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${A}` })
    check('전제 — 워크스페이스 직속 셋(A B C) · 지금 페이지는 A', (await waitSteady(`${ROW(C)} a`)) && (await order()) === 'ABC', await order())

    // ① C 를 A 의 위쪽 가장자리로 — A 의 앞(가로선) · 놓으면 C A B · 끌기를 마친 놓기는 페이지를 열지 않는다
    const first = await dragTo(C, A, 0.1)
    const beforeLine = await waitFor(`document.querySelector('[data-testid="tree-drop-line"]')?.dataset.zone === 'before' && !!document.querySelector('${ROW(A)} [data-testid="tree-drop-line"]') && document.querySelector('${ROW(C)}')?.dataset.dragging === 'true'`, 3000)
    await release(first.fx, first.ty)
    const movedFront = await waitFor(`${orderExpr} === 'CAB'`, 10000)
    check('★ 끌어 A 의 앞에 놓으면 앞 가로선 → 놓으면 C A B · 끌기를 마친 놓기는 페이지를 열지 않는다 · 표시는 지워진다',
      beforeLine && movedFront && (await here()).endsWith(A) && (await evaluate(noTrace)) && (await evaluate(noConfirm)), JSON.stringify({ beforeLine, order: await order(), here: await here() }))
    check('★ 서버 기준 — 다시 열어도 C A B', (await serverOrder()) === 'CAB', await order())

    // ② B 를 C 의 가운데로 — C 의 안(줄 강조) · 놓으면 C 의 자식 · C 는 펼쳐진다
    const inside = await dragTo(B, C, 0.5)
    const insideMark = await waitFor(`document.querySelector('${ROW(C)}')?.dataset.treeDrop === 'inside' && !document.querySelector('[data-testid="tree-drop-line"]')`, 3000)
    await release(inside.fx, inside.ty)
    const nested = await waitFor(`${childOfExpr(C, B)}`, 10000)
    check('★ 가운데에 놓으면 안 — 줄 강조 → 놓으면 B 는 C 의 자식 · C 는 펼쳐진다', insideMark && nested, JSON.stringify({ insideMark, order: await order() }))
    await reopen()
    check('★ 서버 기준 — 다시 열어도 B 는 C 의 자식(C B A)', (await evaluate(childOfExpr(C, B))) && (await order()) === 'CBA', await order())

    // ③ 자기 자손 위 — C 를 자기 자식 B 의 앞 · 안 · 뒤에 놓으려 하면 표시도 없고 아무 일도 없다
    const zones = []
    for (const frac of [0.1, 0.5, 0.9]) {
      const drop = await dragTo(C, B, frac)
      await sleep(150)
      zones.push(await evaluate(`!document.querySelector('[data-testid="tree-drop-line"]') && !document.querySelector('[data-tree-drop]')`))
      await release(drop.fx, drop.ty)
      await sleep(300)
    }
    await sleep(500)
    check('★ 자기 자식 위에는 놓을 수 없다 — 표시가 없고 놓아도 아무 일도 없다(서버도 그대로)',
      zones.every(Boolean) && (await evaluate(noTrace)) && (await serverOrder()) === 'CBA' && (await evaluate(childOfExpr(C, B))), JSON.stringify({ zones, order: await order() }))

    // ④ Esc — 끌다가 취소하면 표시가 지워지고 놓아도 옮기지 않는다
    const esc = await dragTo(A, C, 0.1)
    const escLine = await waitFor(`!!document.querySelector('[data-testid="tree-drop-line"]')`, 3000)
    await key('Escape')
    const cleared = await waitFor(noTrace, 3000)
    await release(esc.fx, esc.ty)
    await sleep(500)
    check('Esc 는 끌기를 취소한다 — 표시가 지워지고 놓아도 옮기지 않는다(서버도 그대로)',
      escLine && cleared && (await serverOrder()) === 'CBA', JSON.stringify({ escLine, cleared, order: await order() }))

    // ⑤ Alt+↓ · Alt+↑ — C 는 A 의 앞 → 뒤 → 앞. 초점은 옮긴 줄에 남는다 · 페이지는 그대로
    await centerRow(C)
    await evaluate(`document.querySelector('${ROW(C)} a').focus()`)
    const focused = () => evaluate(`document.activeElement?.closest?.('[data-tree-id]')?.dataset.treeId === '${C}'`)
    await key('ArrowDown', 1)
    const down = await waitFor(`${orderExpr} === 'ACB'`, 10000)
    const downFocus = await focused()
    await key('ArrowUp', 1)
    const up = await waitFor(`${orderExpr} === 'CBA'`, 10000)
    const upFocus = await focused()
    check('★ Alt+↓ · Alt+↑ 로 형제 안에서 한 칸씩 — 초점은 옮긴 줄에 남는다 · 페이지는 그대로', down && up && downFocus && upFocus && (await here()).endsWith(A),
      JSON.stringify({ down, up, downFocus, upFocus, order: await order(), here: await here() }))
    await key('ArrowDown', 1)
    await waitFor(`${orderExpr} === 'ACB'`, 10000)
    check('★ 서버 기준 — 다시 열어도 A C B', (await serverOrder()) === 'ACB', await order())

    // 맨 아래에서 Alt+↓ 는 아무 일도 안 한다 — A C(B) 에서 자식 B 는 C 안의 유일한 자식이라 위 · 아래 모두 그대로
    await centerRow(B)
    await evaluate(`document.querySelector('${ROW(B)} a').focus()`)
    await key('ArrowDown', 1)
    await key('ArrowUp', 1)
    await sleep(600)
    check('형제가 없으면 Alt+↑ · Alt+↓ 는 아무 일도 안 한다(부모 바꾸기는 옮기기 고르개가 한다)',
      (await serverOrder()) === 'ACB' && (await evaluate(childOfExpr(C, B))), await order())

    // ⑥ 볼 수 있는 사람이 바뀌는 옮기기(7c-13) — 내 개인 페이지를 워크스페이스 최상위 A 의 앞으로: 확인이 선다(줄이 있다) → 취소하면 서버 그대로
    // → 다시 끌어 놓고 "옮기기" 하면 워크스페이스 섹션의 A 앞. 멤버가 있어야 "새로 보는 사람" 이 생긴다 — 하나 들인다.
    await joinAs(workspaceId, await createUser(`끌기 멤버 ${stamp}`), 'member')
    const P = (await api('POST', '/pages', { title: `끌기 개인 ${stamp}`, privateTop: true })).body.page.id
    const PRIVATE = '[data-testid="sidebar-private"]'
    const WORKSPACE = 'section[aria-label="워크스페이스 페이지"]'
    await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${A}` })
    await waitSteady(`${PRIVATE} ${ROW(P)} a`)
    // 목적지는 워크스페이스 섹션의 첫 줄 — 개인 섹션 바로 아래라 둘이 한 화면에 든다(자동 스크롤은 없다)
    const F = await evaluate(`document.querySelector('${WORKSPACE} [data-tree-id]')?.dataset.treeId`)
    await evaluate(`document.querySelector('${ROW(P)}')?.scrollIntoView({ block: 'center' })`)
    const toA = await dragTo(P, F, 0.1)
    await release(toA.fx, toA.ty)
    const asked = await waitFor(`!!document.querySelector('[data-testid="tree-move-preview"]') && document.activeElement?.dataset?.testid === 'tree-move-preview-confirm'`, 10000)
    const lines = await evaluate(`document.querySelectorAll('[data-testid="tree-move-preview"] li').length`)
    await evaluate(`document.querySelector('[data-testid="tree-move-preview-cancel"]')?.click()`)
    const closed = await waitFor(noConfirm, 5000)
    const backToLink = await evaluate(`document.activeElement?.closest?.('[data-tree-id]')?.dataset.treeId === '${P}'`)
    await reopen()
    check('★ 부모가 바뀌는 끌어 놓기는 확인이 선다 — 줄이 있다 · 열리면 "옮기기" 에 초점 · 취소하면 초점이 그 줄로 · 서버 기준 그대로(개인 섹션)',
      asked && lines > 0 && closed && backToLink && (await evaluate(`!!document.querySelector('${PRIVATE} ${ROW(P)}')`)),
      JSON.stringify({ asked, lines, closed, backToLink }))
    await evaluate(`document.querySelector('${ROW(P)}')?.scrollIntoView({ block: 'center' })`)
    const again = await dragTo(P, F, 0.1)
    await release(again.fx, again.ty)
    await waitFor(`!!document.querySelector('[data-testid="tree-move-preview"]')`, 10000)
    await evaluate(`document.querySelector('[data-testid="tree-move-preview-confirm"]')?.click()`)
    await waitFor(`!document.querySelector('${PRIVATE} ${ROW(P)}') && !!document.querySelector('${WORKSPACE} ${ROW(P)}')`, 10000)
    await reopen()
    check('★ 확인에서 "옮기기" 하면 옮겨진다 — 서버 기준 워크스페이스 섹션의 첫 줄 앞',
      await evaluate(`(() => { const ids = [...document.querySelectorAll('${WORKSPACE} [data-tree-id]')].map((e) => e.dataset.treeId); return !document.querySelector('${PRIVATE} ${ROW(P)}') && ids.indexOf('${P}') >= 0 && ids.indexOf('${P}') + 1 === ids.indexOf('${F}') })()`),
      await order())
  } catch (thrown) { await sectionThrew(thrown) } }
}
