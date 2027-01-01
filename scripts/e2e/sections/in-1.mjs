import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, fakeAi, joinAs, json, key, photos,
    pressEnter, resolveSessionContext, savePageBody, sectionIf, sectionThrew, send, session, setDark, SHIFT, snap, textOf, textRun,
    waitFor, waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('페이지 메뉴에서 내 AI 지시로 쓰기 (IN-1 · F-10-22)')) { try {
    // 정본 §3.10 [보강 IN-1]. 이 절이 만든 워크스페이스에서 멤버 한 사람이 페이지 "···" 로 지시문을 정한다(공급자는 러너의 가짜). 페이지를 열
    // 때는 묻지 않고 메뉴를 열 때 받는다 → 정하면 알림(남이 고칠 수 있다) → 대화의 요청에 그 글 → 긴 페이지에서는 바꿀지 묻고(취소 = 그대로)
    // 바꾸면 "앞 1,500자만" → 설정에도 같은 안내 → 해제 → 키보드만으로 → 게스트 · AI 가 꺼진 곳에는 줄이 없다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`지시의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `내 지시 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const mate = await joinAs(ws, await createUser(`지시의 멤버 ${stamp}`), 'member')
    const guest = await joinAs(ws, await createUser(`지시의 손님 ${stamp}`), 'guest')
    const mkPage = async (title, lines) => {
      const id = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title }) })).json()).page.id
      const saved = await savePageBody(bossCtx, id, { blocks: lines.map((t) => ({ id: randomUUID(), type: 'paragraph', title: [textRun(t)], properties: {}, format: {}, children: [] })) })
      if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
      return id
    }
    const rulesTitle = `해적 말투 ${stamp}`
    const rules = await mkPage(rulesTitle, ['해적 말투로 답한다'])
    const long = await mkPage(`긴 지시 ${stamp}`, Array.from({ length: 20 }, (_, i) => `${i}번 규칙 — ${'가'.repeat(100)}`))
    const granted = await aclMod.grantAccess(bossCtx, rules, { type: 'user', id: guest.userId }, 'view')
    if (!granted.ok) throw new Error(`손님에게 권한을 주지 못했다: ${JSON.stringify(granted)}`)

    const ITEM = '[data-testid="page-ai-instructions"]'
    const CONFIRM = '[data-testid="ai-instructions-confirm"]'
    const NOTICE = '[data-testid="ai-instructions-notice"]'
    const pointed = async () => (await dbQuery(`SELECT instructions_page_id AS id FROM ai_user_setting WHERE workspace_id = $1 AND user_id = $2`, [ws, mate.userId]))[0]?.id ?? null
    const asked = () => evaluate(`performance.getEntriesByType('resource').filter((e) => e.name.includes('/ai/instructions')).length`)
    const open = async (page) => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${page}` })
      await waitFor(`location.pathname === '/w/${ws}/${page}'`, 10000)
      return waitHydrated('[data-testid="page-menu"]', 15000)
    }
    const itemReady = () => waitFor(`(() => { const b = document.querySelector('${ITEM}'); return !!b && !b.disabled && b.offsetParent !== null })()`, 10000)
    const openMenu = async () => {
      await clickSelector('[data-testid="page-menu"]')
      return itemReady()
    }
    const noticeText = async (part) => {
      await waitFor(`(document.querySelector('${NOTICE}')?.textContent ?? '').includes(${JSON.stringify(part)})`, 10000)
      return String(await textOf(NOTICE))
    }
    const focused = () => evaluate(`document.activeElement?.dataset?.testid ?? ''`)
    /** 사진 — 밝게 · 어둡게 · 375px(사진 폴더를 준 판에서만). */
    const shots = async (name) => {
      if (photos === '') return
      await snap(`in1-${name}-light.png`)
      await setDark(true)
      await snap(`in1-${name}-dark.png`)
      await setDark(false)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 740, deviceScaleFactor: 1, mobile: false })
      await snap(`in1-${name}-375.png`)
      await send('Emulation.clearDeviceMetricsOverride')
      await sleep(200)
    }

    try {
      const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
      check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))
      await browseAs(mate.token)

      // ① 메뉴로 정하기
      await open(rules)
      await sleep(500)
      const before = await asked()
      const ready = await openMenu()
      const label = await textOf(ITEM)
      const after = await asked()
      check('★ 페이지를 열 때는 묻지 않고 메뉴를 열 때 받는다 · "내 AI 지시로 쓰기"', ready && before === 0 && after === 1 && label === '내 AI 지시로 쓰기', JSON.stringify({ ready, before, after, label }))
      await shots('menu')
      await clickSelector(ITEM)
      const set = await noticeText('정했습니다')
      await shots('notice-shared')
      check('★ 정한 뒤 알림 — 정했다 · 남이 고칠 수 있다(설정의 경고와 같은 글) · 짧은 글에는 길이 안내가 없다 · 저장됐다',
        set.includes('이 페이지를 내 AI 지시로 정했습니다.') && set.includes('다른 사람이 이 페이지를 고치면 내 AI 의 행동이 바뀝니다') && !set.includes('1,500자') && (await pointed()) === rules,
        JSON.stringify({ set }))

      // ② 대화가 그 글을 싣는다
      await send('Page.navigate', { url: `${BASE}/w/${ws}/ai` })
      await chatReady()
      await askChat('[echo] 지시 확인')
      await chatSettled(1)
      const second = fakeAi.requests.at(-1)?.body.messages?.[1]
      check('★ 대화에서 가짜 서버가 받은 메시지에 그 페이지의 글이 있다',
        second?.role === 'user' && String(second.content).includes('<standing_instructions>\n해적 말투로 답한다\n</standing_instructions>'),
        JSON.stringify({ second: String(second?.content).slice(0, 200) }))

      // ③ 다른 페이지에서 — 묻는다 · 취소하면 그대로
      await open(long)
      await openMenu()
      await clickSelector(ITEM)
      const askedFirst = await waitFor(`!!document.querySelector('${CONFIRM}')`, 8000)
      const question = String(await textOf(CONFIRM))
      await shots('confirm')
      await clickSelector('[data-testid="ai-instructions-confirm-no"]')
      const cancelled = await waitFor(`!document.querySelector('${CONFIRM}')`, 5000)
      await sleep(400)
      check('★ 다른 페이지가 지시문이면 묻는다 · 취소하면 그대로',
        askedFirst && question.includes(`지금 지시문은 "${rulesTitle}" 입니다. 이 페이지로 바꿀까요?`) && cancelled && (await pointed()) === rules,
        JSON.stringify({ askedFirst, question, cancelled }))

      await openMenu()
      await clickSelector(ITEM)
      await waitFor(`!!document.querySelector('${CONFIRM}')`, 8000)
      await clickSelector('[data-testid="ai-instructions-confirm-yes"]')
      const swapped = await noticeText('정했습니다')
      await shots('notice-long')
      check('★ 바꾸면 그 페이지 · 1,500자를 넘으면 알림에 말한다', swapped.includes('글이 길어 앞 1,500자만 씁니다.') && (await pointed()) === long, JSON.stringify({ swapped }))

      // ④ 설정에도 같은 안내
      await send('Page.navigate', { url: `${BASE}/w/${ws}/settings?s=workspace.ai` })
      await waitFor(`document.querySelector('[data-testid="ai-instructions"]')?.dataset.state === 'ok'`, 15000)
      const inSettings = String(await textOf('[data-testid="ai-instructions-long"]'))
      await evaluate(`document.querySelector('[data-testid="ai-instructions"]')?.scrollIntoView({ block: 'center' })`)
      await shots('settings')
      check('★ 설정 화면도 길다고 말한다', inSettings === '글이 길어 앞 1,500자만 씁니다.', inSettings)

      // ⑤ 해제
      await open(long)
      await openMenu()
      const mineLabel = await textOf(ITEM)
      await clickSelector(ITEM)
      const clearedNotice = await noticeText('해제했습니다')
      check('★ 지시문인 페이지에는 "내 AI 지시 해제" — 누르면 묻지 않고 해제',
        mineLabel === '내 AI 지시 해제' && clearedNotice === '내 AI 지시를 해제했습니다.' && (await pointed()) === null && (await evaluate(`!document.querySelector('${CONFIRM}')`)),
        JSON.stringify({ mineLabel, clearedNotice }))

      // ⑥ 키보드만으로 — 먼저 rules 를 정해 두고 long 에서 바꾼다
      const viaKeys = async () => {
        await evaluate(`document.querySelector('[data-testid="page-menu"]')?.focus()`)
        await pressEnter()
        await itemReady()
        for (let i = 0; i < 40 && (await focused()) !== 'page-ai-instructions'; i += 1) await key('Tab')
        const reached = (await focused()) === 'page-ai-instructions'
        await pressEnter()
        return reached
      }
      await open(rules)
      const reachedFirst = await viaKeys()
      await noticeText('정했습니다')
      const backFocus = await focused()
      check('★ 키보드만 — 메뉴를 열어 Tab 으로 닿고 Enter 로 정한다 · 포커스는 "···" 로',
        reachedFirst && (await pointed()) === rules && backFocus === 'page-menu', JSON.stringify({ reachedFirst, backFocus }))

      await open(long)
      await viaKeys()
      await waitFor(`!!document.querySelector('${CONFIRM}')`, 8000)
      const onCancel = await waitFor(`document.activeElement?.dataset?.testid === 'ai-instructions-confirm-no'`, 5000)
      await key('Escape')
      const escaped = await waitFor(`!document.querySelector('${CONFIRM}')`, 5000)
      await sleep(400)
      check('★ 확인 창 — 포커스는 "취소" · Escape 는 취소(그대로)',
        onCancel && escaped && (await pointed()) === rules && (await focused()) === 'page-menu', JSON.stringify({ onCancel, escaped }))

      await viaKeys()
      await waitFor(`document.activeElement?.dataset?.testid === 'ai-instructions-confirm-no'`, 8000)
      await key('Tab', SHIFT)
      const onYes = (await focused()) === 'ai-instructions-confirm-yes'
      await pressEnter()
      await noticeText('정했습니다')
      check('★ 확인 창 — 키보드로 "바꾸기"', onYes && (await pointed()) === long, JSON.stringify({ onYes }))

      // ⑦ 게스트 · AI 가 꺼진 곳에는 줄이 없다(카드는 늘 DOM 에 있다 — 서버 렌더를 본다)
      await browseAs(guest.token)
      await open(rules)
      const forGuest = await evaluate(`({ menu: !!document.querySelector('[data-testid="page-menu-list"]'), item: !!document.querySelector('${ITEM}'), at: location.pathname, text: document.body.textContent.slice(0, 200) })`)
      check('★ 게스트에게는 없다', forGuest.menu && !forGuest.item, JSON.stringify(forGuest))
      const off = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: false }) })
      await browseAs(mate.token)
      await open(rules)
      const whenOff = await evaluate(`({ menu: !!document.querySelector('[data-testid="page-menu-list"]'), item: !!document.querySelector('${ITEM}') })`)
      check('★ AI 가 꺼진 워크스페이스에는 없다', off.status === 200 && whenOff.menu && !whenOff.item, JSON.stringify({ status: off.status, ...whenOff }))
    } finally {
      await browseAs(session)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
