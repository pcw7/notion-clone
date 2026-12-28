import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, click, clickSelector, ctx, evaluate, key, MOD, openTab, readBody, saveBody, sectionIf, sectionThrew, send, SHIFT,
    snap, textRun, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('블록을 페이지로 바꾸기 (MV-2 · F-01-06)')) { try {
    // 블록 메뉴 → 변환 → 페이지. 토글 하나(제목 · 자식 · 자리) · 여러 개 · 알림의 열기 · 사이드바 · 둘째 탭 · 꺼진 까닭 · 거절 · 키보드만 · 390px.
    // 사진은 E2E_PHOTOS 폴더가 주어졌을 때만. 자기 데이터를 만든다.
    const stamp = Date.now()
    const block = (type, title, children = [], extra = {}) => ({ id: randomUUID(), type, title, properties: {}, format: {}, children, ...extra })
    const para = (text, children = []) => block('paragraph', [textRun(text)], children)
    const toggleTitle = `빼낼 토글 ${stamp}`
    const grand = para('손주 줄')
    const child = block('toggle', [textRun('아이 토글')], [grand])
    const toggle = block('toggle', [textRun(toggleTitle)], [child])
    const first = para('여러 첫째')
    const second = para('여러 둘째')
    const third = para('여러 셋째')
    const rule = block('divider', [])
    // 런 하나는 2,000자까지라 서식이 다른 두 런으로 2,001자 — 서버가 거절한다
    const long = block('paragraph', [textRun('가'.repeat(2000)), { ...textRun('나'), annotations: { ...textRun('').annotations, bold: true } }])
    const keyed = para('키보드로 바꿀 줄')
    const narrow = para('좁은 화면에서 바꿀 줄')
    const tail = para('끝 줄')
    const source = (await api('POST', '/pages', { title: `바꾸기 원본 ${stamp}` })).body.page.id
    await saveBody(source, { blocks: [toggle, first, second, third, rule, long, keyed, narrow, tail] })

    const MENU = '[role="menu"][aria-label="블록 메뉴"]'
    const SUB = `${MENU} [role="menu"][aria-label="변환"]`
    const NOTICE = '[data-testid="turn-into-page-notice"]'
    const row = (id) => `.blk-editor [data-block-id="${id}"]`
    const idsOf = async (id) => (await readBody(id)).doc.blocks.map((b) => b.id)
    const { getPage } = await import(new URL('../../../src/lib/block/page.ts', import.meta.url).href)
    const titleOf = async (id) => (await getPage(ctx, id))?.plainTitle
    const open = async (page, at) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('${row(at)}')`, 15000)
      await waitHydrated('[aria-label="페이지 제목"]')
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'`, 10000)
    }
    const openMenu = async (id, extend = 0) => {
      await evaluate(`document.querySelector('${row(id)}')?.scrollIntoView({ block: 'center' })`)
      // 긴 블록(2,001자)은 가운데로 굴리면 첫 줄이 화면 위로 나간다 — 그때는 화면 가운데를 누른다
      const at = await evaluate(`(() => { const r = document.querySelector('${row(id)} > .blk, ${row(id)} .blk').getBoundingClientRect(); return { x: r.x + 30, y: r.y >= 80 ? r.y + Math.min(r.height / 2, 14) : innerHeight / 2 } })()`)
      await click(at.x, at.y)
      await sleep(120)
      await key('Escape')
      await sleep(80)
      for (let i = 0; i < extend; i += 1) await key('ArrowDown', SHIFT)
      await sleep(80)
      await key('/', MOD)
      return waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement)`, 4000)
    }
    const PAGE_ITEM = `[...document.querySelectorAll('${SUB} button')].find((e) => e.textContent.startsWith('페이지'))`
    const TURN_ITEM = `[...document.querySelectorAll('${MENU} > .blk-menu-row > .blk-menu-item')].find((e) => e.textContent.startsWith('변환'))`
    const center = (expr) => evaluate(`(() => { const e = ${expr}; if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    const openSub = async (id, extend = 0) => {
      if (!(await openMenu(id, extend))) return false
      const at = await center(TURN_ITEM)
      if (at === null) return false
      await click(at.x, at.y)
      return waitFor(`!!(${PAGE_ITEM})`, 4000)
    }
    const pickPage = async () => {
      const at = await center(PAGE_ITEM)
      if (at === null) return false
      await click(at.x, at.y)
      return waitFor(`!!document.querySelector('${NOTICE}')`, 15000)
    }
    const noticeText = () => evaluate(`document.querySelector('${NOTICE}')?.textContent ?? '(없음)'`)
    const closeNotice = () => clickSelector(`${NOTICE} [aria-label="알림 닫기"]`)
    const inEditor = () => waitFor(`!!document.activeElement?.closest('.blk-editor')`, 5000)
    const focusNow = async () => String(await evaluate(`document.activeElement?.outerHTML.slice(0, 160)`))

    try {
      await open(source, toggle.id)
      const other = await openTab(`${BASE}/w/${workspaceId}/${source}`)
      check('전제 — 둘째 탭이 같은 페이지를 연다', await other.waitFor(`!!document.querySelector('${row(toggle.id)}')`, 20000))
      await send('Page.bringToFront')

      // ① 토글 하나
      check('전제 — 변환 하위 메뉴가 열린다', await openSub(toggle.id))
      check('★ 하위 메뉴의 맨 끝에 구분선 뒤 "페이지"가 켜져 선다 · 되돌릴 수 없다고 알린다',
        await evaluate(`(() => { const e = ${PAGE_ITEM}; const all = [...document.querySelectorAll('${SUB} button')]; return all.at(-1) === e && e.getAttribute('aria-disabled') !== 'true' && e.textContent.includes('실행 취소로 돌아가지 않습니다') && e.previousElementSibling?.getAttribute('role') === 'separator' })()`),
        String(await evaluate(`(${PAGE_ITEM})?.outerHTML ?? '(없음)'`)))
      await evaluate(`(${PAGE_ITEM})?.scrollIntoView({ block: 'nearest' })`) // 긴 하위 메뉴 — 사진에 끝이 보이게
      await snap('mv2-submenu.png')
      check('★ 누르면 알림 — 이름 · 열기', await pickPage() && (await noticeText()).includes(`‘${toggleTitle}’ 페이지로 바꿨습니다`) && await evaluate(`!!document.querySelector('${NOTICE} [data-testid="turn-into-page-open"]')`), await noticeText())
      check('★ 포커스는 본문으로', await inEditor(), await focusNow())
      // 바뀐 블록이 사라져도 화면이 본문 끝으로 튀지 않는다 — 새 페이지의 줄이 골라지고 보인다
      check('★ 새 페이지의 줄이 골라지고 화면 안에 있다', await waitFor(`(() => { const e = document.querySelector('.blk-editor .ProseMirror-selectednode'); const r = e?.getBoundingClientRect(); return !!r && !!e.textContent.includes(${JSON.stringify(toggleTitle)}) && r.top >= 44 && r.bottom <= innerHeight })()`, 10000),
        String(await evaluate(`document.querySelector('.blk-editor .ProseMirror-selectednode')?.outerHTML.slice(0, 200) ?? '(없음)'`)))
      const after = await idsOf(source)
      const made = after[0]
      check('★ 토글 자리에 하위 페이지가 선다', made !== toggle.id && after[1] === first.id && !after.includes(toggle.id), JSON.stringify(after))
      check('★ 글은 제목이 된다', await titleOf(made) === toggleTitle, String(await titleOf(made)))
      const inner = (await readBody(made)).doc.blocks
      check('★ 자식은 새 페이지의 본문(id 그대로)', inner.length === 1 && inner[0].id === child.id && inner[0].children?.[0]?.id === grand.id, JSON.stringify(inner.map((b) => b.id)))
      check('★ 화면에 하위 페이지 줄이 제목으로 선다', await waitFor(`(document.querySelector('${row(made)}')?.textContent ?? '').includes(${JSON.stringify(toggleTitle)})`, 10000),
        String(await evaluate(`document.querySelector('${row(made)}')?.textContent ?? '(없음)'`)))
      await snap('mv2-notice.png')
      check('★ 둘째 탭에 곧바로', await other.waitFor(`!!document.querySelector('${row(made)}') && !document.querySelector('${row(toggle.id)}')`, 20000))
      const OPEN_SOURCE = `[data-tree-id="${source}"] button[aria-label="펼치기"]`
      if (await waitFor(`!!document.querySelector('${OPEN_SOURCE}') || !!document.querySelector('[data-tree-id="${made}"]')`, 10000)) {
        await evaluate(`document.querySelector('${OPEN_SOURCE}')?.click()`)
      }
      check('★ 사이드바의 트리에 선다', await waitFor(`(document.querySelector('[data-tree-id="${made}"]')?.textContent ?? '').includes(${JSON.stringify(toggleTitle)})`, 10000),
        String(await evaluate(`document.querySelector('[data-tree-id="${source}"]')?.outerHTML.slice(0, 300) ?? '(원본 줄 없음)'`)))

      // ② 알림의 열기
      await clickSelector(`${NOTICE} [data-testid="turn-into-page-open"]`)
      check('★ "열기" — 새 페이지로 간다', await waitFor(`location.pathname.endsWith('/${made}') && !!document.querySelector('${row(child.id)}')`, 15000), String(await evaluate('location.href')))

      // ③ 여러 개
      await open(source, first.id)
      check('전제 — 셋을 고른다', await openSub(first.id, 2))
      check('★ 여러 개 — 개수를 말하고 열기는 없다', await pickPage() && (await noticeText()).includes('3개를 페이지로 바꿨습니다') && await evaluate(`!document.querySelector('${NOTICE} [data-testid="turn-into-page-open"]')`), await noticeText())
      const many = await idsOf(source)
      const titles = await Promise.all(many.slice(1, 4).map(titleOf))
      check('★ 문서 순서대로 하나씩 페이지가 된다', titles.join() === '여러 첫째,여러 둘째,여러 셋째' && ![first.id, second.id, third.id].some((id) => many.includes(id)), JSON.stringify(titles))
      await closeNotice()
      check('알림을 닫으면 포커스는 본문으로', await inEditor(), await focusNow())

      // ④ 꺼진 항목의 까닭 — 글 없는 블록 · 제안 모드
      check('전제 — 구분선의 변환', await openSub(rule.id))
      const offWith = (why) => evaluate(`(${PAGE_ITEM})?.getAttribute('aria-disabled') === 'true' && (${PAGE_ITEM}).textContent.includes('${why}')`)
      check('★ 글 없는 블록 — 꺼져 있고 까닭을 말한다', await offWith('글이 없는 블록은 페이지로 바꿀 수 없습니다'), String(await evaluate(`(${PAGE_ITEM})?.outerHTML`)))
      await evaluate(`(${PAGE_ITEM})?.scrollIntoView({ block: 'nearest' })`)
      await snap('mv2-disabled.png')
      await key('Escape')
      await key('Escape')
      const PILL = '[data-testid="suggestion-mode-pill"]'
      let suggesting = false
      for (let i = 0; i < 4 && !suggesting; i += 1) {
        await clickSelector('[data-testid="suggestion-mode-toggle"]')
        suggesting = await waitFor(`!!document.querySelector('${PILL}')`, 2000)
      }
      check('★ 제안 모드에서는 꺼져 있고 까닭을 말한다', suggesting && await openSub(keyed.id) && await offWith('제안 모드에서는 바꿀 수 없습니다'), String(await evaluate(`(${PAGE_ITEM})?.outerHTML`)))
      await key('Escape')
      await key('Escape')
      await clickSelector(`${PILL} button[aria-label="제안 모드 끄기"]`)
      await waitFor(`!document.querySelector('${PILL}')`, 3000)

      // ⑤ 서버가 거절한다 — 까닭이 보이고 · 포커스는 본문 · 아무것도 안 바뀐다
      const beforeIt = await idsOf(source)
      check('전제 — 긴 글의 변환', await openSub(long.id))
      check('★ 거절되면 까닭이 알림에 남는다', await pickPage() && (await noticeText()).includes('2,000자를 넘어'), await noticeText())
      check('★ 거절된 뒤 포커스는 본문', await inEditor(), await focusNow())
      check('★ 거절되면 본문이 그대로', (await idsOf(source)).join() === beforeIt.join())
      await closeNotice()

      // ⑥ 키보드만
      check('전제 — 키보드로 블록 메뉴', await openMenu(keyed.id))
      let onTurn = false
      for (let i = 0; i < 15 && !onTurn; i += 1) {
        onTurn = await evaluate(`(document.activeElement?.textContent ?? '').startsWith('변환')`)
        if (!onTurn) await key('ArrowDown')
      }
      await key('ArrowRight')
      let onPage = false
      for (let i = 0; i < 25 && !onPage; i += 1) {
        onPage = await evaluate(`(document.activeElement?.textContent ?? '').startsWith('페이지')`)
        if (!onPage) await key('ArrowDown')
      }
      await key('Enter')
      check('★ 키보드만으로 바꾼다', onTurn && onPage && await waitFor(`(document.querySelector('${NOTICE}')?.textContent ?? '').includes('키보드로 바꿀 줄')`, 15000) && !(await idsOf(source)).includes(keyed.id),
        JSON.stringify([onTurn, onPage, await noticeText()]))
      check('★ 키보드로 바꾼 뒤 포커스는 본문', await inEditor(), await focusNow())
      await closeNotice()

      // ⑦ 좁은 화면
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
      try {
        await open(source, narrow.id)
        const whole = (selector) => evaluate(`(() => { const r = document.querySelector('${selector}')?.getBoundingClientRect(); return !!r && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight })()`)
        check('★ 폭 390 — 블록 메뉴가 화면 안에 있다', await openMenu(narrow.id) && await whole(MENU), String(await evaluate(`JSON.stringify(document.querySelector('${MENU}')?.getBoundingClientRect() ?? null)`)))
        // 늦게 오는 "마지막 편집" 줄이 붙어도 움직이지 않는다 — 움직이면 누르려던 항목이 바뀐다
        const boxOf = () => evaluate(`(() => { const r = document.querySelector('${MENU}').getBoundingClientRect(); const b = document.querySelector('${row(narrow.id)}').getBoundingClientRect(); return { top: r.top, left: r.left, clear: r.bottom <= b.top + 8 || r.top >= b.top + 16 } })()`)
        const opened = await boxOf()
        const footed = await waitFor(`!!document.querySelector('${MENU} [data-testid="block-edit-info"]')`, 8000)
        const settled = await boxOf()
        check('★ 폭 390 — 메뉴는 블록의 줄을 덮지 않고 · 마지막 편집이 붙어도 움직이지 않는다', footed && opened.clear && settled.clear && opened.top === settled.top && opened.left === settled.left && await whole(MENU), JSON.stringify({ footed, opened, settled }))
        await snap('mv2-390-menu.png')
        await key('Escape')
        check('★ 폭 390 — 변환 하위 메뉴가 화면 안에 있다', await openSub(narrow.id) && await whole(SUB))
        await evaluate(`(${PAGE_ITEM})?.scrollIntoView({ block: 'nearest' })`)
        await snap('mv2-390.png')
        check('★ 폭 390 — 바꾸고 알림도 화면 안에 있다', await pickPage() && await whole(NOTICE), await noticeText())
        await snap('mv2-390-notice.png')
      } finally {
        await send('Emulation.clearDeviceMetricsOverride')
      }
    } finally {
      await api('POST', `/pages/${source}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
