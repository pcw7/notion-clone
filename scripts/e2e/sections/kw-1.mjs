import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, fakeAi, joinAs, json, key, loadPageBody, MOD, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, snap, textOf, textRun, typeText, waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('AI 로 이어 쓰기 (KW-1 · F-10-02)')) { try {
    // 정본 §3.10 [보강 KW-1]. 이 절이 만든 Free 워크스페이스(체험 20)의 페이지 셋(본문 · 느린 답 · 빈 페이지)에서 한다. 공급자는 러너가 띄운
    // 가짜 — 이어 쓰기면 `이어 쓴 글: <앞 글의 마지막 줄>`. AI 가 꺼져 있으면 `/이어` 에 항목이 없다. 켜면 `/이어쓰기` 가 곧바로 캐럿 앞의 글만
    // 보내 미리보기에 흐르고 · 아래에 넣기가 빈 줄을 채운다(문장 가운데면 그 블록 뒤) · 고른 글의 메뉴에서도 된다 · 빈 페이지는 부르지 않는다 ·
    // 멈추면 받은 데까지 · 체험을 다 쓰면 한도를 말한다 · Ctrl+Z 한 번에 빠진다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`이어 쓰기의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `이어 쓰기 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const para = (id, text) => ({ id, type: 'paragraph', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    const makePage = async (title, blocks) => {
      const id = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title }) })).json()).page.id
      const saved = await savePageBody(bossCtx, id, { blocks })
      if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
      return id
    }
    const [p1, p2, blank, secret, slowLine, slowBlank, emptyLine] = Array.from({ length: 7 }, () => randomUUID())
    const page = await makePage(`이어 쓰기 회의 ${stamp}`, [
      para(p1, '첫 회의에서 일정을 정했습니다.'), para(p2, '다음으로 예산을 봅니다'), para(blank, ''), para(secret, '뒤의 비밀 글'),
    ])
    const slowPage = await makePage(`느린 이어 쓰기 ${stamp}`, [para(slowLine, '[slow] 긴 글의 앞부분'), para(slowBlank, '')])
    const emptyPage = await makePage(`빈 페이지 ${stamp}`, [para(emptyLine, '')])

    const ORIGINAL = ['paragraph:첫 회의에서 일정을 정했습니다.', 'paragraph:다음으로 예산을 봅니다', 'paragraph:', 'paragraph:뒤의 비밀 글']
    const serverShape = async (id = page) =>
      (await loadPageBody(bossCtx, id)).doc.blocks.map((b) => `${b.type}:${(b.title ?? []).map((r) => r.text?.content ?? '').join('')}`)
    const settled = async (expected, id = page, ms = 8000) => {
      let shape = []
      for (const until = Date.now() + ms; Date.now() < until;) {
        shape = await serverShape(id)
        if (JSON.stringify(shape) === JSON.stringify(expected)) break
        await sleep(150)
      }
      return shape
    }
    const BAR = '[data-testid="ai-edit-bar"]'
    const MENU = '[role="listbox"][aria-label="블록 삽입"]'
    const TOOLBAR = '[role="toolbar"][aria-label="서식"]'
    const phaseIs = (phase, ms = 10000) => waitFor(`document.querySelector('${BAR}')?.dataset.phase === '${phase}'`, ms)
    const openPage = async (id, block) => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${id}` })
      await waitFor(`!!document.querySelector('[data-block-id="${block}"] p') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'
          && document.querySelector('section[aria-label="본문"]')?.dataset.online === 'true'`, 15000)
      await waitHydrated('.blk-editor', 15000)
    }
    /** 글자 [from, to) 를 고른다(from = to 면 캐럿). */
    const select = async (id, from, to) => {
      const ok = await evaluate(`(() => {
          const el = document.querySelector('[data-block-id="${id}"] > *:first-child')
          if (!el) return false
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          const first = walker.nextNode()
          const node = first ?? el
          window.getSelection().setBaseAndExtent(node, ${from}, node, ${to})
          return true
        })()`)
      await sleep(150)
      return ok
    }
    /** 그 블록의 offset 에 캐럿 — 편집기가 포커스를 가진 뒤. */
    const caretAt = async (id, offset) => {
      for (let i = 0; i < 10; i += 1) {
        await clickSelector(`[data-block-id="${id}"] > *:first-child`)
        await select(id, offset, offset)
        const inside = await evaluate(`(() => {
            const n = window.getSelection()?.anchorNode
            const el = n?.nodeType === 1 ? n : n?.parentElement
            return document.activeElement === document.querySelector('.blk-editor') && window.getSelection().anchorOffset === ${offset}
              && el?.closest('[data-block-id]')?.getAttribute('data-block-id') === '${id}'
          })()`)
        if (inside) return true
        await sleep(200)
      }
      return false
    }
    const slashMenuText = () => evaluate(`[...document.querySelectorAll('${MENU} [role="option"]')].map((e) => e.textContent)`)
    /** `/이어쓰기` 를 치고 Enter — 목록의 첫 줄을 돌려준다. */
    const slashContinue = async () => {
      await typeText('/')
      await typeText('이어쓰기')
      await waitFor(`!!document.querySelector('${MENU}')`, 3000)
      const first = (await slashMenuText())[0] ?? null
      await key('Enter')
      return first
    }
    const sentUser = () => fakeAi.requests.at(-1)?.body.messages?.[1]?.content ?? ''

    try {
      await browseAs(boss.token)

      // ① 꺼져 있으면 `/이어` 에 이어 쓰기가 없다
      await openPage(page, p1)
      check('전제 — 빈 줄에 캐럿(꺼짐)', await caretAt(blank, 0))
      await typeText('/')
      await typeText('이어')
      await sleep(400)
      const offItems = await slashMenuText()
      check('★ AI 가 꺼져 있으면 슬래시 메뉴에 "이어 쓰기" 가 없다', !offItems.some((t) => t.includes('이어 쓰기')), JSON.stringify(offItems))
      for (let i = 0; i < 3; i += 1) await key('Backspace')
      check('전제 — 친 글을 지웠다', JSON.stringify(await settled(ORIGINAL)) === JSON.stringify(ORIGINAL))

      // ② 빈 줄의 `/이어쓰기` — 메뉴 없이 곧바로 · 제목과 앞 글만 · 바꾸기 없음 · 아래에 넣기가 빈 줄을 채운다
      const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))
      await openPage(page, p1)
      check('전제 — 빈 줄에 캐럿', await caretAt(blank, 0))
      const first = await slashContinue()
      const done = await phaseIs('done')
      const preview = await textOf('[data-testid="ai-edit-preview"]')
      const buttons = await evaluate(`({ replace: !!document.querySelector('[data-testid="ai-edit-replace"]'),
          below: document.querySelector('[data-testid="ai-edit-below"]')?.dataset.default ?? null })`)
      const sent = sentUser()
      check('★ /이어쓰기 — 목록 첫 줄 · 곧바로 이어 쓴다 · 바꾸기 없이 "아래에 넣기" 가 기본',
        String(first).startsWith('이어 쓰기') && done && preview === '이어 쓴 글: 다음으로 예산을 봅니다' && !buttons.replace && buttons.below === 'true',
        JSON.stringify({ first, done, preview, buttons }))
      check('★ 제목과 캐럿 앞의 글만 보낸다 — 뒤의 글은 싣지 않는다',
        sent === `Page title:\n<title>\n이어 쓰기 회의 ${stamp}\n</title>\n\nSelected text:\n<selection>\n첫 회의에서 일정을 정했습니다.\n\n다음으로 예산을 봅니다\n</selection>`,
        JSON.stringify(sent))
      await snap('kw1-1-preview.png')
      await clickSelector('[data-testid="ai-edit-below"]')
      const FILLED = [ORIGINAL[0], ORIGINAL[1], 'paragraph:이어 쓴 글: 다음으로 예산을 봅니다', ORIGINAL[3]]
      const filled = await settled(FILLED)
      check('★ 아래에 넣기 — 빈 줄이 이어 쓴 글이 된다(서버에 남는다)', JSON.stringify(filled) === JSON.stringify(FILLED), JSON.stringify(filled))
      await key('z', MOD)
      const undone = await settled(ORIGINAL)
      check('★ Ctrl+Z 한 번에 넣은 글이 빠진다', JSON.stringify(undone) === JSON.stringify(ORIGINAL), JSON.stringify(undone))

      // ③ 문장 가운데의 `/이어쓰기` — 캐럿까지만 보내고 · 블록을 쪼개지 않고 그 뒤에 넣는다
      check('전제 — 문장 가운데에 캐럿', await caretAt(p2, 5))
      await slashContinue()
      await phaseIs('done')
      const middleSent = sentUser()
      check('★ 문장 가운데면 캐럿까지만 보낸다', middleSent.endsWith('첫 회의에서 일정을 정했습니다.\n\n다음으로 \n</selection>'), JSON.stringify(middleSent))
      await clickSelector('[data-testid="ai-edit-below"]')
      const MIDDLE = [ORIGINAL[0], ORIGINAL[1], 'paragraph:이어 쓴 글: 다음으로 ', ORIGINAL[2], ORIGINAL[3]]
      const middle = await settled(MIDDLE)
      check('★ 블록을 쪼개지 않고 그 블록 뒤에 넣는다', JSON.stringify(middle) === JSON.stringify(MIDDLE), JSON.stringify(middle))
      await key('z', MOD)
      check('Ctrl+Z 한 번에 돌아온다(가운데)', JSON.stringify(await settled(ORIGINAL)) === JSON.stringify(ORIGINAL), JSON.stringify(await serverShape()))

      // ④ 고른 글의 AI 메뉴 — 고른 글의 끝까지를 보내 그 아래에 넣는다
      await clickSelector(`[data-block-id="${p1}"] p`)
      await select(p1, 2, 9)
      const toolbar = await waitFor(`!!document.querySelector('${TOOLBAR} button[data-ai]')`, 5000)
      await clickSelector(`${TOOLBAR} button[data-ai]`)
      const menu = await phaseIs('menu')
      await snap('kw1-2-menu.png')
      await clickSelector('[data-item="continue"]')
      const picked = await phaseIs('done')
      const pickedSent = sentUser()
      check('★ 고른 글의 AI 메뉴 "이어 쓰기" — 고른 글의 끝까지만 보낸다',
        toolbar && menu && picked && pickedSent.endsWith('<selection>\n첫 회의에서 일정\n</selection>'), JSON.stringify({ toolbar, menu, picked, pickedSent }))
      await clickSelector('[data-testid="ai-edit-below"]')
      const PICKED = [ORIGINAL[0], 'paragraph:이어 쓴 글: 첫 회의에서 일정', ...ORIGINAL.slice(1)]
      const pickedShape = await settled(PICKED)
      check('★ 고른 글은 그대로 두고 그 아래에 넣는다', JSON.stringify(pickedShape) === JSON.stringify(PICKED), JSON.stringify(pickedShape))
      await key('z', MOD)
      check('Ctrl+Z 한 번에 돌아온다(고른 글)', JSON.stringify(await settled(ORIGINAL)) === JSON.stringify(ORIGINAL))

      // ⑤ 빈 페이지 — 부르지 않고 까닭을 말한다
      await openPage(emptyPage, emptyLine)
      check('전제 — 빈 페이지에 캐럿', await caretAt(emptyLine, 0))
      const callsBefore = fakeAi.requests.length
      await slashContinue()
      const nothing = await waitFor(`!!document.querySelector('[data-testid="ai-edit-empty"]')`, 10000)
      const nothingText = await textOf('[data-testid="ai-edit-empty"]')
      await snap('kw1-3-empty.png')
      check('★ 앞에 글이 없으면 "이어 쓸 글이 없습니다" — 공급자를 부르지 않는다',
        nothing && String(nothingText).startsWith('이어 쓸 글이 없습니다') && fakeAi.requests.length === callsBefore, JSON.stringify({ nothing, nothingText }))
      await key('Escape')
      check('Esc 가 닫는다', await waitFor(`!document.querySelector('${BAR}')`, 3000))

      // ⑥ 멈추기 — 받은 데까지를 넣을 수 있다
      await openPage(slowPage, slowLine)
      check('전제 — 느린 페이지의 빈 줄에 캐럿', await caretAt(slowBlank, 0))
      await slashContinue()
      const flowing = await waitFor(`/조각1 /.test(document.querySelector('[data-testid="ai-edit-preview"]')?.textContent ?? '')`, 10000)
      await clickSelector('[data-testid="ai-edit-stop"]')
      const stopped = await phaseIs('stopped')
      const partial = await textOf('[data-testid="ai-edit-preview"]')
      await clickSelector('[data-testid="ai-edit-below"]')
      let slowShape = []
      for (const until = Date.now() + 8000; Date.now() < until;) {
        slowShape = await serverShape(slowPage)
        if ((slowShape[1] ?? '').startsWith('paragraph:조각0')) break
        await sleep(150)
      }
      check('★ 멈추면 받은 데까지 남고 넣을 수 있다',
        flowing && stopped && String(partial).startsWith('조각0') && !String(partial).includes('조각99') && (slowShape[1] ?? '').startsWith('paragraph:조각0'),
        JSON.stringify({ flowing, stopped, partial: String(partial).slice(0, 40), slowShape }))

      // ⑦ 한도 — 체험을 다 쓰면 어느 한도인지 말하고 다시 단추가 없다
      await dbQuery(
        `INSERT INTO ai_usage (id, workspace_id, user_id, feature, status, quota, model, created_at, finished_at)
           SELECT gen_random_uuid(), $1, $2, 'edit', 'completed', 'trial', 'seed', now(), now() FROM generate_series(1, 20)`,
        [ws, boss.userId],
      )
      await openPage(page, p1)
      check('전제 — 빈 줄에 캐럿(한도)', await caretAt(blank, 0))
      const before = fakeAi.requests.length
      await slashContinue()
      const limited = await phaseIs('error')
      const limitText = await textOf('[data-testid="ai-edit-error"]')
      check('★ 한도를 넘으면 말하고 멈춘다 — 다시 단추 없음 · 공급자를 부르지 않는다',
        limited && limitText === '체험 응답을 모두 썼습니다 — 운영자에게 보충을 요청하세요.' && !(await evaluate(`!!document.querySelector('[data-testid="ai-edit-retry"]')`))
          && fakeAi.requests.length === before,
        JSON.stringify({ limited, limitText }))
      await key('Escape')
      check('Esc 가 닫는다 · 문서는 그대로', (await waitFor(`!document.querySelector('${BAR}')`, 3000)) && JSON.stringify(await serverShape()) === JSON.stringify(ORIGINAL))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
