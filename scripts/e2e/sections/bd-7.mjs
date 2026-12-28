import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, click, evaluate, failPaused, key, MOD, pausedCount, releasePaused, ROOT, sectionIf, sectionThrew, send, snap,
    typeText, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('검색 창 — 몸을 늦게 받는다 (BD-7 · F-07-01 · F-12-07)')) { try {
  // 창의 몸(필터 · 결과 · 작업)은 처음 받는 JS 에 없고 한가할 때 받는다(`search-overlay.tsx` 껍데기 + `search-overlay-body.tsx`).
  // 몸의 청크를 **붙잡거나 실패시켜** 몸이 없는 창의 동작 — 곧바로 친 글 · 같은 입력 칸 · Esc · 배경 · 다시 받기 — 을 본다.
    const chunkDir = join(ROOT, '.next', 'static', 'chunks')
    const lateChunks = readdirSync(chunkDir).filter((name) => name.endsWith('.js') && readFileSync(join(chunkDir, name), 'utf8').includes('search-filter-title'))
    check('전제 — 검색 창 몸의 청크를 빌드에서 찾았다', lateChunks.length > 0, JSON.stringify(lateChunks))

    const token = `늦은몸${Date.now()}`
    const found = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, {
      method: 'POST', headers: authed, body: JSON.stringify({ title: token }),
    })).json()).page.id
    const HOME = `${BASE}/w/${workspaceId}`

    // ① 첫 문서
    const html = await (await fetch(HOME, { headers: authed })).text()
    check('★ 첫 문서의 스크립트에 몸의 청크가 없다',
      html.includes('/_next/static/chunks/') && lateChunks.every((name) => !html.includes(name)),
      JSON.stringify(lateChunks.filter((name) => html.includes(name))))
    await send('Page.navigate', { url: HOME })
    const asked = `performance.getEntriesByType('resource').some((e) => ${JSON.stringify(lateChunks)}.some((n) => e.name.includes(n)))`
    check('★ 창을 열지 않아도 한가해지면 받는다', await waitFor(asked, 15000))

    const loading = `!!document.querySelector('[data-testid="search-body-loading"]')`
    const overlay = `!!document.querySelector('[data-testid="search-overlay"]')`
    const gone = `!document.querySelector('[data-testid="search-overlay"]')`
    const inputFocused = `document.activeElement === document.querySelector('[data-testid="search-input"]')`
    const hit = `[...document.querySelectorAll('[data-testid="search-hit"]')].some((e) => e.dataset.pageId === ${JSON.stringify(found)})`
    const body = `!!document.querySelector('[data-testid="search-filters"]')`
    /** 몸의 청크를 붙잡는 채로 `run` — 앞에서 받은 것은 캐시 · 서비스 워커에서 오므로 둘 다 건너뛴다. */
    const whileHeld = async (run) => {
      await send('Network.setCacheDisabled', { cacheDisabled: true })
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: lateChunks.map((name) => ({ urlPattern: `*/_next/static/chunks/${name}*`, requestStage: 'Request' })) })
      try {
        await send('Page.navigate', { url: HOME })
        await waitSteady('[data-testid="sidebar-home"]', 15000)
        await evaluate(`document.querySelector('[data-testid="sidebar-home"]').focus()`)
        await run()
      } finally {
        await send('Fetch.disable')
        await releasePaused()
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
        await send('Network.setCacheDisabled', { cacheDisabled: false })
      }
    }

    // ② · ③ 몸이 없는 창
    await whileHeld(async () => {
      await key('k', MOD)
      check('★ 몸이 아직이어도 창이 서고 입력 칸이 포커스를 갖는다', (await waitFor(overlay, 5000)) && (await waitFor(inputFocused, 3000)))
      check('입력 칸 아래에 "불러오는 중…" — 몸은 아직이다',
        (await evaluate(loading)) && !(await evaluate(body)) && pausedCount() > 0, JSON.stringify({ paused: pausedCount() }))
      await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })); true`)
      await sleep(100)
      check('조합 중의 Esc 는 닫지 않는다', await evaluate(overlay))
      await key('Escape')
      check('★ 몸이 없어도 Esc 로 닫히고 포커스가 돌아온다',
        (await waitFor(gone, 3000)) && (await evaluate(`document.activeElement?.dataset?.testid === 'sidebar-home'`)),
        await evaluate(`document.activeElement?.outerHTML?.slice(0, 120) ?? '(없음)'`))

      await key('k', MOD)
      await waitFor(inputFocused, 3000)
      await click(5, 5)
      check('몸이 없어도 배경을 누르면 닫힌다', await waitFor(gone, 3000))

      await key('k', MOD)
      await waitFor(inputFocused, 3000)
      await typeText(token)
      await evaluate(`window.__bd7Input = document.querySelector('[data-testid="search-input"]'); true`)
      check('★ 몸이 오기 전에 친 글이 입력 칸에 있다',
        (await evaluate(`window.__bd7Input.value === ${JSON.stringify(token)}`)) && (await evaluate(loading)))
      await snap('bd7_loading.png')
      await send('Fetch.disable')
      await releasePaused()
      check('★ 몸이 오면 그 글의 결과가 선다', (await waitFor(hit, 10000)) && !(await evaluate(loading)))
      check('★ 입력 칸은 같은 요소다 — 몸이 와도 다시 만들지 않는다 · 포커스 · 글 그대로',
        await evaluate(`window.__bd7Input === document.querySelector('[data-testid="search-input"]') && document.activeElement === window.__bd7Input && window.__bd7Input.value === ${JSON.stringify(token)}`))
      await snap('bd7_results.png')
      await key('Escape')
      check('몸이 온 뒤의 Esc', await waitFor(gone, 3000))
    })

    // ④ 받지 못한다 → 닫았다 열면 된다
    await whileHeld(async () => {
      await key('k', MOD)
      await waitFor(inputFocused, 3000)
      const failed = `!!document.querySelector('[data-testid="search-body-failed"]')`
      // Turbopack 이 스스로 한 번 더 받는다 — 실패 글이 설 때까지 오는 요청을 모두 실패시킨다
      let failures = 0
      for (let i = 0; i < 100 && !(await evaluate(failed)); i += 1) {
        failures += await failPaused()
        await sleep(100)
      }
      check('★ 받지 못하면 실패 글 — 화면은 그대로다(오류 화면이 아니다)',
        (await evaluate(failed)) && (await evaluate(overlay)) && (await evaluate(`!!document.querySelector('[data-testid="sidebar-home"]')`)),
        JSON.stringify({ failures, text: await evaluate(`document.body.innerText.slice(0, 200)`) }))
      await snap('bd7_failed.png')
      await key('Escape')
      check('실패한 창도 Esc 로 닫힌다', await waitFor(gone, 3000))
      await send('Fetch.disable')
      await releasePaused()
      await key('k', MOD)
      check('★ 닫았다 열면 다시 받아 선다', await waitFor(`${body} && !document.querySelector('[data-testid="search-body-failed"]')`, 10000))
      await key('Escape')
    })

    // ⑤ 닫았다 열어도 정렬 · 필터를 기억한다
    await send('Page.navigate', { url: HOME })
    await waitSteady('[data-testid="sidebar-home"]', 15000)
    await key('k', MOD)
    await waitFor(body, 10000)
    await evaluate(`document.querySelector('[data-testid="search-filter-title"]').click()`)
    await typeText(token)
    await waitFor(`!!document.querySelector('[data-testid="search-sort"]')`, 5000)
    await evaluate(`(() => {
        const select = document.querySelector('[data-testid="search-sort"]')
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'edited_desc')
        select.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
    await waitFor(`document.querySelector('[data-testid="search-sort"]').value === 'edited_desc'`, 3000)
    await key('Escape')
    await waitFor(gone, 3000)
    await key('k', MOD)
    await waitFor(body, 5000)
    check('다시 열면 입력은 비어 있다', await evaluate(`document.querySelector('[data-testid="search-input"]').value === ''`))
    check('★ 필터를 기억한다', await evaluate(`document.querySelector('[data-testid="search-filter-title"]').getAttribute('aria-pressed') === 'true'`))
    await typeText(token)
    check('★ 정렬을 기억한다', await waitFor(`document.querySelector('[data-testid="search-sort"]')?.value === 'edited_desc'`, 5000))
    await key('Escape')
  } catch (thrown) { await sectionThrew(thrown) } }
}
