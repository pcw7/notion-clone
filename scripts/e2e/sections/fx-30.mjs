import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    api, BASE, browseAs, check, clickCaret, clickSelector, clickText, createUser, evaluate, gap, joinAs, key, line, move, para,
    press, release, saveBody, sectionIf, sectionThrew, send, session, setDark, SHIFT, snap, typeText, waitFor, waitHydrated, waitStill, workspaceId,
  } = e2e

  if (sectionIf('고른 글자의 코멘트 단추 (FX-30 · F-05-07 · F-01-03)')) { try {
    // 정본 §3.4 [보강] 블록 색 ④. 화면 가운데에서 글자를 고르면 서식 툴바가 "코멘트 달기" 단추를 덮어 마우스로 누를 수 없었다. 단추는 툴바 안에 있고,
    // 툴바가 서지 않는 잠긴 페이지에서만 따로 뜬다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const page = (await api('POST', '/pages', { title: `코멘트 단추 ${stamp}`, privateTop: true })).body.page.id
    const target = randomUUID()
    await saveBody(page, { blocks: [...gap(14, '위 문단'), { ...para('가나다라마바사아자차카타파하'), id: target }, ...gap(14, '아래 문단')] })

    const TOOLBAR = '[role="toolbar"][aria-label="서식"]'
    const BUTTON = '[data-testid="comment-selection"]'
    const COMPOSER = '[role="dialog"][aria-label="고른 글자에 코멘트"]'
    const go = async (editable) => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitHydrated('[data-testid="comment-panel-toggle"]', 20000)
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === '${editable}'`, 15000)
      await waitFor(`!!document.querySelector('[data-block-id="${target}"]')`, 15000)
      await evaluate(`document.querySelector('[data-block-id="${target}"]').scrollIntoView({ block: 'center' })`)
      await waitStill(`[data-block-id="${target}"]`)
    }
    /** 그 문단의 마지막 n 글자를 고른다(편집할 수 있을 때 — 키보드로). */
    const selectLast = async (n) => {
      const box = await line(target)
      await clickCaret(box.x + 4, box.y + box.h / 2, `document.querySelector('.blk-editor [data-block-id="${target}"]')`)
      await key('End')
      for (let i = 0; i < n; i += 1) await key('ArrowLeft', SHIFT)
      return waitFor(`window.getSelection().toString().length === ${n}`, 3000)
    }
    /** 단추의 모습 — 한가운데를 짚으면 그 단추인가(덮이지 않았는가) · 툴바 안인가 · 화면 안인가. */
    const look = () => evaluate(`(() => {
      const all = [...document.querySelectorAll('${BUTTON}')]
      if (all.length === 0) return null
      const r = all[0].getBoundingClientRect(), bar = document.querySelector('${TOOLBAR}')
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      const b = bar?.getBoundingClientRect()
      return { count: all.length, hit: hit === all[0], inBar: !!bar && bar.contains(all[0]), width: document.documentElement.clientWidth, bar: b ? { left: Math.round(b.left), right: Math.round(b.right), side: bar.dataset.placement } : null }
    })()`)

    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    try {
      await go(true)
      check('전제 — 화면 가운데의 문단에서 세 글자를 골랐다', await selectLast(3))
      await waitFor(`!!document.querySelector('${BUTTON}')`, 8000)
      const mid = await look()
      check('★ 코멘트 단추가 서식 툴바 안에 하나 있고 덮이지 않는다', mid !== null && mid.count === 1 && mid.hit && mid.inBar && mid.bar.side === 'above', JSON.stringify(mid))
      await snap('fx30-toolbar.png')
      await clickSelector(BUTTON)
      check('★ 누르면 고른 글자에 쓰는 칸이 열린다', await waitFor(`(document.querySelector('${COMPOSER}')?.textContent ?? '').includes('타파하')`, 5000))
      check('쓰는 동안에는 단추가 없다', (await look()) === null)
      await clickSelector('[aria-label="고른 글자에 남길 코멘트"]')
      await typeText('가운데에서 단 코멘트')
      await clickText('남기기')
      check('★ 고른 글자에 하이라이트가 남는다',
        await waitFor(`[...document.querySelectorAll('.blk-comment')].map((e) => e.textContent).join('') === '타파하'`, 8000))
      await key('Escape')

      // 좁은 화면 — 툴바가 화면 밖으로 나가면 끝에 있는 단추를 누를 수 없다
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 1, mobile: false })
      await setDark(true)
      await go(true)
      for (const [name, pick] of [['끝의 글자', () => selectLast(2)], ['첫 글자', async () => {
        await key('Home')
        await key('ArrowRight', SHIFT)
        return waitFor(`window.getSelection().toString().length === 1`, 3000)
      }]]) {
        check(`전제 — ${name}를 골랐다`, await pick())
        await waitFor(`!!document.querySelector('${BUTTON}')`, 8000)
        const narrow = await look()
        check(`★ 375px · ${name} — 툴바가 화면 안이고 코멘트 단추를 누를 수 있다`,
          narrow !== null && narrow.hit && narrow.bar.left >= 8 && narrow.bar.right <= narrow.width - 8, JSON.stringify(narrow))
        await snap(`fx30-375-${name === '첫 글자' ? 'start' : 'end'}.png`)
      }
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

      // 잠긴 페이지 — 고칠 수 없어 서식 툴바가 서지 않는다. 코멘트는 달 수 있으므로 단추가 따로 뜬다
      await api('PUT', `/pages/${page}/lock`)
      await go(false)
      const box = await line(target)
      await press(box.x + 6, box.y + box.h / 2)
      for (const x of [20, 40, 60]) await move(box.x + x, box.y + box.h / 2, true)
      await release(box.x + 60, box.y + box.h / 2)
      check('전제 — 잠긴 페이지에서 글자를 끌어 골랐다', await waitFor(`window.getSelection().toString().length > 0`, 3000))
      await waitFor(`!!document.querySelector('${BUTTON}')`, 5000)
      const locked = await look()
      check('★ 잠긴 페이지 — 툴바 없이 단추가 따로 뜨고 누를 수 있다', locked !== null && locked.count === 1 && locked.hit && !locked.inBar && locked.bar === null, JSON.stringify(locked))
      // 본문 위의 "잠긴 페이지입니다" 안내 줄 높이만큼 위로 어긋났었다
      const above = await evaluate(`Math.round(window.getSelection().getRangeAt(0).getBoundingClientRect().top - document.querySelector('${BUTTON}').getBoundingClientRect().bottom)`)
      check('★ 단추가 고른 글자 바로 위에 선다(안내 줄이 있어도)', above >= 0 && above <= 16, `${above}px`)
      await snap('fx30-locked.png')
      await clickSelector(BUTTON)
      await waitFor(`!!document.querySelector('${COMPOSER}')`, 5000)
      const under = await evaluate(`Math.round(document.querySelector('${COMPOSER}').getBoundingClientRect().top - document.querySelector('[data-block-id="${target}"] p').getBoundingClientRect().top)`)
      check('★ 쓰는 칸은 고른 줄 아래에 선다 — 글자를 가리지 않는다', under >= 16 && under <= 48, `${under}px`)
      await snap('fx30-composer.png')
      await api('DELETE', `/pages/${page}/lock`)

      // 코멘트 권한 — 제안만 할 수 있다는 안내 줄이 서 있는 채로 친다. 슬래시 메뉴도 같은 셈을 쓴다
      const guest = await joinAs(workspaceId, await createUser(`제안하는 이 ${stamp}`), 'member')
      const granted = await api('POST', `/pages/${page}/access`, { action: 'grant', principal: { type: 'user', id: guest.userId }, level: 'comment' })
      check('전제 — 코멘트 권한을 주었다', granted.status === 200, JSON.stringify(granted).slice(0, 200))
      await browseAs(guest.token)
      await go(true)
      check('전제 — 글자를 골랐다', await selectLast(2))
      await waitFor(`!!document.querySelector('${BUTTON}')`, 8000)
      const mine = await look()
      check('★ 코멘트 권한만 있어도 단추가 툴바 안에 있고 누를 수 있다', mine !== null && mine.hit && mine.inBar, JSON.stringify(mine))
      await key('End')
      await typeText(' /')
      await waitFor(`!!document.querySelector('#blk-slash-menu')`, 5000)
      const gapTo = await evaluate(`(() => { const m = document.querySelector('#blk-slash-menu'), p = document.querySelector('[data-block-id="${target}"] p'); return m && p ? Math.round(m.getBoundingClientRect().top - p.getBoundingClientRect().bottom) : null })()`)
      check('★ 슬래시 메뉴가 친 줄 바로 아래에 선다(안내 줄이 있어도)', gapTo !== null && gapTo >= -12 && gapTo <= 16, `${gapTo}px`)
      await snap('fx30-slash.png')
      await key('Escape')
    } finally {
      await browseAs(session)
      await api('DELETE', `/pages/${page}/lock`)
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
      await key('Escape')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
