import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const {
    askChat, BASE, browseAs, chatReady, chatSettled, check, clickSelector, createUser, evaluate, joinAs, json, resolveSessionContext,
    savePageBody, sectionIf, sectionThrew, send, session, src, textRun, typeText, waitFor, workspaceId,
  } = e2e

  if (sectionIf('스킬 — AI 대화에서 쓰기 (SK-3 · F-10-19)')) { try {
    // 정본 §3.10 [보강 SK-3]. 규칙(판정 · 프롬프트 · 순환 · 상한 · 기록)은 `chat-skill.db.test.ts` 가 본다. 여기서는 화면: "스킬" 단추 → 고르개 →
    // 칩 → 보낸다 → 메시지에 "사용한 스킬" 칩 · 칩을 지우면 다음 메시지는 스킬 없이(DB 의 skill_id) · 볼 수 없는 스킬은 고르개에 없다 · 지운 스킬은
    // 보낼 때 거절되고 질문 · 칩이 입력란에 남는다 · 375px. 공급자는 러너의 가짜. 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    const { createPage, titleFromPlainText } = await import(src('block/page.ts'))
    const { setPageSkill } = await import(src('block/page-skill.ts'))
    const { trashPage } = await import(src('block/trash.ts'))
    const { asBlockId } = await import(src('ids.ts'))
    const { query: dbQuery } = await import(src('db/pool.ts'))
    const stamp = Date.now()
    const boss = await joinAs(workspaceId, await createUser(`SK-3 소유자 ${stamp}`), 'member')
    const asBoss = { ...json, cookie: `nc_session=${boss.token}` }
    const ws = (await (await fetch(`${BASE}/api/workspaces`, { method: 'POST', headers: asBoss, body: JSON.stringify({ name: `SK-3 ${stamp}` }) })).json()).workspaceId
    const resolvedBoss = await resolveSessionContext(boss.token, ws)
    if (!resolvedBoss.ok) throw new Error(`소유자의 세션을 풀지 못했다: ${resolvedBoss.reason}`)
    const bossCtx = resolvedBoss.context
    const mate = await joinAs(ws, await createUser(`SK-3 멤버 ${stamp}`), 'member')
    const on = await fetch(`${BASE}/api/workspaces/${ws}/ai`, { method: 'PUT', headers: asBoss, body: JSON.stringify({ enabled: true }) })
    if (on.status !== 200) throw new Error(`AI 를 켜지 못했다: ${on.status}`)
    const mkSkill = async (title, line, opts = {}) => {
      const id = (await createPage(bossCtx, { title: titleFromPlainText(title), privateTop: opts.privateTop === true })).id
      const saved = await savePageBody(bossCtx, id, { blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun(line)], properties: {}, format: {}, children: [] }] })
      if (!saved.ok) throw new Error(`본문 준비 실패: ${JSON.stringify(saved)}`)
      await setPageSkill(bossCtx, id, { isSkill: true, description: `${title} 설명` })
      return id
    }
    const skillTitle = `주간 리포트 절차 ${stamp}`
    const skillId = await mkSkill(skillTitle, '매주 월요일에 지난주 일을 표로 정리한다')
    const hiddenTitle = `비공개 스킬 ${stamp}`
    await mkSkill(hiddenTitle, '소유자만 보는 지시', { privateTop: true })
    const goneTitle = `곧 지울 스킬 ${stamp}`
    const goneId = await mkSkill(goneTitle, '지울 예정')

    const AI_URL = `${BASE}/w/${ws}/ai`
    const openSkillPicker = async () => {
      await clickSelector('[data-testid="ai-chat-skill-add"]')
      return waitFor(`!!document.querySelector('[data-testid="ai-chat-skill-picker"]')`, 4000)
    }
    const pickSkill = async (title, id) => {
      await openSkillPicker()
      await clickSelector('[data-testid="ai-chat-skill-picker-input"]')
      await typeText(title)
      await waitFor(`!!document.querySelector('[data-testid="ai-chat-skill-option"][data-page-id="${id}"]')`, 8000)
      await clickSelector(`[data-testid="ai-chat-skill-option"][data-page-id="${id}"]`)
      return waitFor(`document.querySelector('[data-testid="ai-chat-skill"]')?.dataset.pageId === ${JSON.stringify(id)}`, 4000)
    }
    const userSkills = () => dbQuery(
      `SELECT m.skill_id FROM ai_chat_message m JOIN ai_chat_session s ON s.id = m.session_id WHERE s.workspace_id = $1 AND s.user_id = $2 AND m.role = 'user' ORDER BY s.created_at, m.seq`,
      [ws, mate.userId],
    ).then((rows) => rows.map((r) => r.skill_id))
    const userChips = () => evaluate(`[...document.querySelectorAll('[data-testid="ai-chat-message"][data-role="user"]')].map((li) => li.querySelector('[data-testid="ai-chat-message-skill"]')?.textContent ?? null)`)

    try {
      await browseAs(mate.token)
      await send('Page.navigate', { url: AI_URL })
      await chatReady()

      // ① "스킬" 단추 → 고르개 — 볼 수 있는 스킬만(비공개는 찾아도 없다) → 고르면 입력란 위에 칩
      const opened = await openSkillPicker()
      await clickSelector('[data-testid="ai-chat-skill-picker-input"]')
      await typeText(hiddenTitle)
      const hiddenEmpty = await waitFor(`!!document.querySelector('[data-testid="ai-chat-skill-picker-empty"]')`, 8000)
      await evaluate(`document.querySelector('[data-testid="ai-chat-skill-picker-input"]').select()`)
      await typeText(skillTitle)
      const found = await waitFor(`!!document.querySelector('[data-testid="ai-chat-skill-option"][data-page-id="${skillId}"]')`, 8000)
      const desc = await evaluate(`document.querySelector('[data-testid="ai-chat-skill-option"][data-page-id="${skillId}"]')?.textContent.includes(${JSON.stringify(`${skillTitle} 설명`)}) ?? false`)
      await clickSelector(`[data-testid="ai-chat-skill-option"][data-page-id="${skillId}"]`)
      const chip = await waitFor(`document.querySelector('[data-testid="ai-chat-skill"]')?.dataset.pageId === ${JSON.stringify(skillId)}`, 4000)
      const closed = await waitFor(`!document.querySelector('[data-testid="ai-chat-skill-picker"]')`, 3000)
      check('★ "스킬" 단추 → 고르개(볼 수 없는 스킬은 찾아도 없다 · 설명이 보인다) → 고르면 입력란 위에 칩', opened && hiddenEmpty && found && desc && chip && closed,
        JSON.stringify({ opened, hiddenEmpty, found, desc, chip, closed }))

      // ② 보낸다 → 칩이 입력란에서 사라지고 메시지에 "사용한 스킬: 제목" · 질문에 skill_id
      await askChat('이번 주 리포트를 써 줘')
      await chatSettled(1)
      const sent = await userChips()
      const chipGone = await evaluate(`!document.querySelector('[data-testid="ai-chat-skill"]')`)
      const answered = await evaluate(`document.querySelector('[data-testid="ai-chat-message"][data-role="assistant"]')?.textContent.includes('가짜 답') ?? false`)
      check('★ 보내면 메시지에 "사용한 스킬: 제목" 칩(그 스킬로 가는 링크) · 입력란의 칩은 비고 · 질문에 skill_id',
        sent[0] === `사용한 스킬: ${skillTitle}` && chipGone && answered && JSON.stringify(await userSkills()) === JSON.stringify([skillId])
          && await evaluate(`document.querySelector('[data-testid="ai-chat-message-skill"]')?.getAttribute('href') === ${JSON.stringify(`/w/${ws}/${skillId}`)}`),
        JSON.stringify({ sent, chipGone, answered, db: await userSkills() }))

      // ③ 칩을 지우면 다음 메시지는 스킬 없이 간다(질문마다 다시 고른다)
      await pickSkill(skillTitle, skillId)
      await clickSelector('[data-testid="ai-chat-skill-remove"]')
      const removed = await waitFor(`!document.querySelector('[data-testid="ai-chat-skill"]')`, 3000)
      await askChat('스킬 없이 물을게')
      await chatSettled(2)
      const second = await userChips()
      check('★ 칩을 지우면 다음 메시지는 스킬 없이 간다 — 메시지에 스킬 칩이 없고 skill_id 도 비었다', removed && second[1] === null && JSON.stringify(await userSkills()) === JSON.stringify([skillId, null]),
        JSON.stringify({ removed, second, db: await userSkills() }))

      // ④ 지운 스킬 — 보낼 때 거절 · 질문 · 칩이 입력란에 남는다 · 대화에는 적히지 않는다
      await pickSkill(goneTitle, goneId)
      await trashPage(bossCtx, asBlockId(goneId))
      await askChat('지운 스킬로 물을게')
      const refused = await waitFor(`/고른 스킬을 찾을 수 없습니다/.test(document.querySelector('[data-testid="ai-chat-error"]')?.textContent ?? '')`, 10000)
      const kept = await evaluate(`({ input: document.querySelector('[data-testid="ai-chat-input"]')?.value, chip: document.querySelector('[data-testid="ai-chat-skill"]')?.dataset.pageId ?? null,
          users: document.querySelectorAll('[data-testid="ai-chat-message"][data-role="user"]').length })`)
      check('★ 지운 스킬 — 보낼 때 거절 · 말이 뜨고 질문과 칩이 입력란에 남는다 · 메시지는 늘지 않는다(DB 도)',
        refused && kept.input === '지운 스킬로 물을게' && kept.chip === goneId && kept.users === 2 && (await userSkills()).length === 2, JSON.stringify({ refused, kept, db: await userSkills() }))
      await clickSelector('[data-testid="ai-chat-skill-remove"]')

      // ⑤ 375px — 칩 · 고르개 · 메시지의 칩이 화면 안(가로 스크롤 없음)
      await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: false })
      await send('Page.navigate', { url: AI_URL })
      await chatReady()
      await pickSkill(skillTitle, skillId)
      await openSkillPicker()
      const fits = await evaluate(`(() => { const inner = innerWidth; return { inner, scroll: document.documentElement.scrollWidth,
          all: [...document.querySelectorAll('[data-testid="ai-chat-skill-add"], [data-testid="ai-chat-skill"], [data-testid="ai-chat-skill-picker"], [data-testid="ai-chat-skill-picker-input"]')]
            .map((e) => { const r = e.getBoundingClientRect(); return { id: e.dataset.testid, ok: r.width > 0 && r.left >= -1 && r.right <= inner + 1 } }) } })()`)
      await clickSelector('[data-testid="ai-chat-skill-picker-cancel"]')
      await askChat('폰 폭에서 물을게')
      await chatSettled(1)
      const phoneChip = await evaluate(`(() => { const e = document.querySelector('[data-testid="ai-chat-message-skill"]'); const r = e?.getBoundingClientRect()
          return r ? { ok: r.width > 0 && r.left >= -1 && r.right <= innerWidth + 1, scroll: document.documentElement.scrollWidth, inner: innerWidth } : null })()`)
      check('★ 375px — "스킬" 단추 · 칩 · 고르개 · 찾기 칸 · 메시지의 칩이 화면 안(가로 스크롤 없음)',
        fits.scroll <= fits.inner + 1 && fits.all.length === 4 && fits.all.every((f) => f.ok) && phoneChip !== null && phoneChip.ok && phoneChip.scroll <= phoneChip.inner + 1,
        JSON.stringify({ fits, phoneChip }))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride').catch(() => undefined)
      await browseAs(session).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
