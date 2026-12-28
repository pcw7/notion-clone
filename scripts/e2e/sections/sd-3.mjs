import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { authed, BASE, check, evaluate, move, press, rect, release, sectionIf, sectionThrew, send, waitFor, waitSteady } = e2e

  if (sectionIf('사이드바 끌기의 가장자리 자동 스크롤 (SD-3 · F-02-08)')) { try {
    // 사이드바가 넘칠 만큼 페이지가 많으면 화면 밖 줄로는 못 놓는다 — 끄는 동안 포인터를 가장자리에 멈춰 두면 저절로 스크롤된다(포인터 이벤트로 끌기
    // 때문에 브라우저 DnD 의 자동 스크롤이 없다). ① 아래 가장자리에서 굴러 처음에 화면 밖이던 맨 아래 줄 뒤에 놓는다 · 놓은 뒤에는 더 굴지 않는다
    // ② 위 가장자리로 거꾸로 ③ 접힌 페이지 위에 머물면 펼쳐지고 그 자식 안에 놓는다. 새 워크스페이스에 만든다(공용 워크스페이스에 40개를 쌓지 않는다).
    const stamp = Date.now()
    const wsX = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `SD-3 ${stamp}` }) })).json()).workspaceId
    const api = async (method, path, body) => {
      const r = await fetch(`${BASE}/api/workspaces/${wsX}${path}`, { method, headers: authed, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    const H = (await api('POST', '/pages', { title: `스크롤 머리 ${stamp}` })).body.page.id
    const HC = (await api('POST', '/pages', { parentPageId: H, title: `스크롤 자식 ${stamp}` })).body.page.id
    const P = [null]
    for (let i = 1; i <= 39; i += 1) P.push((await api('POST', '/pages', { title: `스크롤 ${i} ${stamp}` })).body.page.id)
    const MINE = new Set([H, HC, ...P.slice(1)])
    const mineOrder = () => evaluate(`[...document.querySelectorAll('[data-tree-id]')].map((e) => e.dataset.treeId).filter((id) => ${JSON.stringify([...MINE])}.includes(id))`)
    const ROW = (id) => `[data-tree-id="${id}"]`
    const BOX = '[data-testid="sidebar-scroll"]'
    const scrollTop = () => evaluate(`document.querySelector('${BOX}').scrollTop`)
    const setScroll = (v) => evaluate(`(() => { const b = document.querySelector('${BOX}'); b.scrollTop = ${v === 'end' ? 'b.scrollHeight' : v}; return b.scrollTop })()`)
    const reopen = async (path) => {
      await send('Page.navigate', { url: `${BASE}/w/${wsX}/${path}` })
      return waitSteady(`${ROW(P[39])} a`)
    }
    const steps = async (x, y0, y1) => {
      for (let i = 1; i <= 8; i += 1) {
        await move(x, y0 + (y1 - y0) * i / 8, true)
        await sleep(16)
      }
    }
    /** 스크롤이 멈출 때까지(300ms 동안 그대로) 기다린다 — 끝에 닿았다는 뜻 */
    const settle = async () => {
      let last = -1
      let same = 0
      for (let i = 0; i < 100 && same < 6; i += 1) {
        const now = await scrollTop()
        same = now === last ? same + 1 : 0
        last = now
        await sleep(50)
      }
      return last
    }
    try {
      await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 600, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: `${BASE}/w/${wsX}/${P[1]}` })
      check('전제 — 낮은 창 · 사이드바가 넘친다', (await waitSteady(`${ROW(P[39])} a`)) && (await evaluate(`(() => { const b = document.querySelector('${BOX}'); return b.scrollHeight > b.clientHeight + 200 })()`)), await scrollTop())

      // ① 맨 위 줄 P1 을 잡아 아래 가장자리에 멈춰 둔다 — 저절로 굴러 내려가 처음에 화면 밖이던 P39 에 닿는다
      await setScroll(0)
      check('전제 — 처음에는 맨 아래 줄 P39 가 화면 밖', await evaluate(`document.querySelector('${ROW(P[39])}').getBoundingClientRect().top > innerHeight`))
      const box = await rect(BOX)
      const fromRow = await rect(ROW(P[1]))
      const fx = fromRow.x + 60
      await move(fx, fromRow.y + fromRow.h / 2)
      await sleep(300)
      await press(fx, fromRow.y + fromRow.h / 2)
      await steps(fx, fromRow.y + fromRow.h / 2, box.y + box.h - 3)
      const grew = await waitFor(`document.querySelector('${BOX}').scrollTop > 150`, 5000)
      const endTop = await settle()
      const atEnd = await evaluate(`(() => { const b = document.querySelector('${BOX}'); return b.scrollTop + b.clientHeight >= b.scrollHeight - 2 })()`)
      check('★ 아래 가장자리에 포인터를 멈춰 두면 사이드바가 저절로 스크롤된다 · 끝에 닿으면 멈춘다', grew && atEnd && endTop > 150, JSON.stringify({ grew, atEnd, endTop }))
      // 포인터를 움직이지 않았어도 굴린 만큼 놓을 자리가 따라온다 — 가이드는 지금 포인터 아래(화면 안) 줄에 있거나, 끝까지 굴러 포인터 아래가
      // 줄 없는 여백이면 없다('none'). 다시 판정하지 않으면 굴리기 전에 포인터 아래였던 줄(이제 화면 위로 밀려난 줄)에 남는다('out').
      const lineWhere = await evaluate(`(() => { const row = document.querySelector('[data-testid="tree-drop-line"]')?.closest('[data-tree-id]'); if (!row) return 'none'; const r = row.getBoundingClientRect(); const b = document.querySelector('${BOX}').getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom ? 'in' : 'out ' + Math.round(r.top) + ' / ' + Math.round(b.top) })()`)
      check('★ 포인터를 움직이지 않아도 굴린 만큼 놓을 자리가 따라온다 — 가이드가 굴리기 전 줄(화면 밖)에 남지 않는다', lineWhere === 'in' || lineWhere === 'none', String(lineWhere))
      const last = await rect(ROW(P[39]))
      const toY = last.y + last.h * 0.9
      const lineAfter = await (async () => { await steps(fx, box.y + box.h - 3, toY); return waitFor(`document.querySelector('${ROW(P[39])} [data-testid="tree-drop-line"]')?.dataset.zone === 'after'`, 3000) })()
      await release(fx, toY)
      const movedEnd = await waitFor(`(() => { const ids = [...document.querySelectorAll('[data-tree-id]')].map((e) => e.dataset.treeId); return ids[ids.length - 1] === '${P[1]}' })()`, 10000)
      const afterRelease = await scrollTop()
      await sleep(1000)
      check('★ 굴러 내려가 화면 밖이던 줄 뒤에 놓으면 옮겨진다 · 놓은 뒤에는 더 굴지 않는다(1초 동안 scrollTop 그대로)',
        lineAfter && movedEnd && (await scrollTop()) === afterRelease, JSON.stringify({ lineAfter, movedEnd, afterRelease, now: await scrollTop() }))
      await reopen(P[2])
      const serverEnd = await mineOrder()
      check('★ 서버 기준 — P1 이 맨 끝(P39 다음)', serverEnd[serverEnd.length - 1] === P[1] && serverEnd[serverEnd.length - 2] === P[39], JSON.stringify(serverEnd.slice(-3)))

      // ② 거꾸로 — 맨 아래의 P1 을 잡아 위 가장자리에 멈춰 둔다 → 맨 위(H)까지 굴러 H 의 앞에 놓는다
      await setScroll('end')
      await evaluate(`document.querySelector('${ROW(P[1])}').scrollIntoView({ block: 'center' })`)
      const startTop = await scrollTop()
      const box2 = await rect(BOX)
      const row1 = await rect(ROW(P[1]))
      await move(fx, row1.y + row1.h / 2)
      await sleep(300)
      await press(fx, row1.y + row1.h / 2)
      await steps(fx, row1.y + row1.h / 2, box2.y + 3)
      const shrank = await waitFor(`document.querySelector('${BOX}').scrollTop < ${startTop} - 150`, 5000)
      const topEnd = await settle()
      const rowH = await rect(ROW(H))
      const hY = rowH.y + rowH.h * 0.1
      await steps(fx, box2.y + 3, hY)
      const lineBefore = await waitFor(`document.querySelector('${ROW(H)} [data-testid="tree-drop-line"]')?.dataset.zone === 'before'`, 3000)
      await release(fx, hY)
      await waitFor(`(() => { const ids = [...document.querySelectorAll('[data-tree-id]')].map((e) => e.dataset.treeId); return ids[0] === '${P[1]}' })()`, 10000)
      await reopen(P[2])
      const serverFront = await mineOrder()
      check('★ 위 가장자리로도 굴러 올라가 맨 위 줄의 앞에 놓으면 옮겨진다 — 서버 기준 P1 H …',
        shrank && topEnd === 0 && lineBefore && serverFront[0] === P[1] && serverFront[1] === H, JSON.stringify({ shrank, topEnd, lineBefore, head: serverFront.slice(0, 3) }))

      // ③ 접힌 페이지(H — 자식 있음) 위에 머물면 700ms 뒤 펼쳐지고, 그 자식 안에 놓을 수 있다
      await setScroll(0)
      const hasKid = await evaluate(`document.querySelector('${ROW(H)}')?.dataset.treeHasChildren === 'true' && !document.querySelector('${ROW(HC)}')`)
      const row2 = await rect(ROW(P[2]))
      await move(fx, row2.y + row2.h / 2)
      await sleep(300)
      await press(fx, row2.y + row2.h / 2)
      const hRow = await rect(ROW(H))
      await steps(fx, row2.y + row2.h / 2, hRow.y + hRow.h / 2)
      await sleep(300)
      const notYet = await evaluate(`!document.querySelector('${ROW(HC)}')`)
      await sleep(600)
      const opened = await waitFor(`!!document.querySelector('${ROW(HC)}')`, 3000)
      const kid = await rect(ROW(HC))
      await steps(fx, hRow.y + hRow.h / 2, kid.y + kid.h / 2)
      const inside = await waitFor(`document.querySelector('${ROW(HC)}')?.dataset.treeDrop === 'inside'`, 3000)
      await release(fx, kid.y + kid.h / 2)
      await waitFor(`!!document.querySelector('${ROW(HC)}')?.closest('li')?.querySelector(':scope > ul ${ROW(P[2])}')`, 10000)
      await reopen(P[3])
      check('★ 접힌 페이지 위에 700ms 넘게 머물면 펼쳐져 자식 줄이 보이고 · 그 자식 안에 놓을 수 있다(서버 기준 P2 는 자식의 자식)',
        hasKid && notYet && opened && inside && (await evaluate(`!!document.querySelector('${ROW(HC)}')?.closest('li')?.querySelector(':scope > ul ${ROW(P[2])}')`)),
        JSON.stringify({ hasKid, notYet, opened, inside }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => {})
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
