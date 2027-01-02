import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, caretAtEnd, check, clickSelector, createUser, evaluate, joinAs, key, makePage, readBody, saveBody,
    sectionIf, sectionThrew, send, session, setDark, snap, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('사이드바의 페이지 링크 (LB-2 · F-02-13)')) { try {
    // 정본 §3.4 [보강 LB-2]. 본문에 링크를 넣으면 새로고침 없이 사이드바에 서고 → 누르면 열리고 → 이름을 따라오고 → 끌어도 아무 일 없고 →
    // 블록을 지우면 사라지고 → 볼 수 없는 동료의 화면에는 없다. 스스로 데이터를 만든다.
    const stamp = Date.now() % 1000000
    const targetName = `사이드 링크 대상 ${stamp}`
    const openName = `사이드 링크 둘째 ${stamp}`
    const renamed = `사이드 링크 새 이름 ${stamp}`
    const parent = await makePage(`사이드 링크 목차 ${stamp}`)
    const target = await makePage(targetName)
    const open2 = await makePage(openName)
    const sub = async (title, parentPageId) => (await api('POST', '/pages', { title, parentPageId })).body.page.id
    const first = await sub(`목차 첫째 ${stamp}`, parent)
    const second = await sub(`목차 둘째 ${stamp}`, parent)
    const line = randomUUID()
    const blank = { id: line, type: 'paragraph', title: [], properties: {}, format: {}, children: [] }
    const refs = (await readBody(parent)).doc.blocks.filter((b) => b.type === 'page')
    await saveBody(parent, { blocks: [refs[0], blank, refs[1]] })

    const NAV = 'nav[aria-label="페이지 트리"]'
    const row = (id) => `${NAV} [data-tree-id="${id}"]`
    const TREE_LINK = `${NAV} [data-testid="tree-link"]`
    const linkTo = (id) => `${TREE_LINK}[href$="/${id}"]`
    const PICKER = '[data-testid="link-page-picker"]'
    const LINE = '.blk-editor .blk-link-to-page'
    const under = (id) => evaluate(`(() => {
        const li = document.querySelector('${row(id)}')?.parentElement
        return JSON.stringify([...(li?.querySelectorAll(':scope > ul > li') ?? [])].map((child) => {
          const a = child.querySelector(':scope > div a')
          return (a.dataset.testid === 'tree-link' ? 'L:' : '') + a.getAttribute('href').split('/').pop()
        }))
      })()`)
    const underIs = (id, expected) => waitFor(`(() => {
        const li = document.querySelector('${row(id)}')?.parentElement
        const got = [...(li?.querySelectorAll(':scope > ul > li') ?? [])].map((child) => {
          const a = child.querySelector(':scope > div a')
          return (a.dataset.testid === 'tree-link' ? 'L:' : '') + a.getAttribute('href').split('/').pop()
        })
        return JSON.stringify(got) === ${JSON.stringify(JSON.stringify(expected))}
      })()`, 20000)
    const editorReady = async () => {
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 20000)
      await waitHydrated('[data-testid="suggestion-mode-toggle"]', 20000)
    }
    const open = async (page) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await editorReady()
      await waitHydrated(row(parent), 20000)
    }
    const expand = async (id) => {
      const chevron = `${row(id)} button[aria-expanded]`
      await waitFor(`!!document.querySelector('${chevron}')`, 15000)
      if ((await evaluate(`document.querySelector('${chevron}').getAttribute('aria-expanded')`)) !== 'true') await clickSelector(chevron)
    }

    await open(parent)
    await expand(parent)
    check('전제: 넣기 전에는 하위 둘뿐 · 링크 줄이 없다', (await underIs(parent, [first, second])) && (await evaluate(`!document.querySelector('${linkTo(target)}')`)), await under(parent))
    await evaluate(`window.__lb2Mark = '${stamp}'`)

    // ① /link 로 넣는다 — 하위 페이지 둘 사이
    await caretAtEnd(line)
    for (const ch of '/linktopage') await typeText(ch)
    await waitFor(`!!document.querySelector('[role="listbox"] [role="option"]')`, 5000)
    await key('Enter')
    await waitFor(`!!document.querySelector('${PICKER}')`, 8000)
    for (const ch of targetName) await typeText(ch)
    const option = `[data-testid="link-page-picker-option"][data-page-id="${target}"]`
    await waitFor(`!!document.querySelector('${option}') && document.querySelector('${PICKER} [role="listbox"]').getAttribute('aria-busy') !== 'true'`, 10000)
    await clickSelector(option)
    check('★ 본문에 링크를 넣으면 새로고침 없이 사이드바에 선다',
      (await waitFor(`!!document.querySelector('${linkTo(target)}')`, 20000)) && (await evaluate(`window.__lb2Mark === '${stamp}'`)), await under(parent))
    check('★ 본문 차례 그대로 — 두 하위 페이지 사이에 선다', await underIs(parent, [first, `L:${target}`, second]), await under(parent))
    const shape = JSON.parse(await evaluate(`(() => {
        const a = document.querySelector('${linkTo(target)}')
        const li = a.closest('li')
        return JSON.stringify({ label: a.getAttribute('aria-label'), text: a.textContent, current: a.getAttribute('aria-current'),
          drag: !!li.querySelector('[data-tree-id]'), buttons: li.querySelectorAll('button').length, height: li.firstElementChild.getBoundingClientRect().height })
      })()`))
    check('★ 접근성 이름에 "링크" · 아이콘의 ↗ · 지금 페이지 표시 없음', shape.label === `${targetName} — 링크` && shape.text.includes('↗') && shape.current === null, JSON.stringify(shape))
    check('★ 잎이다 — 펼치기 · + · ··· 단추가 없고 놓을 자리(data-tree-id)가 아니다 · 높이는 하위 페이지 줄과 같다',
      shape.buttons === 0 && !shape.drag && shape.height === 30, JSON.stringify(shape))
    await snap('lb2-light.png')

    // ② 누르면 대상이 열린다 — 지금 페이지 표시는 원래 자리의 줄
    await clickSelector(linkTo(target))
    check('★ 누르면 대상이 열린다', await waitFor(`location.pathname === '/w/${workspaceId}/${target}'`, 10000), await evaluate('location.pathname'))
    await editorReady()
    check('★ aria-current 는 원래 자리의 줄만',
      await waitFor(`document.querySelector('${row(target)} a[aria-current="page"]') !== null && !document.querySelector('${linkTo(target)}')?.hasAttribute('aria-current')`, 10000))

    // ③ 이름 따라오기(다른 사람의 쓰기)
    await api('PATCH', `/pages/${target}`, { title: renamed })
    check('★ 대상 이름을 바꾸면 링크 줄이 따라온다',
      await waitFor(`document.querySelector('${linkTo(target)}')?.getAttribute('aria-label') === ${JSON.stringify(`${renamed} — 링크`)}`, 20000),
      await evaluate(`document.querySelector('${linkTo(target)}')?.getAttribute('aria-label') ?? '(없음)'`))

    // ④ 끌어도 아무 일 없다
    await open(parent)
    await expand(parent)
    await waitHydrated(linkTo(target), 15000)
    const hrefs = () => evaluate(`JSON.stringify([...document.querySelectorAll('${NAV} [data-tree-id]')].map((e) => e.dataset.treeId))`)
    const before = { tree: await hrefs(), under: await under(parent) }
    const centerOf = (selector) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    const from = await centerOf(linkTo(target))
    const to = await evaluate(`(() => { const r = document.querySelector('${row(open2)}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y })
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 })
    for (let i = 1; i <= 8; i += 1) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8, button: 'left', buttons: 1 })
      await sleep(40)
    }
    const midway = await evaluate(`!!document.querySelector('[data-testid="tree-drop-line"], [data-tree-drop], [data-dragging]')`)
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 })
    await sleep(800)
    const after = { tree: await hrefs(), under: await under(parent) }
    check('★ 링크 줄은 끌리지 않는다 — 놓을 표시도 없고 트리 · 주소가 그대로다',
      !midway && after.tree === before.tree && after.under === before.under && (await evaluate('location.pathname')) === `/w/${workspaceId}/${parent}`,
      JSON.stringify({ midway, before, after }))

    // ⑤ 키보드 — Tab 으로 닿고 Enter 로 열린다
    await evaluate(`document.querySelector('${row(first)} a').focus()`)
    let reached = false
    for (let i = 0; i < 5 && !reached; i += 1) {
      await key('Tab')
      reached = await evaluate(`document.activeElement === document.querySelector('${linkTo(target)}')`)
    }
    check('★ Tab 으로 링크 줄에 닿는다', reached, await evaluate(`document.activeElement?.outerHTML.slice(0, 120) ?? ''`))
    await key('Enter')
    check('★ Enter 로 열린다', await waitFor(`location.pathname === '/w/${workspaceId}/${target}'`, 10000), await evaluate('location.pathname'))

    // ⑥ 링크만 있는 페이지도 펼칠 수 있다
    const only = await makePage(`링크만 둔 곳 ${stamp}`)
    await saveBody(only, { blocks: [{ id: randomUUID(), type: 'link_to_page', title: [], properties: { page_id: open2 }, format: {}, children: [] }] })
    await open(parent)
    await expand(only)
    check('★ 하위 페이지가 없어도 링크가 있으면 펼침 단추가 서고 링크가 보인다', await underIs(only, [`L:${open2}`]), await under(only))
    await clickSelector(`${row(only)} button[aria-expanded]`)
    check('★ 접으면 링크 줄이 숨는다', await waitFor(`!document.querySelector('${linkTo(open2)}')`, 5000))
    await expand(only)

    // ⑦ 볼 수 없는 동료 — 대상의 상속을 끊고 워크스페이스 전원의 것을 거둔다
    const access = (body) => api('POST', `/pages/${target}/access`, body)
    await access({ action: 'restrict' })
    await access({ action: 'grant', principal: { type: 'user', id: e2e.ctx.userId }, level: 'full_access' })
    await access({ action: 'revoke', principal: { type: 'workspace_everyone' } })
    const mate = await joinAs(workspaceId, await createUser(`사이드 링크를 못 보는 멤버 ${stamp}`), 'member')
    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${parent}` })
      await editorReady()
      await waitHydrated(row(parent), 20000)
      await expand(parent)
      const shown = await underIs(parent, [first, second])
      check('★ 볼 수 없는 대상은 동료의 사이드바에 줄 자체가 없다', shown, await under(parent))
      check('★ 대상의 이름은 동료의 사이드바 어디에도 없다', await evaluate(`!document.querySelector('${NAV}').outerHTML.includes(${JSON.stringify(renamed)})`))
    } finally {
      await browseAs(session)
    }

    // ⑧ 블록을 지우면 사라진다
    await open(parent)
    await expand(parent)
    check('전제: 주인에게는 아직 선다', await underIs(parent, [first, `L:${target}`, second]), await under(parent))
    await setDark(true)
    await snap('lb2-dark.png')
    await setDark(false)
    const at = await evaluate(`(() => { const e = document.querySelector('${LINE}'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + 40, y: r.y + r.height / 2 } })()`)
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y })
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x + 3, y: at.y + 1 })
    await waitFor(`!!document.querySelector('.blk-gutter-grip')`, 5000)
    await clickSelector('.blk-gutter-grip')
    const remove = `[...document.querySelectorAll('[role="menu"][aria-label="블록 메뉴"] [role="menuitem"]')].find((e) => e.textContent.trim().startsWith('삭제'))`
    await waitFor(`!!(${remove})`, 6000)
    await evaluate(`${remove}?.click()`)
    check('★ 본문에서 블록을 지우면 사이드바에서도 사라진다',
      (await waitFor(`!document.querySelector('${linkTo(target)}')`, 20000)) && (await underIs(parent, [first, second])), await under(parent))

    // ⑨ 좁은 화면
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${only}` })
      await editorReady()
      await waitHydrated('[data-testid="sidebar-drawer-toggle"]', 20000)
      await clickSelector('[data-testid="sidebar-drawer-toggle"]')
      await expand(only)
      check('★ 375px — 링크 줄이 화면 안에 선다',
        await waitFor(`(() => { const a = document.querySelector('${linkTo(open2)}'); if (!a) return false; a.scrollIntoView({ block: 'center' }); const r = a.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= 375 })()`, 10000))
      await sleep(400)
      await snap('lb2-375.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
