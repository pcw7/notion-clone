import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, clickText, createUser, ctx, evaluate, fulfillPaused, joinAs, key, MOD, pausedCount, releasePaused,
    saveBody, sectionIf, sectionThrew, send, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('고르개 — 친 말의 답에서만 고른다 (FX-26)')) { try {
    // 서버에 물어 후보를 받는 고르개에서 이름을 치고 바로 Enter 를 누르면 앞 목록의 첫 줄이 골라졌다. 후보 요청을 **붙잡아** 그 순간을 만든다:
    // Enter 는 기억되고, 답이 오면 그 답의 첫 줄이 골라진다. 정본 §3.5 [보강 FX-26].
    const stamp = Date.now()
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { listInbox } = await import(new URL('../../../src/lib/notification/inbox.ts', import.meta.url).href)
    const mateName = `친구${stamp}`
    const mate = await joinAs(workspaceId, await createUser(mateName), 'member')
    const made = []
    const caught = async () => {
      for (let waited = 0; waited < 5000 && pausedCount() === 0; waited += 50) await sleep(50)
      return pausedCount() > 0
    }
    const release = async () => {
      await releasePaused()
      await send('Fetch.disable')
    }
    /** 그 주소의 요청을 붙잡는 채 `run` — `run` 이 `release()` 로 놓는다(남으면 여기서). 서비스 워커는 비켜 간다. */
    const holding = async (urlPattern, run) => {
      await send('Network.setBypassServiceWorker', { bypass: true })
      await send('Fetch.enable', { patterns: [{ urlPattern, requestStage: 'Request' }] })
      try {
        return await run()
      } finally {
        await release().catch(() => undefined)
        await send('Network.setBypassServiceWorker', { bypass: false }).catch(() => undefined)
      }
    }
    /** 입력칸의 글을 통째로 바꾼다. */
    const retype = async (selector, text) => {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).select()`)
      await typeText(text)
    }
    const openCell = async (cell, input) => {
      await clickSelector(cell)
      await waitFor(`document.activeElement === document.querySelector('${cell}')`, 3000)
      await key('Enter')
      return waitFor(`document.activeElement === document.querySelector('${input}')`, 8000)
    }
    const inboxHas = async (pageId) => {
      for (let i = 0; i < 60; i += 1) {
        if ((await listInbox(mate.ctx)).some((it) => it.kind === 'mention' && it.pageId === pageId)) return true
        await sleep(250)
      }
      return false
    }
    try {
      const db = (await api('POST', '/databases', { name: `고르개 ${stamp}` })).body.database
      const targets = (await api('POST', '/databases', { name: `고르개 대상 ${stamp}` })).body.database
      made.push(db.id, targets.id)
      const people = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '담당', type: 'people' })).body.property.id
      const relation = (await api('POST', `/data-sources/${db.dataSourceId}/relations`, { name: '작업들', targetDataSourceId: targets.dataSourceId })).body.property.id
      const titleProp = (await api('GET', `/views/${targets.defaultViewId}`)).body.view.columns.find((c) => c.type === 'title').propertyId
      const wanted = `지붕${stamp}`
      const target = (await api('POST', `/views/${targets.defaultViewId}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun(wanted)] } }] })).body.row.id
      const rows = []
      for (let i = 0; i < 2; i += 1) rows.push((await api('POST', `/views/${db.defaultViewId}/rows`, { cells: [] })).body.row.id)
      const cellOf = (row, prop) => `tr[data-row-id="${row}"] td[data-property-id="${prop}"]`
      const peopleOf = async (row) => JSON.stringify((await dbQuery(`SELECT value FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [row, people]))[0]?.value ?? null)
      const linkedIds = async (row) => ((await api('GET', `/rows/${row}/relations/${relation}`)).body?.items ?? []).map((it) => it.id)

      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${db.id}` })
      await waitFor(`!!document.querySelector('${cellOf(rows[0], people)}')`, 15000)
      await waitHydrated(cellOf(rows[0], people), 20000)

      // ① 사람 칸 — 동료의 이름을 치고 바로 Enter
      const PEOPLE = '[data-testid="db-people-input"]'
      const PEOPLE_PATTERN = `*/api/workspaces/${workspaceId}/people\\?q=*`
      await openCell(cellOf(rows[0], people), PEOPLE)
      await waitFor(`!!document.querySelector('[data-testid="db-people-option"]')`, 8000)
      check('전제 — 앞 목록의 첫 줄은 동료가 아니다', !(await evaluate(`document.querySelector('[data-testid="db-people-option"]').textContent.includes(${JSON.stringify(mateName)})`)))
      const first = await holding(PEOPLE_PATTERN, async () => {
        await typeText(mateName)
        await key('Enter')
        const held = await caught()
        await sleep(1500)
        const before = await peopleOf(rows[0])
        await release()
        return { held, before }
      })
      const assigned = await (async () => { for (let i = 0; i < 40; i += 1) { if ((await peopleOf(rows[0])).includes(mate.userId)) return true; await sleep(150) } return false })()
      check('★ 사람 칸 — 답이 오기 전의 Enter 는 기다렸다가 친 이름의 사람을 넣는다(나는 아니다)',
        first.held && first.before === 'null' && assigned && !(await peopleOf(rows[0])).includes(ctx.userId), JSON.stringify([first, await peopleOf(rows[0])]))
      await key('Escape')
      await waitFor(`!document.querySelector('${PEOPLE}')`, 3000)

      // ② Enter 뒤에 글자를 더 치면 기억을 버린다
      await openCell(cellOf(rows[1], people), PEOPLE)
      await waitFor(`!!document.querySelector('[data-testid="db-people-option"]')`, 8000)
      const typedMore = await holding(PEOPLE_PATTERN, async () => {
        await typeText(mateName.slice(0, -1))
        await key('Enter')
        const held = await caught()
        await typeText(mateName.slice(-1))
        await sleep(1500)
        await release()
        return held
      })
      const settled = await waitFor(`document.querySelector('[role="listbox"][aria-label="사람"]')?.getAttribute('aria-busy') === 'false'`, 8000)
      await sleep(800)
      check('★ 사람 칸 — Enter 뒤에 글자를 더 치면 아무도 들어가지 않는다', typedMore && settled && (await peopleOf(rows[1])) === 'null', await peopleOf(rows[1]))
      await key('Escape')
      await waitFor(`!document.querySelector('${PEOPLE}')`, 3000)

      // ②-b 친 뒤 ↑↓ 로 줄을 골랐으면 보이는 그 줄이다 — 답을 기다리지 않는다
      await openCell(cellOf(rows[1], people), PEOPLE)
      await waitFor(`!!document.querySelector('[data-testid="db-people-option"]')`, 8000)
      const arrowed = await holding(PEOPLE_PATTERN, async () => {
        await typeText(mateName)
        const held = await caught()
        await key('ArrowDown')
        await key('Enter')
        let before = 'null'
        for (let i = 0; i < 30 && before === 'null'; i += 1) { await sleep(150); before = await peopleOf(rows[1]) }
        await release()
        return { held, before }
      })
      check('★ 사람 칸 — 친 뒤 ↓ 로 줄을 고르면 기다리지 않고 그 줄을 넣는다', arrowed.held && arrowed.before !== 'null', JSON.stringify(arrowed))
      await key('Escape')
      await waitFor(`!document.querySelector('${PEOPLE}')`, 3000)

      // ③ 관계 칸 — 앞 검색어의 답이 빈 뒤에 있는 행의 제목 + Enter
      const RELATION = '[data-testid="db-relation-input"]'
      const RELATION_PATTERN = `*/relations/*/candidates\\?q=*`
      await openCell(cellOf(rows[0], relation), RELATION)
      await typeText('그런 행은 없다')
      check('전제 — 앞 검색어의 답이 비었다', await waitFor(`!!document.querySelector('[data-testid="db-relation-empty"]')`, 8000))
      const linked = await holding(RELATION_PATTERN, async () => {
        await retype(RELATION, wanted)
        await key('Enter')
        const held = await caught()
        await sleep(1500)
        const before = await linkedIds(rows[0])
        await release()
        return { held, before }
      })
      await waitFor(`!!document.querySelector('[data-testid="db-relation-linked"]')`, 8000)
      await sleep(500)
      check('★ 관계 칸 — 있는 행의 제목 + Enter 는 그 행을 잇고 새 행을 만들지 않는다',
        linked.held && linked.before.length === 0 && JSON.stringify(await linkedIds(rows[0])) === JSON.stringify([target]), JSON.stringify([linked, await linkedIds(rows[0])]))
      await key('Escape')
      await waitFor(`!document.querySelector('${RELATION}')`, 3000)

      // ④ 관계 칸 — 묻기에 실패하면 만들지 않는다
      await openCell(cellOf(rows[1], relation), RELATION)
      await typeText('그런 행은 없다')
      await waitFor(`!!document.querySelector('[data-testid="db-relation-empty"]')`, 8000)
      const failed = await holding(RELATION_PATTERN, async () => {
        await retype(RELATION, `만들면 안 됨 ${stamp}`)
        await key('Enter')
        const held = await caught()
        await fulfillPaused(500, { error: 'boom' })
        await send('Fetch.disable')
        return held
      })
      const said = await waitFor(`!!document.querySelector('[data-testid="db-relation-error"]')`, 8000)
      await sleep(1000)
      check('★ 관계 칸 — 후보를 묻지 못하면(500) 행을 만들지 않는다', failed && said && (await linkedIds(rows[1])).length === 0, JSON.stringify([failed, said, await linkedIds(rows[1])]))
      await key('Escape')

      // ⑤ 코멘트 멘션
      const commentPage = (await api('POST', '/pages', { title: `고르개 코멘트 ${stamp}` })).body.page.id
      made.push(commentPage)
      const FIELD = '[aria-label="새 코멘트"]'
      // 코멘트 입력칸(CF-1 — 작은 편집기)의 글은 줄마다의 textContent 다
      const FIELD_VALUE = `(() => { const f = document.querySelector('${FIELD}')
        return f === null ? null : [...f.querySelectorAll('p')].map((p) => p.textContent).join('\\n') })()`
      const MENTIONS = `*/api/workspaces/${workspaceId}/mention-candidates\\?q=*`
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${commentPage}` })
      await waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim().startsWith('코멘트'))`, 15000)
      for (let i = 0; i < 3 && !(await evaluate(`!!document.querySelector('${FIELD}')`)); i += 1) {
        await clickText('코멘트')
        await waitFor(`!!document.querySelector('${FIELD}')`, 5000)
      }
      await clickSelector(FIELD)
      await typeText('@')
      await waitFor(`!!document.querySelector('[data-testid="comment-mention-option"]')`, 8000)
      const commented = await holding(MENTIONS, async () => {
        await typeText(mateName)
        await key('Enter')
        const held = await caught()
        await sleep(1500)
        const before = await evaluate(FIELD_VALUE)
        await release()
        return { held, before }
      })
      // 고른 이름 뒤에는 칸이 붙는다 — 친 글(`@이름`)과 가른다
      const inserted = await waitFor(`${FIELD_VALUE} === ${JSON.stringify(`@${mateName} `)}`, 8000)
      check('★ 코멘트 — `@이름` + 곧바로 Enter 는 답을 기다려 그 사람을 넣는다',
        commented.held && commented.before === `@${mateName}` && inserted, JSON.stringify([commented, await evaluate(FIELD_VALUE)]))
      await clickText('코멘트 남기기')
      check('★ 코멘트 — `@이름` 만 든 코멘트도 남고 그 사람에게 멘션 알림이 간다', await inboxHas(commentPage))
      // 첫 답이 오기도 전 — `@` 를 칠 때마다 메뉴가 새로 서므로 처음부터 붙잡는다
      await waitFor(`${FIELD_VALUE} === ''`, 8000)
      await clickSelector(FIELD)
      const firstAsk = await holding(MENTIONS, async () => {
        await typeText(`@${mateName}`)
        await key('Enter')
        const held = await caught()
        await sleep(800)
        const before = await evaluate(FIELD_VALUE)
        await release()
        return { held, before }
      })
      check('★ 코멘트 — 목록이 한 번도 서기 전의 Enter 도 줄을 바꾸지 않고 기다렸다가 그 사람을 넣는다',
        firstAsk.held && firstAsk.before === `@${mateName}` && (await waitFor(`${FIELD_VALUE} === ${JSON.stringify(`@${mateName} `)}`, 8000)),
        JSON.stringify([firstAsk, await evaluate(FIELD_VALUE)]))

      // ⑥ 본문 멘션
      const bodyPage = (await api('POST', '/pages', { title: `고르개 본문 ${stamp}` })).body.page.id
      made.push(bodyPage)
      const line = randomUUID()
      await saveBody(bodyPage, { blocks: [{ id: line, type: 'paragraph', title: [], properties: {}, format: {}, children: [] }] })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${bodyPage}` })
      await waitFor(`!!document.querySelector('section[aria-label="본문"][data-online="true"] [data-block-id="${line}"] p')`, 20000)
      for (let i = 0; i < 20; i += 1) {
        await clickSelector(`[data-block-id="${line}"] p`)
        if (await waitFor(`document.activeElement?.classList.contains('ProseMirror')`, 500)) break
      }
      await typeText('@')
      const MENU = 'ul[role="listbox"][aria-label="멘션"]'
      await waitFor(`document.querySelector('${MENU}')?.getAttribute('aria-busy') === 'false'`, 8000)
      const bodied = await holding(MENTIONS, async () => {
        await typeText(mateName)
        await key('Enter')
        const held = await caught()
        await sleep(1500)
        const before = await evaluate(`document.querySelectorAll('.blk-editor .blk-mention').length`)
        await release()
        return { held, before }
      })
      const chip = await waitFor(`!!document.querySelector('.blk-editor .blk-mention[data-mention-id="${mate.userId}"]')`, 8000)
      check('★ 본문 — `@이름` + 곧바로 Enter 는 답을 기다려 그 사람을 넣는다', bodied.held && bodied.before === 0 && chip,
        JSON.stringify([bodied, await evaluate(`document.querySelector('[data-block-id="${line}"]')?.textContent`)]))
      check('★ 본문 — 그 사람에게 멘션 알림이 간다', await inboxHas(bodyPage))

      // ⑦ 검색 창 — 옛 결과의 첫 줄이 아니라 새 결과의 첫 줄
      const autumn = (await api('POST', '/pages', { title: `가을걷이${stamp}` })).body.page.id
      const winter = (await api('POST', '/pages', { title: `겨울나기${stamp}` })).body.page.id
      made.push(autumn, winter)
      const INPUT = '[data-testid="search-input"]'
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${bodyPage}` })
      await waitHydrated('textarea[aria-label="페이지 제목"]', 20000)
      for (let i = 0; i < 10 && !(await evaluate(`!!document.querySelector('${INPUT}')`)); i += 1) {
        await key('k', MOD)
        await waitFor(`!!document.querySelector('${INPUT}')`, 1500)
      }
      await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 3000)
      await typeText(`가을걷이${stamp}`)
      check('전제 — 앞 검색어의 결과가 섰다', await waitFor(`document.querySelector('[data-testid="search-hit"]')?.dataset.pageId === ${JSON.stringify(autumn)}`, 15000))
      const searched = await holding(`*/api/workspaces/${workspaceId}/search\\?q=*`, async () => {
        await retype(INPUT, `겨울나기${stamp}`)
        await key('Enter')
        const held = await caught()
        await sleep(1500)
        const before = await evaluate('location.pathname')
        await release()
        return { held, before }
      })
      check('★ 검색 창 — 옛 결과에서는 열지 않고 새 결과의 첫 줄을 연다',
        searched.held && searched.before === `/w/${workspaceId}/${bodyPage}` && (await waitFor(`location.pathname === '/w/${workspaceId}/${winter}'`, 10000)),
        JSON.stringify([searched, await evaluate('location.pathname')]))

      // ⑧ 본문의 연결된 데이터베이스 고르개
      const linkPage = (await api('POST', '/pages', { title: `고르개 연결 ${stamp}` })).body.page.id
      made.push(linkPage)
      const linkLine = randomUUID()
      const askLine = randomUUID()
      await saveBody(linkPage, { blocks: [linkLine, askLine].map((id) => ({ id, type: 'paragraph', title: [], properties: {}, format: {}, children: [] })) })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${linkPage}` })
      await waitFor(`!!document.querySelector('section[aria-label="본문"][data-online="true"] [data-block-id="${linkLine}"] p')`, 20000)
      for (let i = 0; i < 20; i += 1) {
        await clickSelector(`[data-block-id="${askLine}"] p`)
        if (await waitFor(`document.activeElement?.classList.contains('ProseMirror')`, 500)) break
      }
      // 막 연 페이지의 첫 멘션 — 후보의 답이 한 번도 오지 않았다
      const bodyFirst = await holding(MENTIONS, async () => {
        await typeText('@') // 본문의 메뉴는 `@` 한 글자를 칠 때 열린다
        await typeText(mateName)
        await key('Enter')
        const held = await caught()
        await sleep(800)
        const before = await evaluate(`document.querySelectorAll('.blk-editor .blk-mention').length`)
        await release()
        return { held, before }
      })
      check('★ 본문 — 첫 답이 오기 전의 Enter 도 기다렸다가 그 사람을 넣는다', bodyFirst.held && bodyFirst.before === 0
        && (await waitFor(`!!document.querySelector('.blk-editor [data-block-id="${askLine}"] .blk-mention[data-mention-id="${mate.userId}"]')`, 8000)), JSON.stringify(bodyFirst))
      for (let i = 0; i < 20; i += 1) {
        await clickSelector(`[data-block-id="${linkLine}"] p`)
        if (await waitFor(`document.activeElement?.classList.contains('ProseMirror')`, 500)) break
      }
      await typeText('/')
      await typeText('연결')
      await waitFor(`[...document.querySelectorAll('[role="listbox"][aria-label="블록 삽입"] [role="option"]')].some((o) => (o.textContent ?? '').includes('연결된 데이터베이스'))`, 3000)
      await key('Enter')
      await waitFor(`!!document.querySelector('[data-testid="linked-database-option"]') && document.activeElement?.dataset.testid === 'linked-database-search'`, 8000)
      check('전제 — 앞 목록의 첫 줄은 찾는 표가 아니다', !(await evaluate(`document.querySelector('[data-testid="linked-database-option"]')?.textContent.includes(${JSON.stringify(`고르개 대상 ${stamp}`)})`)))
      const picked = await holding(`*/api/workspaces/${workspaceId}/databases\\?q=*`, async () => {
        await typeText(`고르개 대상 ${stamp}`)
        await key('Enter')
        const held = await caught()
        await sleep(1500)
        const before = await evaluate(`!!document.querySelector('[data-testid="linked-database-picker"]')`)
        await release()
        return { held, before }
      })
      const blockName = await waitFor(`(document.querySelector('.blk-editor .blk-database-ref')?.textContent ?? '').includes(${JSON.stringify(`고르개 대상 ${stamp}`)})`, 10000)
      check('★ 연결된 데이터베이스 고르개 — 이름 + 곧바로 Enter 는 그 이름의 표를 고른다', picked.held && picked.before && blockName,
        JSON.stringify([picked, await evaluate(`document.querySelector('.blk-editor .blk-database-ref')?.textContent ?? null`)]))

      // ⑨ AI 대화의 페이지 고르개
      const on = await api('PUT', '/ai', { enabled: true })
      check('전제 — AI 를 켠다', on.status === 200, String(on.status))
      try {
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/ai` })
        await waitFor(`document.querySelector('[data-testid="ai-chat"]')?.dataset.hydrated === 'true'`, 15000)
        await clickSelector('[data-testid="ai-chat-input"]')
        await typeText('@')
        await waitFor(`!!document.querySelector('[data-testid="ai-chat-mention-picker-option"]')`, 8000)
        const paged = await holding(MENTIONS, async () => {
          await typeText(`가을걷이${stamp}`)
          await key('Enter')
          const held = await caught()
          await sleep(1500)
          const before = await evaluate(`document.querySelectorAll('[data-testid="ai-chat-mention"]').length`)
          await release()
          return { held, before }
        })
        check('★ AI 페이지 고르개 — 제목 + 곧바로 Enter 는 그 페이지를 고른다',
          paged.held && paged.before === 0 && (await waitFor(`document.querySelector('[data-testid="ai-chat-mention"]')?.dataset.pageId === ${JSON.stringify(autumn)}`, 8000)),
          JSON.stringify(paged))

        // ⑩ 검색 창 — AI 를 쓰면 답이 오기 전의 첫 줄은 "AI 에게 묻기" 다. 그때의 Enter 가 AI 를 부르지 않고 새 결과의 첫 줄을 연다
        await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${bodyPage}` })
        await waitHydrated('textarea[aria-label="페이지 제목"]', 20000)
        for (let i = 0; i < 10 && !(await evaluate(`!!document.querySelector('${INPUT}')`)); i += 1) {
          await key('k', MOD)
          await waitFor(`!!document.querySelector('${INPUT}')`, 1500)
        }
        await waitFor(`document.activeElement === document.querySelector('${INPUT}')`, 3000)
        const asked = await holding(`*/api/workspaces/${workspaceId}/search\\?q=*`, async () => {
          await retype(INPUT, `겨울나기${stamp}`)
          const row = await waitFor(`document.querySelector('[data-testid="search-ask-ai"]')?.getAttribute('aria-selected') === 'true'`, 5000)
          await key('Enter')
          const held = await caught()
          await sleep(1500)
          const before = await evaluate('location.pathname')
          await release()
          return { row, held, before }
        })
        check('★ 검색 창 — "AI 에게 묻기" 만 보일 때의 Enter 는 AI 를 부르지 않고 새 결과의 첫 줄을 연다',
          asked.row && asked.held && asked.before === `/w/${workspaceId}/${bodyPage}` && (await waitFor(`location.pathname === '/w/${workspaceId}/${winter}'`, 10000)),
          JSON.stringify([asked, await evaluate('location.pathname')]))
      } finally {
        await api('PUT', '/ai', { enabled: false })
      }
    } finally {
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
