import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    authed, BASE, browseAs, check, createUser, evaluate, joinAs, pagesUrl, sectionIf, sectionThrew, send, session, textRun, userMentionRun,
    waitHydrated, workspaceId,
  } = e2e

  if (sectionIf('알림 메일 설정 — 끄기 · 항상 보내기 (NE-2 · F-11-11)')) { try {
    // 정본 §3.8 [보강 NE-2]. 멘션 알림 → 5분 뒤 배달 pending → 잡을 부르면 콘솔 한 줄(건수만 · 제목 없음) · sent. B 가 설정 화면에서 "이메일 알림" 을
    // 끄면 새 알림은 예약되지 않는다(트리거가 user_notification_pref.email 을 본다) · 다시 켜고 "앱을 보고 있어도 메일 받기" 를 켜면 새로고침 뒤에도 남는다.
    // 스스로 데이터를 만든다 — E2E_ONLY 로 홀로 돈다.
    const { query: dbQuery } = await import(new URL('../../../src/lib/db/pool.ts', import.meta.url).href)
    const { runNotificationEmailSend } = await import(new URL('../../../src/lib/notification/email-delivery.ts', import.meta.url).href)
    const { sendNotificationDigest } = await import(new URL('../../../src/lib/auth/mailer.ts', import.meta.url).href)
    const stamp = Date.now()
    const recipient = await joinAs(workspaceId, await createUser(`메일 받는 사람 ${stamp}`), 'member')
    const wsName = (await dbQuery(`SELECT name FROM workspace WHERE id = $1`, [workspaceId]))[0].name
    const mentionOf = (userId) => userMentionRun(userId)
    /** A(소유자)가 새 페이지에서 B 를 멘션한다 — 페이지마다 알림 묶음이 따로라 새 알림 행이 생긴다. */
    const notifyRecipient = async (title) => {
      const pageId = (await (await fetch(pagesUrl, { method: 'POST', headers: authed, body: JSON.stringify({ title }) })).json()).page.id
      const res = await fetch(`${pagesUrl}/${pageId}/discussions`, {
        method: 'POST', headers: authed,
        body: JSON.stringify({ action: 'open', richText: [textRun('확인해 주세요 '), mentionOf(recipient.userId)] }),
      })
      return { pageId, status: res.status }
    }
    const deliveriesOf = (pageId) => dbQuery(
      `SELECT d.state, d.suppress_reason FROM notification_delivery d JOIN notification n ON n.id = d.notification_id
          WHERE n.recipient_id = $1 AND n.page_id = $2 AND d.channel = 'email'`, [recipient.userId, pageId])
    const notificationsOf = async (pageId) => Number((await dbQuery(`SELECT count(*)::int AS n FROM notification WHERE recipient_id = $1 AND page_id = $2`, [recipient.userId, pageId]))[0].n)
    const prefOf = async () => (await dbQuery(`SELECT email, always_send_email FROM user_notification_pref WHERE user_id = $1`, [recipient.userId]))[0] ?? null

    // ① · ② 알림 → 배달이 pending 으로 선다
    const title1 = `NE2 비밀 제목 ${stamp}`
    const first = await notifyRecipient(title1)
    let rows = []
    for (let i = 0; i < 40 && rows.length === 0; i += 1) { rows = await deliveriesOf(first.pageId); if (rows.length === 0) await sleep(250) }
    check('★ 멘션 알림이 오면 B 의 email 배달이 pending 으로 선다', first.status === 200 && rows.length === 1 && rows[0].state === 'pending', JSON.stringify({ status: first.status, rows }))

    // ③ 잡을 부른다(지금 + 6분) — 실제 발송기의 콘솔 한 줄을 모은다
    const lines = []
    const realInfo = console.info
    const hadTransport = process.env.MAIL_TRANSPORT
    const mailer = async (mail) => {
      console.info = (...args) => { lines.push(args.join(' ')) }
      process.env.MAIL_TRANSPORT = 'console'
      try { await sendNotificationDigest(mail) } finally {
        console.info = realInfo
        if (hadTransport === undefined) delete process.env.MAIL_TRANSPORT; else process.env.MAIL_TRANSPORT = hadTransport
      }
    }
    const outcome = await runNotificationEmailSend(new Date(Date.now() + 6 * 60 * 1000), { workspaces: [workspaceId], batch: 1000, send: mailer })
    const mine = lines.filter((l) => l.includes(recipient.email))
    check('★ 메일 한 줄 — 받는 사람 · 워크스페이스 이름 · 읽지 않은 알림 1 · 페이지 제목은 없다',
      mine.length === 1 && mine[0].startsWith('[알림 메일]') && mine[0].includes(`워크스페이스 : ${wsName}`) && mine[0].includes('읽지 않은 알림 : 1') && !mine[0].includes('비밀 제목') && !mine[0].includes(title1),
      JSON.stringify({ mine, outcome }))
    check('배달은 sent', JSON.stringify((await deliveriesOf(first.pageId)).map((r) => r.state)) === '["sent"]', JSON.stringify(await deliveriesOf(first.pageId)))

    // ④ B 로 로그인해 설정 화면에서 "이메일 알림" 을 끈다(실제 클릭 — 하이드레이션 뒤에)
    const ROW = (key) => `[data-testid="setting-row"][data-setting-key="${key}"] [data-testid="setting-control"]`
    const NOTIFY = `${BASE}/w/${workspaceId}/settings?s=account.notifications`
    await browseAs(recipient.token)
    await send('Page.navigate', { url: NOTIFY })
    await waitHydrated(ROW('account.notify_email'), 15000)
    const initial = await evaluate(`[${JSON.stringify('account.notify_email')}, ${JSON.stringify('account.notify_always_email')}].map((k) => document.querySelector('[data-testid="setting-row"][data-setting-key="' + k + '"] [data-testid="setting-control"]')?.checked ?? null)`)
    check('알림 절 — 이메일 알림은 켜짐 · 앱을 보고 있어도 메일 받기는 꺼짐(기본)', JSON.stringify(initial) === '[true,false]', JSON.stringify(initial))
    await evaluate(`document.querySelector('${ROW('account.notify_email')}')?.click()`)
    let pref = null
    for (let i = 0; i < 50 && pref?.email !== false; i += 1) { pref = await prefOf(); if (pref?.email !== false) await sleep(100) }
    check('★ "이메일 알림" 을 끄면 user_notification_pref.email 이 거짓이다(setting_value 가 아니다)',
      pref?.email === false && (await dbQuery(`SELECT 1 FROM setting_value WHERE user_id = $1 AND key LIKE 'account.notify%'`, [recipient.userId])).length === 0, JSON.stringify(pref))
    await browseAs(session)

    const second = await notifyRecipient(`NE2 끈 뒤 ${stamp}`)
    for (let i = 0; i < 40 && (await notificationsOf(second.pageId)) === 0; i += 1) await sleep(250)
    check('★ 끈 뒤의 알림은 인박스에는 오되 메일 배달이 생기지 않는다',
      second.status === 200 && (await notificationsOf(second.pageId)) === 1 && (await deliveriesOf(second.pageId)).length === 0,
      JSON.stringify({ n: await notificationsOf(second.pageId), d: await deliveriesOf(second.pageId) }))

    // ⑤ 다시 켜고 "앱을 보고 있어도 메일 받기" 를 켠다 — 새로고침 뒤에도 남는다
    await browseAs(recipient.token)
    await send('Page.navigate', { url: NOTIFY })
    await waitHydrated(ROW('account.notify_email'), 15000)
    await evaluate(`document.querySelector('${ROW('account.notify_email')}')?.click()`)
    for (let i = 0; i < 50 && pref?.email !== true; i += 1) { pref = await prefOf(); if (pref?.email !== true) await sleep(100) }
    await waitHydrated(ROW('account.notify_always_email'), 15000)
    await evaluate(`document.querySelector('${ROW('account.notify_always_email')}')?.click()`)
    for (let i = 0; i < 50 && pref?.always_send_email !== true; i += 1) { pref = await prefOf(); if (pref?.always_send_email !== true) await sleep(100) }
    await send('Page.navigate', { url: NOTIFY })
    await waitHydrated(ROW('account.notify_email'), 15000)
    const reloaded = await evaluate(`[${JSON.stringify('account.notify_email')}, ${JSON.stringify('account.notify_always_email')}].map((k) => document.querySelector('[data-testid="setting-row"][data-setting-key="' + k + '"] [data-testid="setting-control"]')?.checked ?? null)`)
    check('★ 다시 켜고 "앱을 보고 있어도 메일 받기" 를 켜면 새로고침 뒤에도 둘 다 켜져 있다 · DB 도 같다',
      JSON.stringify(reloaded) === '[true,true]' && pref?.email === true && pref?.always_send_email === true, JSON.stringify({ reloaded, pref }))
    await browseAs(session)
  } catch (thrown) { await sectionThrew(thrown) } }
}
