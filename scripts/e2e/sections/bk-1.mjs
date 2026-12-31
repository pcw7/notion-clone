import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, HOOK_PORT, key, makePage, MOD, readBody, saveBody, sectionIf, sectionThrew, send, snap,
    textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('북마크의 미리보기 다시 가져오기 (BK-1 · F-09-11)')) { try {
    // 정본 §3.4 [보강 F-4] ⑥ — 블록 메뉴의 "미리보기 다시 가져오기"(키보드만) · 카드는 aria-busy 뒤에 새 메타 · 같은 주소의 카드가 함께 ·
    // 문서 · 실행 취소는 그대로 · 1분 안의 둘째는 가져오지 않는다 · 실패해도 옛 메타 · 빈 북마크 · 잠긴 페이지에는 없다.
    // 가져올 곳은 이 판의 받는 서버(127.0.0.1:HOOK_PORT).
    const stamp = Date.now().toString(36)
    const { createServer } = await import('node:http')
    const hits = { article: 0, flaky: 0 }
    let title = `옛 제목 ${stamp}`
    let delay = 0
    let dead = false
    const site = createServer((req, res) => {
      const path = (req.url ?? '').split('?')[0]
      if (path !== '/article' && path !== '/flaky') return void res.writeHead(404).end()
      hits[path.slice(1)] += 1
      if (path === '/flaky' && dead) return void res.writeHead(503).end()
      const name = path === '/article' ? title : `잘 있던 제목 ${stamp}`
      setTimeout(() => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end(`<html><head><meta property="og:title" content="${name}"><meta property="og:description" content="설명 한 줄"></head></html>`), delay)
    })
    await new Promise((r) => site.listen(HOOK_PORT, '127.0.0.1', r))
    try {
      const url = `http://127.0.0.1:${HOOK_PORT}/article?s=${stamp}`
      const flakyUrl = `http://127.0.0.1:${HOOK_PORT}/flaky?s=${stamp}`
      const page = await makePage(`북마크 다시 ${stamp}`)
      const K = Object.fromEntries(['text', 'one', 'two', 'flaky', 'empty'].map((k) => [k, randomUUID()]))
      const blk = (k, type, properties, words = []) => ({ id: K[k], type, title: words, properties, format: {}, children: [] })
      await saveBody(page, { blocks: [
        blk('text', 'paragraph', {}, [textRun('본문')]),
        blk('one', 'bookmark', { url }),
        blk('two', 'bookmark', { url: `${url}#둘째` }),
        blk('flaky', 'bookmark', { url: flakyUrl }),
        blk('empty', 'bookmark', {}),
      ] })
      const B = (k) => `.blk-editor [data-block-id="${K[k]}"]`
      const titleOf = (k) => `(document.querySelector('${B(k)} .blk-bookmark-title')?.textContent ?? '')`
      const is = (k, text) => `${titleOf(k)} === ${JSON.stringify(text)}`
      const open = async () => {
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
        await waitFor(`!!document.querySelector('${B('text')}')`, 15000)
        await waitHydrated('[aria-label="페이지 제목"]')
      }
      const MENU = '[role="menu"][aria-label="블록 메뉴"]'
      const ITEM = '미리보기 다시 가져오기'
      const labels = () => evaluate(`[...document.querySelectorAll('${MENU} [role="menuitem"]')].map((b) => b.textContent.trim())`)
      const focused = () => evaluate(`document.activeElement?.closest('${MENU}') ? document.activeElement.textContent.trim() : null`)
      const said = (text) => waitFor(`[...document.querySelectorAll('[role="status"]')].some((n) => n.textContent.trim() === ${JSON.stringify(text)})`, 10000)
      /** 키보드만 — 첫 문단에서 Escape 로 블록을 고르고 ↓ 로 내려가 Mod+/. */
      const openMenuAt = async (k) => {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          await clickSelector(`${B('text')} p`)
          await sleep(80)
          await key('Escape')
          for (let i = 0; i < ['text', 'one', 'two', 'flaky', 'empty'].indexOf(k); i += 1) await key('ArrowDown')
          if (!(await waitFor(`!!document.querySelector('.blk-editor .blk-selected')?.closest('[data-block-id="${K[k]}"]')`, 3000))) continue
          await key('/', MOD)
          if (await waitFor(`!!document.querySelector('${MENU}')?.contains(document.activeElement)`, 4000)) return true
        }
        return false
      }
      const chooseRefresh = async () => {
        for (let i = 0; i < 20 && (await focused()) !== ITEM; i += 1) await key('ArrowDown')
        const found = (await focused()) === ITEM
        if (found) await key('Enter')
        return found
      }
      const serverDoc = async () => JSON.stringify((await readBody(page)).doc.blocks)

      await open()
      const loaded = await waitFor(`${is('one', title)} && ${is('two', title)} && ${is('flaky', `잘 있던 제목 ${stamp}`)}`, 20000)
      check('전제 — 세 카드에 옛 메타', loaded, JSON.stringify(hits))

      // 다시 가져오기 전에 한 글자 — 실행 취소가 이 편집으로 가야 한다
      await clickSelector(`${B('text')} p`)
      await key('End')
      await typeText('더')
      await waitFor(`document.querySelector('${B('text')} p')?.textContent === '본문더'`, 5000)
      await sleep(1500)
      const before = await serverDoc()

      const oldTitle = title
      title = `새 제목 ${stamp}`
      delay = 1500
      const opened = await openMenuAt('one')
      await snap('bk-1-menu.png')
      const chosen = await chooseRefresh()
      const busy = await waitFor(`[...document.querySelectorAll('${B('one')} .blk-bookmark-card, ${B('two')} .blk-bookmark-card')].filter((c) => c.getAttribute('aria-busy') === 'true').length === 2`, 1200)
      const during = await evaluate(titleOf('one'))
      await snap('bk-1-busy.png')
      check('★ 키보드만으로 블록 메뉴의 "미리보기 다시 가져오기" — 가져오는 동안 옛 카드에 aria-busy (같은 주소의 둘 다)', opened && chosen && busy && during === oldTitle, JSON.stringify({ opened, chosen, busy, during }))
      const changed = await waitFor(`${is('one', title)} && ${is('two', title)} && !document.querySelector('.blk-bookmark-card[aria-busy]')`, 10000)
      check('★ 끝나면 같은 주소의 두 카드가 새 제목으로 — 알림 영역이 말한다', changed && (await said('미리보기를 다시 가져왔습니다.')) && hits.article === 2, JSON.stringify({ changed, hits }))
      await snap('bk-1-done.png')
      delay = 0
      await sleep(1500)
      check('★ 문서는 바뀌지 않는다', (await serverDoc()) === before)

      // ★ 1분 안의 둘째는 가져오지 않는다
      title = `셋째 제목 ${stamp}`
      await openMenuAt('two')
      await chooseRefresh()
      const recent = await said('방금 다시 가져오기를 했습니다. 1분 뒤에 다시 할 수 있습니다.')
      check('★ 1분 안의 둘째는 가져오지 않는다 — 카드는 그대로', recent && hits.article === 2 && (await evaluate(is('two', `새 제목 ${stamp}`))), JSON.stringify({ recent, hits }))

      // ★ 실패는 좋은 것을 덮지 않는다
      dead = true
      await openMenuAt('flaky')
      await chooseRefresh()
      const failed = await said('지금은 가져오지 못했습니다.')
      check('★ 가져오지 못하면 그렇게 말하고 옛 메타가 남는다', failed && hits.flaky === 2 && (await evaluate(is('flaky', `잘 있던 제목 ${stamp}`))), JSON.stringify({ failed, hits }))

      // ★ 실행 취소는 앞의 글 편집으로 — 다시 가져오기는 남지 않는다
      await clickSelector(`${B('text')} p`)
      await key('z', MOD)
      const undone = await waitFor(`document.querySelector('${B('text')} p')?.textContent === '본문'`, 5000)
      check('★ 실행 취소 한 번이 앞의 글 편집을 되돌린다 — 카드는 새 제목 그대로', undone && (await evaluate(is('one', `새 제목 ${stamp}`))), String(undone))

      // 빈 북마크에는 없다
      const emptyOpen = await openMenuAt('empty')
      const emptyLabels = await labels()
      check('빈 북마크의 메뉴에는 없다', emptyOpen && emptyLabels.includes('임베드로 바꾸기') && !emptyLabels.includes(ITEM), JSON.stringify(emptyLabels))
      await key('Escape')

      // 새로 고쳐도 새 메타(브라우저가 들고 있던 옛 GET 답이 아니다)
      await open()
      check('★ 새로 고친 화면도 새 메타', await waitFor(is('one', `새 제목 ${stamp}`), 15000), await evaluate(titleOf('one')))

      // ★ 잠긴 페이지(읽기 전용) — 항목이 서지 않는다
      check('전제 — 페이지를 잠갔다', (await api('PUT', `/pages/${page}/lock`)).status === 200)
      await open()
      await waitFor(`document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'false' && ${is('one', `새 제목 ${stamp}`)}`, 15000)
      await clickSelector(`${B('text')} p`)
      await key('Escape')
      await key('ArrowDown')
      await key('/', MOD)
      await sleep(800)
      const locked = await evaluate(`({ editable: document.querySelector('.blk-editor')?.getAttribute('contenteditable'), text: document.querySelector('${MENU}')?.textContent ?? '' })`)
      check('★ 잠긴 페이지에는 "미리보기 다시 가져오기" 가 없다', locked.editable === 'false' && !locked.text.includes(ITEM), JSON.stringify(locked))
      await api('DELETE', `/pages/${page}/lock`)
    } finally {
      site.closeAllConnections?.()
      await new Promise((r) => site.close(() => r()))
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
