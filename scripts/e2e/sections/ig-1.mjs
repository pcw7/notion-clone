import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, check, clickSelector, email, evaluate, sectionIf, sectionThrew, send, setDark, snap, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('인박스의 페이지 묶음 (IG-1 · F-11-07)')) { try {
    // 인박스는 페이지마다 묶인다 — 묶음의 자리는 가장 새 줄 · 접으면 줄이 사라지고 새로 고쳐도 접힌 채 · 머리의 "모두 보관" 은 불러오지 않은 옛
    // 줄까지 · 배지가 곧바로 맞는다(정본 §3.8 [보강 IG-1]). 알림은 DB 에 바로 넣는다(시각을 받는 사람의 가장 늦은 알림보다 뒤로) · 끝에 그 id 로 지운다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now().toString(36)
    const makeTitled = async (title) =>
      (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title }) })).json()).page.id
    const titleA = `묶음 가 ${stamp}`
    const titleB = `묶음 나 — 제목이 꽤 길어서 좁은 화면에서는 잘려야 하는 페이지 ${stamp}`
    const pageA = await makeTitled(titleA)
    const pageB = await makeTitled(titleB)
    const meId = (await dbQuery(`SELECT user_id FROM user_email WHERE email = $1`, [email]))[0].user_id
    const made = []
    const base = (await dbQuery(
      `SELECT (GREATEST(now(), coalesce(max(created_at), now())) + interval '1 hour')::text AS at FROM notification WHERE recipient_id = $1`, [meId]))[0].at
    /** `order` 가 클수록 새 알림. */
    const notify = async (pageId, order) => {
      const id = randomUUID()
      made.push(id)
      await dbQuery(
        `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at)
         VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], 'page_update', $6, $7::timestamptz + $8 * interval '1 second')`,
        [id, meId, workspaceId, pageId, randomUUID(), `ig1-${id}`, base, order],
      )
    }
    const inboxApi = async (query = '') => (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox${query}`, { headers: authed })).json())

    const group = (page) => `[data-testid="inbox-group"][data-page="${page}"]`
    /** 묶음 하나의 지금 모습 — 줄이 화면에 서 있는지는 크기로 본다(접힌 줄은 DOM 에 남는다). */
    const look = (page) => evaluate(`(() => {
        const g = document.querySelector('${group(page)}')
        if (!g) return null
        const fold = g.querySelector('[data-testid="inbox-fold"]')
        const list = document.getElementById(fold.getAttribute('aria-controls'))
        const rows = [...g.querySelectorAll('[data-testid="inbox-item"]')]
        return { expanded: fold.getAttribute('aria-expanded'), controls: !!list && g.contains(list), head: g.querySelector('h3')?.textContent.trim(),
          count: g.querySelector('[data-testid="inbox-group-count"]').textContent, rows: rows.length,
          shown: rows.filter((li) => li.getClientRects().length > 0).length }
      })()`)
    const open = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/inbox` })
      await waitHydrated('[data-testid="inbox-fold"]', 15000)
    }

    try {
      // 새 것부터: 가 1 · 나 2 · 가 34 — 첫 쪽(30줄)에 가의 옛 줄 7개가 빠진다
      for (let i = 1; i <= 34; i += 1) await notify(pageA, i)
      await notify(pageB, 35)
      await notify(pageB, 36)
      await notify(pageA, 37)

      await open()
      const order = await evaluate(`[...document.querySelectorAll('[data-testid="inbox-group"]')].slice(0, 2).map((g) => g.dataset.page)`)
      const firstA = await look(pageA)
      const firstB = await look(pageB)
      check('★ 두 페이지의 알림이 두 묶음 — 가장 새 줄이 있는 쪽이 먼저 · 머리에 제목 · 줄 수 · 안 읽은 수',
        JSON.stringify(order) === JSON.stringify([pageA, pageB]) && firstA?.head === titleA && firstB?.head === titleB && firstB.count === '2건 · 안 읽음 2'
          && firstB.rows === 2 && firstB.shown === 2 && firstB.expanded === 'true' && firstB.controls,
        JSON.stringify({ order, firstA, firstB }))
      const names = await evaluate(`(() => {
          const li = document.querySelector('${group(pageA)} [data-testid="inbox-item"]')
          const a = li.querySelector('a')
          const sr = a.querySelector('.sr-only')
          return { name: a.textContent, hidden: sr ? sr.getBoundingClientRect().width <= 1 : false, mutes: document.querySelectorAll('${group(pageA)} [data-testid="inbox-mute"]').length,
            inRows: document.querySelectorAll('${group(pageA)} [data-testid="inbox-item"] [data-testid="inbox-mute"]').length }
        })()`)
      check('★ 줄의 페이지 제목은 눈에는 안 보이고 링크 이름에 남는다 · "알림 끄기" 는 머리에 하나',
        names.name.includes(titleA) && names.hidden && names.mutes === 1 && names.inRows === 0, JSON.stringify(names))
      await snap('ig1-light.png')
      await setDark(true)
      await snap('ig1-dark.png')
      await setDark(false)

      await clickSelector(`${group(pageB)} [data-testid="inbox-fold"]`)
      await waitFor(`document.querySelector('${group(pageB)} [data-testid="inbox-fold"]')?.getAttribute('aria-expanded') === 'false'`, 5000)
      const folded = await look(pageB)
      check('★ 접으면 줄이 사라진다(aria-expanded=false)', folded?.expanded === 'false' && folded.shown === 0, JSON.stringify(folded))

      await open()
      await waitFor(`document.querySelector('${group(pageB)} [data-testid="inbox-fold"]')?.getAttribute('aria-expanded') === 'false'`, 5000)
      const reloaded = await look(pageB)
      check('★ 새로 고쳐도 접힌 채', reloaded?.expanded === 'false' && reloaded.shown === 0, JSON.stringify(reloaded))

      await notify(pageB, 38)
      await open()
      await waitFor(`document.querySelector('${group(pageB)} [data-testid="inbox-group-count"]')?.textContent === '3건 · 안 읽음 3'`, 8000)
      const grown = await look(pageB)
      check('★ 접힌 묶음에 새 알림이 오면 수가 는다 — 접힌 채 · 맨 위로',
        grown?.count === '3건 · 안 읽음 3' && grown.expanded === 'false' && grown.shown === 0
          && (await evaluate(`document.querySelector('[data-testid="inbox-group"]').dataset.page`)) === pageB, JSON.stringify(grown))
      await snap('ig1-folded.png')

      // 접을 때 포커스가 그 안에 있었으면 접기 단추로 — 단추를 코드로 눌러(포커스를 옮기지 않고) 본다
      const focus = await evaluate(`new Promise((resolve) => {
          const g = document.querySelector('${group(pageA)}')
          g.querySelector('[data-testid="inbox-read"]').focus()
          const fold = g.querySelector('[data-testid="inbox-fold"]')
          const inside = document.activeElement !== fold && g.contains(document.activeElement)
          fold.click()
          requestAnimationFrame(() => setTimeout(() => resolve({ inside, moved: document.activeElement === fold, expanded: fold.getAttribute('aria-expanded') }), 50))
        })`)
      check('★ 접을 때 포커스가 안에 있었으면 접기 단추로 옮긴다', focus.inside && focus.moved && focus.expanded === 'false', JSON.stringify(focus))
      await clickSelector(`${group(pageA)} [data-testid="inbox-fold"]`)
      await waitFor(`document.querySelector('${group(pageA)} [data-testid="inbox-fold"]')?.getAttribute('aria-expanded') === 'true'`, 5000)

      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      const narrow = await evaluate(`(() => {
          const out = [...document.querySelectorAll('[data-testid="inbox-group"] button, [data-testid="inbox-group"] h3')]
            .filter((e) => e.getClientRects().length > 0)
            .filter((e) => { const r = e.getBoundingClientRect(); return r.left < 0 || r.right > window.innerWidth + 0.5 || r.width < 1 })
          const bent = [...document.querySelectorAll('[role="group"][aria-label="인박스 필터"] button')].filter((b) => {
            const range = document.createRange()
            range.selectNodeContents(b)
            return range.getClientRects().length > 1
          }).length
          return { width: window.innerWidth, scroll: document.documentElement.scrollWidth, out: out.length, bent }
        })()`)
      check('★ 375px — 머리의 단추 · 제목이 화면 밖으로 나가지 않고 필터의 글자가 꺾이지 않는다',
        narrow.width === 375 && narrow.scroll <= 375 && narrow.out === 0 && narrow.bent === 0, JSON.stringify(narrow))
      await snap('ig1-375.png')
      await setDark(true)
      await snap('ig1-375-dark.png')
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false })

      // 모두 보관 — 첫 쪽에 없던 옛 줄까지
      const unreadBefore = (await inboxApi()).unread
      await clickSelector(`${group(pageA)} [data-testid="inbox-group-archive"]`)
      await waitFor(`!document.querySelector('${group(pageA)}')`, 8000)
      const afterArchive = await inboxApi('?limit=300')
      const leftA = afterArchive.items.filter((i) => i.pageId === pageA).length
      check('★ "모두 보관" — 불러오지 않은 옛 줄도 올라오지 않는다(35줄 모두 보관)',
        (await look(pageA)) === null && leftA === 0 && unreadBefore - afterArchive.unread === 35, JSON.stringify({ leftA, unreadBefore, after: afterArchive.unread }))
      const badges = `[...document.querySelectorAll('[aria-label="안 읽은 알림 ${afterArchive.unread}개"]')].length`
      const matched = await waitFor(`${badges} === 2`, 8000)
      check('★ 배지(화면 · 사이드바)가 곧바로 맞는다', matched, String(await evaluate(`[...document.querySelectorAll('[aria-label^="안 읽은 알림"]')].map((e) => e.getAttribute('aria-label')).join()`)))

      await clickSelector(`${group(pageB)} [data-testid="inbox-group-read"]`)
      await waitFor(`document.querySelector('${group(pageB)} [data-testid="inbox-group-count"]')?.textContent === '3건'`, 8000)
      const read = await look(pageB)
      check('★ "모두 읽음" — 그 페이지의 안 읽은 수가 사라진다(접힌 채)', read?.count === '3건' && read.expanded === 'false', JSON.stringify(read))

      await clickSelector('[role="group"][aria-label="인박스 필터"] button:last-child')
      await waitFor(`!!document.querySelector('${group(pageA)}')`, 8000)
      const label = await evaluate(`document.querySelector('${group(pageA)} [data-testid="inbox-group-archive"]')?.textContent ?? null`)
      await clickSelector(`${group(pageA)} [data-testid="inbox-group-archive"]`)
      await waitFor(`!document.querySelector('${group(pageA)}')`, 8000)
      const restored = (await inboxApi('?limit=300')).items.filter((i) => i.pageId === pageA).length
      check('★ 보관함에서는 "모두 보관 해제" — 그 페이지의 것이 모두 돌아온다', label === '모두 보관 해제' && restored === 35, JSON.stringify({ label, restored }))

      const both = await fetch(`${BASE}/api/workspaces/${workspaceId}/inbox`, { method: 'PATCH', headers: authed, body: JSON.stringify({ ids: [made[0]], pageId: pageA, read: true }) })
      check('ids 와 pageId 를 함께 보내면 400', both.status === 400, String(both.status))

      // 접힌 묶음의 쪽만 이어지면 저절로 받기를 멈춘다 — 접으면 목록 끝이 늘 화면에 있어, 멈추지 않으면 수천 건을 끝까지 받는다
      const pageC = await makeTitled(`묶음 다 ${stamp}`)
      for (let i = 101; i <= 280; i += 1) await notify(pageC, i)
      await open()
      await clickSelector(`${group(pageC)} [data-testid="inbox-fold"]`)
      const countC = `document.querySelector('${group(pageC)} [data-testid="inbox-group-count"]')?.textContent ?? ''`
      const loaded = await waitFor(`${countC}.startsWith('120건')`, 15000)
      await sleep(1500)
      const stopped = { count: await evaluate(countC), more: await evaluate(`document.querySelector('[data-testid="inbox-more"]')?.textContent ?? null`) }
      check('★ 접힌 묶음의 쪽만 이어지면 세 쪽에서 멈춘다 — "더 보기" 는 남는다', loaded && stopped.count.startsWith('120건') && stopped.more === '더 보기', JSON.stringify(stopped))
      await clickSelector('[data-testid="inbox-more"]')
      check('★ "더 보기" 를 누르면 다시 이어진다', await waitFor(`${countC}.startsWith('180건')`, 15000), String(await evaluate(countC)))
    } finally {
      await setDark(false).catch(() => undefined)
      await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => undefined)
      await evaluate(`localStorage.removeItem('nc:inbox-folded')`).catch(() => undefined)
      await dbQuery(`DELETE FROM notification WHERE id = ANY($1::uuid[])`, [made]).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
