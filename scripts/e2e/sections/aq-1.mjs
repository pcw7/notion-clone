import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    BASE, browseAs, check, clickSelector, createUser, evaluate, fakeAi, joinAs, json, key, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, setDark, SHIFT, snap, textOf, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('AI 에게 묻기에 다른 페이지 붙이기 — @ · 칩 · 권한 (AQ-1 · F-10-01)')) { try {
    // 정본 §3.10 [보강 AQ-1]. 이 절이 만든 Free 워크스페이스(체험 20)에서 멤버가 빈 줄의 묻기 창에 다른 페이지를 붙인다. 공급자는 러너가 띄운
    // 가짜 — 받은 메시지를 본다. `@` → 고르개(Esc 는 고르개만) → 키보드로 고르기 → 칩(바깥을 눌러도 안 닫힌다) → 묻기 · 이어서 묻기에 그 글이
    // 간다 → 칩을 빼면 안 간다 → 고른 뒤 권한을 잃으면 빼고 답하며 한 줄로 말한다. 밝게 · 어둡게 · 375px.
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`붙이기의 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `붙이기 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const member = await joinAs(ws, await createUser(`붙이는 멤버 ${stamp}`), 'member')
    const para = (id, text) => ({ id, type: 'paragraph', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
    const makePage = async (title, blocks, extra = {}) => {
      const id = (await (await fetch(`${BASE}/api/workspaces/${ws}/pages`, { method: 'POST', headers: asBoss, body: JSON.stringify({ title, ...extra }) })).json()).page.id
      const saved = await savePageBody(bossCtx, id, { blocks })
      if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
      return id
    }
    const anchor = randomUUID()
    const page = await makePage(`요약을 쓸 곳 ${stamp}`, [para(randomUUID(), '지금 페이지의 글'), para(anchor, '')])
    const notes = await makePage(`붙일 회의록 ${stamp}`, [para(randomUUID(), `회의 결정 ${stamp}: 예산은 삼백`)])
    const lost = await makePage(`잃을 회의록 ${stamp}`, [para(randomUUID(), `사라질 글 ${stamp}`)])
    const must = async (r) => { if (!(await r).ok) throw new Error('권한 준비 실패') }
    await must(aclMod.grantAccess(bossCtx, lost, { type: 'user', id: boss.userId }, 'full_access'))
    await must(aclMod.grantAccess(bossCtx, lost, { type: 'user', id: member.userId }, 'view'))
    await must(aclMod.revokeAccess(bossCtx, lost, { type: 'workspace_everyone' }))
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    check('전제 — 소유자가 AI 를 켠다', on.status === 200, String(on.status))

    const BAR = '[data-testid="ai-ask-bar"]'
    const PICKER = '[data-testid="ai-ask-mention-picker"]'
    const phaseIs = (phase) => waitFor(`document.querySelector('${BAR}')?.dataset.phase === '${phase}'`, 10000)
    const focused = () => evaluate(`document.activeElement?.dataset.testid ?? null`)
    const focusIs = (id) => waitFor(`document.activeElement?.dataset.testid === '${id}'`, 5000)
    const chips = () => evaluate(`[...document.querySelectorAll('[data-testid="ai-ask-mention"]')].map((e) => e.dataset.pageId)`)
    const optionReady = (id) => waitFor(`!!document.querySelector('${PICKER} [data-page-id="${id}"]')
        && document.querySelector('${PICKER} [role="listbox"]').getAttribute('aria-busy') !== 'true'`, 8000)
    const sentMessages = () => fakeAi.requests.at(-1)?.body.messages ?? []
    const attachedMessage = () => sentMessages().find((m) => m.content.startsWith('Other pages the user attached'))?.content ?? null
    /** 진짜 스페이스(글자까지 싣는 keyDown). */
    const space = async () => {
      const base = { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ' ', unmodifiedText: ' ', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
      await sleep(80)
    }
    /** 단추를 누르는 진짜 Enter — 글자가 있어야 click 이 난다. */
    const pressEnter = async () => {
      const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
      await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', unmodifiedText: '\r', ...base })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
    }
    const openBar = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${ws}/${page}` })
      await waitFor(`!!document.querySelector('[data-block-id="${anchor}"] p') && document.querySelector('.blk-editor')?.getAttribute('contenteditable') === 'true'
          && document.querySelector('section[aria-label="본문"]')?.dataset.online === 'true'`, 15000)
      for (let i = 0; i < 6; i += 1) {
        await clickSelector(`[data-block-id="${anchor}"] > *:first-child`)
        if (await waitFor(`document.querySelector('[data-block-id="${anchor}"] p')?.getAttribute('data-ai-hint') === 'true'`, 1500)) break
      }
      await space()
      return (await phaseIs('idle')) && (await focusIs('ai-ask-input'))
    }
    /** `@` 를 쳐서 고르개를 열고 제목으로 찾아 Enter. */
    const pickByKeyboard = async (title, id) => {
      await typeText('@')
      await focusIs('ai-ask-mention-picker-input')
      await typeText(title)
      await optionReady(id)
      await key('Enter')
      return focusIs(await evaluate(`document.querySelector('[data-testid="ai-ask-followup"]') ? 'ai-ask-followup' : 'ai-ask-input'`))
    }
    const askByKeyboard = async (question) => {
      await typeText(question)
      await key('Enter')
      return phaseIs('done')
    }
    /** 화면 안에 드는가 — 가로 스크롤 없음 · 창 안의 것이 모두. */
    const fits = () => evaluate(`(() => { const inner = innerWidth
        const out = [...document.querySelectorAll('${BAR}, ${BAR} [data-testid]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.left < -1 || r.right > inner + 1) })
        return { inner, scroll: document.documentElement.scrollWidth, out: out.map((e) => e.dataset.testid) } })()`)
    const photograph = async (name) => {
      for (const [suffix, dark, width] of [['light', false, 0], ['dark', true, 0], ['375', false, 375], ['375-dark', true, 375]]) {
        await setDark(dark)
        if (width > 0) {
          await send('Emulation.setDeviceMetricsOverride', { width, height: 812, deviceScaleFactor: 1, mobile: false })
          await sleep(300)
          const f = await fits()
          check(`★ ${name} — 375px 에서 넘치지 않는다(${suffix})`, f.scroll <= f.inner + 1 && f.out.length === 0, JSON.stringify(f))
        }
        await snap(`aq1-${name}-${suffix}.png`)
        if (width > 0) await send('Emulation.clearDeviceMetricsOverride')
      }
      await setDark(false)
    }

    try {
      await browseAs(member.token)
      check('전제 — 빈 줄의 스페이스가 묻기 창을 연다', await openBar())

      // ① `@` — 글자는 지워지고 고르개가 열린다 · Esc 는 고르개만 닫는다
      await typeText('@')
      const pickerOpen = await focusIs('ai-ask-mention-picker-input')
      const inputAfterAt = await evaluate(`document.querySelector('[data-testid="ai-ask-input"]')?.value ?? null`)
      check('★ 낱말 머리의 @ 가 고르개를 연다 — @ 글자는 입력에 남지 않는다', pickerOpen && inputAfterAt === '', JSON.stringify({ pickerOpen, inputAfterAt }))
      await optionReady(notes)
      check('고르개에 지금 페이지는 없다 — 이미 들어간다', await evaluate(`!document.querySelector('${PICKER} [data-page-id="${page}"]')`))
      await photograph('picker')
      await evaluate(`document.querySelector('[data-testid="ai-ask-mention-picker-input"]').focus()`)
      await key('Escape')
      const closed = await waitFor(`!document.querySelector('${PICKER}')`, 3000)
      check('★ 고르개의 Esc 는 고르개만 닫는다 — 창은 그대로 · 포커스는 질문 칸',
        closed && (await focusIs('ai-ask-input')) && (await evaluate(`!!document.querySelector('${BAR}')`)), JSON.stringify({ closed, focus: await focused() }))

      // ② 키보드만으로 고르기 → 칩 · 칩이 있으면 바깥을 눌러도 닫히지 않는다
      const back = await pickByKeyboard(`붙일 회의록 ${stamp}`, notes)
      check('★ 키보드로 고르면 칩이 서고 포커스가 질문 칸으로 돌아온다', back && JSON.stringify(await chips()) === JSON.stringify([notes]), JSON.stringify({ back, chips: await chips() }))
      await clickSelector(`[data-block-id="${anchor}"] > *:first-child`)
      await sleep(300)
      check('★ 칩이 있으면 빈 질문이어도 바깥을 눌러 닫히지 않는다', await evaluate(`!!document.querySelector('${BAR}')`))
      await photograph('chips')
      await clickSelector('[data-testid="ai-ask-input"]')

      // ③ 묻기 · 이어서 묻기 — 붙인 페이지의 글이 간다
      const first = await askByKeyboard('요약해 줘')
      check('★ 묻기 — 가짜 서버가 받은 메시지에 붙인 페이지의 글과 지금 페이지의 글이 있다',
        first && String(attachedMessage()).includes(`회의 결정 ${stamp}: 예산은 삼백`) && String(attachedMessage()).includes(`title="붙일 회의록 ${stamp}"`)
          && sentMessages()[1].content.includes('지금 페이지의 글') && sentMessages()[0].content.includes('Other pages attached by the user'),
        JSON.stringify(sentMessages()).slice(0, 700))
      await focusIs('ai-ask-followup')
      const second = await askByKeyboard('더 짧게')
      check('★ 이어서 묻기에도 칩과 글이 간다', second && String(attachedMessage()).includes(`회의 결정 ${stamp}`) && (await chips()).length === 1, String(attachedMessage()))

      // ④ 칩을 키보드로 뺀다 → 글이 가지 않는다
      await focusIs('ai-ask-followup')
      await key('Tab', SHIFT)
      const onRemove = await focused()
      await pressEnter()
      const removed = await waitFor(`!document.querySelector('[data-testid="ai-ask-mention"]')`, 3000)
      check('★ Shift+Tab · Enter 로 칩을 뺀다 — 포커스는 질문 칸으로', onRemove === 'ai-ask-mention-remove' && removed && (await focusIs('ai-ask-followup')),
        JSON.stringify({ onRemove, removed, focus: await focused() }))
      const third = await askByKeyboard('한 번 더')
      check('★ 칩을 빼면 그 글이 가지 않는다 · 안내도 없다',
        third && attachedMessage() === null && !JSON.stringify(sentMessages()).includes('회의 결정')
          && !(await evaluate(`!!document.querySelector('[data-testid="ai-ask-skipped"]')`)),
        JSON.stringify(sentMessages()).slice(0, 700))

      // ⑤ 단추로 고른 뒤 권한을 잃는다 — 빼고 답하며 한 줄
      await clickSelector('[data-testid="ai-ask-mention-add"]')
      await focusIs('ai-ask-mention-picker-input')
      await typeText(`잃을 회의록 ${stamp}`)
      await optionReady(lost)
      await clickSelector(`${PICKER} [data-page-id="${lost}"]`)
      await waitFor(`!document.querySelector('${PICKER}')`, 3000)
      check('전제 — 단추로 연 고르개에서 고른다', JSON.stringify(await chips()) === JSON.stringify([lost]), JSON.stringify(await chips()))
      await must(aclMod.revokeAccess(bossCtx, lost, { type: 'user', id: member.userId }))
      await focusIs('ai-ask-followup')
      const fourth = await askByKeyboard('다시 정리해 줘')
      const skipped = await textOf('[data-testid="ai-ask-skipped"]')
      check('★ 고른 뒤 권한을 잃으면 빼고 답하고 한 줄로 말한다 — 그 글은 가지 않는다',
        fourth && skipped === '붙인 페이지 1개를 읽을 수 없어 빼고 답했습니다' && !JSON.stringify(sentMessages()).includes('사라질 글'),
        JSON.stringify({ fourth, skipped }))
      await snap('aq1-skipped-light.png')
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await setDark(false).catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
