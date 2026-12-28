import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, click, clickSelector, createUser, ctx, dateMentionRun, evaluate, joinAs, key, line, saveBody, sectionIf,
    sectionThrew, send, session, textRun, typeText, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('RM-1 날짜 멘션 칩 (F-01-19 · F-11-10 의 앞 단계)')) { try {
    // `@내` → "내일" 후보 → Enter → 칩 "@내일"(data-date 는 브라우저 기준 내일) · 새로고침 뒤에도 같다 · 칩을 눌러 날짜를 바꾸면 라벨이 바뀌고
    // 새로고침 뒤에도 남는다 · 보기만 하는 사람은 눌러도 고르개가 안 열린다 · 공개 페이지는 절대 날짜(보는 사람의 "오늘" 이 달라서).
    // 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const { publishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `날짜 멘션 ${stamp}` }) })).json()).page.id
    const block = randomUUID()
    const seeded = randomUUID()
    const pad = (n) => String(n).padStart(2, '0')
    const now = new Date()
    const todayYmd = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    await saveBody(page, {
      blocks: [
        { id: block, type: 'paragraph', title: [textRun('마감 ')], properties: {}, format: {}, children: [] },
        { id: seeded, type: 'paragraph', title: [textRun('오늘 일정 '), dateMentionRun({ start: todayYmd })], properties: {}, format: {}, children: [] },
      ],
    })
    const CHIP = `[data-block-id="${block}"] .blk-mention-date`
    const SEEDED = `[data-block-id="${seeded}"] .blk-mention-date`
    const POP_INPUT = '[data-testid="date-mention-input"]'
    const chipText = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? '(없음)'`)
    const chipDate = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.dataset.date ?? '(없음)'`)
    const tomorrow = await evaluate(`(() => { const d = new Date(); d.setDate(d.getDate() + 1); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) })()`)
    const reopen = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-block-id="${block}"]') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitSteady(`[data-block-id="${block}"]`)
    }

    await reopen()
    const box = await line(block)
    await click(box.x + 4, box.y + box.h / 2)
    await key('End')

    // ① `@내` → "내일" 후보(날짜 묶음이 사람 · 페이지 위에) → Enter → 칩
    for (const ch of '@내') await typeText(ch)
    check('★ @내 — 날짜 묶음에 "내일" 후보가 뜬다(data-date 는 브라우저 기준 내일)',
      await waitFor(`document.querySelector('[data-testid="mention-date-option"]')?.dataset.date === ${JSON.stringify(tomorrow)}
          && (document.querySelector('[role="listbox"][aria-label="멘션"]')?.textContent ?? '').includes('내일')`, 8000),
      String(await evaluate(`document.querySelector('[role="listbox"][aria-label="멘션"]')?.textContent ?? '(없음)'`)))
    await key('Enter')
    check('★ Enter — 칩이 "@내일" · data-mention-type=date · data-date 는 내일',
      await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.textContent === '@내일'
          && document.querySelector(${JSON.stringify(CHIP)}).dataset.mentionType === 'date'
          && document.querySelector(${JSON.stringify(CHIP)}).dataset.date === ${JSON.stringify(tomorrow)}`, 5000),
      `${await chipText(CHIP)} / ${await chipDate(CHIP)} / ${tomorrow}`)
    check('팝업은 닫힌다', await waitFor(`!document.querySelector('[role="listbox"][aria-label="멘션"]')`, 3000))
    check('칩의 title 은 전체 날짜다', (await evaluate(`document.querySelector(${JSON.stringify(CHIP)})?.title ?? ''`)).includes('년'),
      String(await evaluate(`document.querySelector(${JSON.stringify(CHIP)})?.title ?? '(없음)'`)))
    await sleep(900)

    // ② 새로고침 뒤에도 같다(서버에 저장된 노드 · 라벨은 그리는 쪽이 만든다)
    await reopen()
    check('★ 새로고침 뒤에도 "@내일" · data-date 가 같다',
      await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.textContent === '@내일' && document.querySelector(${JSON.stringify(CHIP)}).dataset.date === ${JSON.stringify(tomorrow)}`, 8000),
      `${await chipText(CHIP)} / ${await chipDate(CHIP)}`)
    check('심어 둔 오늘의 칩은 "@오늘" 로 그린다', (await chipText(SEEDED)) === '@오늘', await chipText(SEEDED))

    // ③ 칩을 눌러 날짜를 바꾼다 — 고르개 → 라벨 → 새로고침 뒤에도
    const NEXT = '2031-03-14'
    await clickSelector(CHIP)
    check('★ 칩을 누르면 날짜 고르개가 열린다(지금 값)',
      await waitFor(`document.querySelector(${JSON.stringify(POP_INPUT)})?.value === ${JSON.stringify(tomorrow)}`, 5000),
      String(await evaluate(`document.querySelector(${JSON.stringify(POP_INPUT)})?.value ?? '(없음)'`)))
    // 키보드로 칸을 칠 때 칸마다 change 가 난다 — change 는 들고만 있고 저장하지 않는다(Esc 는 취소)
    const setPicker = (value) => evaluate(`(() => { const i = document.querySelector(${JSON.stringify(POP_INPUT)}); i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await setPicker('2030-01-02')
    await sleep(500)
    check('★ change 만으로는 저장하지 않는다 — 라벨 그대로 · 고르개는 열려 있다',
      (await chipText(CHIP)) === '@내일' && (await evaluate(`!!document.querySelector(${JSON.stringify(POP_INPUT)})`)),
      `${await chipText(CHIP)}`)
    await key('Escape')
    await sleep(900)
    await reopen()
    check('★ Esc 는 취소다 — 닫히고 라벨 그대로 · 새로고침 뒤에도 그대로',
      (await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.textContent === '@내일'`, 5000)) && !(await evaluate(`!!document.querySelector(${JSON.stringify(POP_INPUT)})`)),
      `${await chipText(CHIP)}`)
    await clickSelector(CHIP)
    await waitFor(`!!document.querySelector(${JSON.stringify(POP_INPUT)})`, 5000)
    await setPicker(NEXT)
    await sleep(500)
    check('Enter 전에는 라벨 그대로', (await chipText(CHIP)) === '@내일', await chipText(CHIP))
    await key('Enter')
    check('★ Enter 로 저장한다 — 라벨이 바뀌고(다른 해 → "2031년 3월 14일") 고르개가 닫힌다',
      await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.textContent === '@2031년 3월 14일'
          && document.querySelector(${JSON.stringify(CHIP)}).dataset.date === ${JSON.stringify(NEXT)} && !document.querySelector(${JSON.stringify(POP_INPUT)})`, 5000),
      `${await chipText(CHIP)} / ${await chipDate(CHIP)}`)
    await sleep(900)
    await reopen()
    check('★ 새로고침 뒤에도 바뀐 날짜가 남는다',
      await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.textContent === '@2031년 3월 14일' && document.querySelector(${JSON.stringify(CHIP)}).dataset.date === ${JSON.stringify(NEXT)}`, 8000),
      `${await chipText(CHIP)} / ${await chipDate(CHIP)}`)
    // Esc · 바깥 누르기로 닫힌다
    await clickSelector(CHIP)
    const opened = await waitFor(`!!document.querySelector(${JSON.stringify(POP_INPUT)})`, 5000)
    await key('Escape')
    const closedByEsc = await waitFor(`!document.querySelector(${JSON.stringify(POP_INPUT)})`, 3000)
    await clickSelector(CHIP)
    const openedAgain = await waitFor(`!!document.querySelector(${JSON.stringify(POP_INPUT)})`, 5000)
    await clickSelector(`[data-block-id="${seeded}"] > *:first-child`)
    const closedByOutside = await waitFor(`!document.querySelector(${JSON.stringify(POP_INPUT)})`, 3000)
    check('Esc · 바깥 누르기로 닫힌다 — 값은 그대로', opened && closedByEsc && openedAgain && closedByOutside && (await chipDate(CHIP)) === NEXT,
      JSON.stringify({ opened, closedByEsc, openedAgain, closedByOutside, date: await chipDate(CHIP) }))

    // ④ 보기만 하는 사람 — 눌러도 고르개가 안 열린다(칩은 보인다)
    const viewer = await joinAs(workspaceId, await createUser(`날짜 멘션 보기만 ${stamp}`), 'member')
    const restricted = [
      await aclMod.stopInheriting(ctx, page),
      await aclMod.grantAccess(ctx, page, { type: 'user', id: ctx.userId }, 'full_access'),
      await aclMod.grantAccess(ctx, page, { type: 'user', id: viewer.userId }, 'view'),
      await aclMod.revokeAccess(ctx, page, { type: 'workspace_everyone', id: null }),
    ].every((r) => r.ok)
    try {
      await browseAs(viewer.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      const shown = await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.textContent === '@2031년 3월 14일'`, 15000)
      await waitSteady(CHIP)
      const readOnly = await evaluate(`document.querySelector('.ProseMirror')?.getAttribute('contenteditable') !== 'true'`)
      await clickSelector(CHIP)
      await sleep(600)
      const popped = await evaluate(`!!document.querySelector(${JSON.stringify(POP_INPUT)})`)
      check('★ 보기만 하는 사람은 칩이 보이되 눌러도 고르개가 열리지 않는다', restricted && shown && readOnly && !popped,
        JSON.stringify({ restricted, shown, readOnly, popped }))
    } finally {
      await browseAs(session)
    }

    // ⑤ 공개 페이지 — 절대 날짜(보는 사람의 "오늘" 이 달라서 오늘 · 내일을 쓰지 않는다)
    const published = await publishPage(ctx, page)
    const token = published.ok ? published.value.token : null
    const html = token === null ? '' : await (await fetch(`${BASE}/p/${token}`)).text()
    const todayAbs = `${now.getFullYear()}년 ${now.getMonth() + 1}월 ${now.getDate()}일`
    check('★ 공개 페이지는 날짜 칩을 절대 날짜로 그린다 — "2031년 3월 14일" · 오늘 일정은 "오늘" 이 아니라 날짜',
      html.includes('>2031년 3월 14일<') && html.includes(`>${todayAbs}<`) && !html.includes('>오늘<') && !html.includes('>내일<'),
      JSON.stringify({ published: published.ok, fixed: html.includes('>2031년 3월 14일<'), today: html.includes(`>${todayAbs}<`) }))

    // ⑥ 바깥 누르기로 저장한다(change 로 들고 있던 값을 한 번만 쓴다)
    await reopen()
    await clickSelector(CHIP)
    await waitFor(`!!document.querySelector(${JSON.stringify(POP_INPUT)})`, 5000)
    await setPicker('2032-05-06')
    await sleep(400)
    const heldOnly = (await chipText(CHIP)) === '@2031년 3월 14일'
    await clickSelector(`[data-block-id="${seeded}"] > *:first-child`)
    check('★ 바깥 누르기로 저장한다 — change 만일 때는 그대로였고 누르면 "2032년 5월 6일" · 고르개가 닫힌다',
      heldOnly && (await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.dataset.date === '2032-05-06' && !document.querySelector(${JSON.stringify(POP_INPUT)})`, 5000)),
      `${heldOnly} / ${await chipText(CHIP)}`)
  } catch (thrown) { await sectionThrew(thrown) } }
}
