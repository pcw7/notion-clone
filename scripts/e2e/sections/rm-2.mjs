import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, click, clickSelector, createUser, ctx, dateMentionRun, evaluate, joinAs, key, line, saveBody, sectionIf,
    sectionThrew, send, session, textRun, typeText, waitFor, waitSteady, workspaceId,
  } = e2e

  if (sectionIf('RM-2 본문 날짜 칩의 리마인더 (F-11-10)')) { try {
    // `@remind내일` → "리마인더: 내일 오전 9시" 후보 → Enter → 칩에 종(data-reminder) · 서버에 리마인더 행(property_id 없음 · 쓴 사람) · 칩을 눌러 "1일 전" 을
    // 고르고 Enter → 리드가 바뀐다 · 새로고침 뒤에도 종 · "리마인더 없음" 으로 바꾸면 종과 행이 사라진다 · 지난 칩은 data-reminder-past · 보기만 하는 사람은
    // 종은 보이고 고를 수 없다 · 공개 페이지에는 종도 리마인더 값도 없다. 자기 데이터를 스스로 만든다 — E2E_ONLY 로 홀로 돈다.
    const stamp = Date.now()
    const aclMod = await import(new URL('../../../src/lib/permissions/acl.ts', import.meta.url).href)
    const { publishPage } = await import(new URL('../../../src/lib/publish/public-link.ts', import.meta.url).href)
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const page = (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `날짜 칩 종 ${stamp}` }) })).json()).page.id
    const block = randomUUID()
    const seeded = randomUUID()
    const withReminder = (start, lead) => {
      const run = dateMentionRun({ start })
      return { ...run, mention: { ...run.mention, reminder: { lead_minutes: lead, time_zone: 'Asia/Seoul' } } }
    }
    await saveBody(page, {
      blocks: [
        { id: block, type: 'paragraph', title: [textRun('마감 ')], properties: {}, format: {}, children: [] },
        { id: seeded, type: 'paragraph', title: [textRun('지난 '), withReminder('2020-01-01', 0), textRun(' 먼 '), withReminder('2099-06-15', 1440)], properties: {}, format: {}, children: [] },
      ],
    })
    const CHIP = `[data-block-id="${block}"] .blk-mention-date`
    const PAST = `[data-block-id="${seeded}"] .blk-mention-date[data-date="2020-01-01"]`
    const chipText = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? '(없음)'`)
    const POP_INPUT = '[data-testid="date-mention-input"]'
    const POP_SELECT = '[data-testid="date-mention-reminder"]'
    const attr = (sel, name) => evaluate(`document.querySelector(${JSON.stringify(sel)})?.getAttribute(${JSON.stringify(name)}) ?? null`)
    const rows = () => dbQuery(`SELECT block_id, property_id, lead_minutes, created_by, recipient_ids, fired_at FROM reminder WHERE page_id = $1 AND block_id = $2`, [page, block])
    const rowsBecome = async (predicate, ms = 8000) => {
      const until = Date.now() + ms
      let last = []
      while (Date.now() < until) { last = await rows(); if (predicate(last)) return { ok: true, last }; await sleep(250) }
      return { ok: false, last }
    }
    const reopen = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      await waitFor(`!!document.querySelector('[data-block-id="${block}"]') && document.querySelector('.ProseMirror')?.getAttribute('contenteditable') === 'true'`, 15000)
      await waitSteady(`[data-block-id="${block}"]`)
    }
    // 고르개의 리드를 고르고(select 의 change) Enter — 한 트랜잭션으로 쓴다
    const pickLead = async (value) => {
      await evaluate(`(() => { const s = document.querySelector(${JSON.stringify(POP_SELECT)}); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
      await key('Enter')
    }

    await reopen()
    check('심어 둔 지난 칩은 종 · 지남(data-reminder-past) · 먼 날짜의 칩은 종만',
      (await attr(PAST, 'data-reminder')) === 'true' && (await attr(PAST, 'data-reminder-past')) === 'true'
        && (await evaluate(`(() => { const c = document.querySelectorAll('[data-block-id="${seeded}"] .blk-mention-date')[1]; return c?.dataset.reminder === 'true' && c.dataset.reminderPast === undefined })()`)),
      JSON.stringify({ past: await attr(PAST, 'data-reminder-past') }))
    check('종은 CSS 글리프다(::after) — 글자 칸을 늘리지 않는다', (await chipText(PAST)).startsWith('@') && !(await chipText(PAST)).includes('🔔'),
      String(await chipText(PAST)))

    // ① `@remind내일` → "리마인더: 내일 오전 9시" 후보 → Enter → 종 · 행
    const box = await line(block)
    await click(box.x + 4, box.y + box.h / 2)
    await key('End')
    for (const ch of '@remind내일') await typeText(ch)
    check('★ @remind내일 — "리마인더: 내일 오전 9시" 후보가 뜬다',
      await waitFor(`(document.querySelector('[data-testid="mention-remind-option"]')?.textContent ?? '').includes('리마인더: 내일 오전 9시')`, 8000),
      String(await evaluate(`document.querySelector('[role="listbox"][aria-label="멘션"]')?.textContent ?? '(없음)'`)))
    await key('Enter')
    check('★ Enter — 칩에 종이 선다(data-reminder · 리드 0)',
      await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.dataset.reminder === 'true' && document.querySelector(${JSON.stringify(CHIP)}).dataset.reminderLead === '0'`, 5000),
      `${await attr(CHIP, 'data-reminder')} / ${await attr(CHIP, 'data-reminder-lead')}`)
    const made = await rowsBecome((r) => r.length === 1)
    check('★ 서버에 리마인더 행이 생겼다 — 본문 칩(property_id 없음) · 그 블록 · 받는 사람은 쓴 사람',
      made.ok && made.last[0].property_id === null && made.last[0].block_id === block && made.last[0].lead_minutes === 0
        && made.last[0].created_by === ctx.userId && made.last[0].recipient_ids.length === 1 && made.last[0].recipient_ids[0] === ctx.userId,
      JSON.stringify(made.last))

    // ② 칩을 눌러 "1일 전" — 목록은 날짜만의 리드
    await waitSteady(CHIP)
    await clickSelector(CHIP)
    check('★ 칩을 누르면 고르개에 리마인더 고르기가 있다 — 지금 값은 "당일 오전 9시" · 목록은 날짜만의 리드',
      await waitFor(`(() => { const s = document.querySelector(${JSON.stringify(POP_SELECT)}); return !!s && s.value === '0'
          && JSON.stringify([...s.options].map((o) => o.textContent)) === JSON.stringify(['리마인더 없음', '당일 오전 9시', '1일 전', '2일 전', '1주 전']) })()`, 5000),
      String(await evaluate(`JSON.stringify([...(document.querySelector(${JSON.stringify(POP_SELECT)})?.options ?? [])].map((o) => o.textContent))`)))
    await pickLead('1440')
    check('★ "1일 전" + Enter — 리드가 1440 으로 바뀌고 고르개가 닫힌다',
      await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.dataset.reminderLead === '1440' && !document.querySelector(${JSON.stringify(POP_SELECT)})`, 5000),
      String(await attr(CHIP, 'data-reminder-lead')))
    const moved = await rowsBecome((r) => r.length === 1 && r[0].lead_minutes === 1440)
    check('서버의 행도 1일 전으로 — 행은 여전히 하나', moved.ok, JSON.stringify(moved.last))
    await sleep(900)

    // ③ 새로고침 뒤에도 종
    await reopen()
    check('★ 새로고침 뒤에도 종이 있다(리드 1440)',
      await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.dataset.reminder === 'true' && document.querySelector(${JSON.stringify(CHIP)}).dataset.reminderLead === '1440'`, 8000),
      String(await attr(CHIP, 'data-reminder-lead')))

    // ④ 보기만 하는 사람 — 종은 보이고 고를 수 없다
    const viewer = await joinAs(workspaceId, await createUser(`칩 리마인더 보기만 ${stamp}`), 'member')
    const restricted = [
      await aclMod.stopInheriting(ctx, page),
      await aclMod.grantAccess(ctx, page, { type: 'user', id: ctx.userId }, 'full_access'),
      await aclMod.grantAccess(ctx, page, { type: 'user', id: viewer.userId }, 'view'),
      await aclMod.revokeAccess(ctx, page, { type: 'workspace_everyone', id: null }),
    ].every((r) => r.ok)
    try {
      await browseAs(viewer.token)
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${page}` })
      const shown = await waitFor(`document.querySelector(${JSON.stringify(CHIP)})?.dataset.reminder === 'true'`, 15000)
      await waitSteady(CHIP)
      const readOnly = await evaluate(`document.querySelector('.ProseMirror')?.getAttribute('contenteditable') !== 'true'`)
      await clickSelector(CHIP)
      await sleep(600)
      const popped = await evaluate(`!!document.querySelector(${JSON.stringify(POP_SELECT)})`)
      check('★ 보기만 하는 사람은 종이 보이되 눌러도 고를 수 없다', restricted && shown && readOnly && !popped, JSON.stringify({ restricted, shown, readOnly, popped }))
    } finally {
      await browseAs(session)
    }

    // ⑤ 공개 페이지 — 종도 리마인더 값도 없다(남의 알림 설정을 밖에 내보이지 않는다)
    const published = await publishPage(ctx, page)
    const token = published.ok ? published.value.token : null
    const html = token === null ? '' : await (await fetch(`${BASE}/p/${token}`)).text()
    check('★ 공개 페이지에는 종이 없다 — data-reminder · lead_minutes · 리마인더 글자가 없고 칩은 절대 날짜로 그린다',
      published.ok && html.includes('pub-mention-date') && !html.includes('data-reminder') && !html.includes('lead_minutes') && !html.includes('리마인더'),
      JSON.stringify({ published: published.ok, chip: html.includes('pub-mention-date'), bell: html.includes('data-reminder'), lead: html.includes('lead_minutes') }))

    // ⑥ "리마인더 없음" — 종이 사라지고 행도 없다
    await reopen()
    await waitSteady(CHIP)
    await clickSelector(CHIP)
    await waitFor(`!!document.querySelector(${JSON.stringify(POP_SELECT)})`, 5000)
    await pickLead('')
    check('★ "리마인더 없음" + Enter — 종이 사라진다',
      await waitFor(`document.querySelector(${JSON.stringify(CHIP)}) && document.querySelector(${JSON.stringify(CHIP)}).dataset.reminder === undefined`, 5000),
      String(await attr(CHIP, 'data-reminder')))
    const gone = await rowsBecome((r) => r.length === 0)
    check('서버의 행도 사라졌다', gone.ok, JSON.stringify(gone.last))
    await sleep(900)
    await reopen()
    check('새로고침 뒤에도 종이 없다', (await waitFor(`!!document.querySelector(${JSON.stringify(CHIP)})`, 8000)) && (await attr(CHIP, 'data-reminder')) === null)
  } catch (thrown) { await sectionThrew(thrown) } }
}
