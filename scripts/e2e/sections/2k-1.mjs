import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const { api, authed, BASE, check, createUser, ctx, joinAs, rawFetch, sectionIf, sectionThrew, textRun, workspaceId } = e2e

  if (sectionIf('표 변경 알림 — 서버 (2k-1 · F-04-24)')) { try {
    // 표를 보는 사람에게 "바뀌었다"를 흘리는 SSE — 준비됨 · 칸을 고치면 바뀌었다 · 볼 수 없는 표는 404 · 권한이 회수되면 회수됨으로 닫힌다.
    const stamp = Date.now()
    /** SSE 를 연다 — 이벤트 이름을 차례로 모은다. */
    const openFeed = async (dataSourceId, headers = authed) => {
      const controller = new AbortController()
      // 감싸지 않은 fetch — 감싼 것은 본문을 끝까지 읽어서(파일 머리 `rawFetch`) 끝나지 않는 SSE 에서 멈춘다
      const res = await rawFetch(`${BASE}/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/changes`, { headers, signal: controller.signal })
      const events = []
      let ended = false
      if (res.ok && res.body) {
        ;(async () => {
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''
          try {
            for (;;) {
              const { value, done } = await reader.read()
              if (done) break
              buffer += decoder.decode(value, { stream: true })
              let at
              while ((at = buffer.indexOf('\n\n')) >= 0) {
                const chunk = buffer.slice(0, at)
                buffer = buffer.slice(at + 2)
                const name = /^event: (.+)$/m.exec(chunk)?.[1]
                if (name) events.push(name)
              }
            }
          } catch {
            // 닫았다
          }
          ended = true
        })()
      }
      const waitEvent = async (name, ms = 5000) => {
        for (let t = 0; t < ms; t += 50) {
          if (events.includes(name)) return true
          await sleep(50)
        }
        return false
      }
      return { status: res.status, type: res.headers.get('content-type'), events, waitEvent, ended: () => ended, close: () => controller.abort() }
    }

    const db = (await api('POST', '/databases', { name: `알림 ${stamp}` })).body.database
    const view = db.defaultViewId
    const qty = (await api('POST', `/data-sources/${db.dataSourceId}/properties`, { name: '수량', type: 'number' })).body.property.id
    const titleProp = (await api('GET', `/views/${view}`)).body.view.columns.find((c) => c.type === 'title').propertyId
    const row = (await api('POST', `/views/${view}/rows`, { cells: [{ propertyId: titleProp, value: { type: 'title', title: [textRun('가')] } }] })).body.row.id

    const feed = await openFeed(db.dataSourceId)
    check('★ 표를 보는 사람은 구독한다 — SSE · 준비됨', feed.status === 200 && (feed.type ?? '').startsWith('text/event-stream') && (await feed.waitEvent('ready')),
      JSON.stringify({ status: feed.status, type: feed.type, events: feed.events }))
    await api('PATCH', `/rows/${row}`, { cells: [{ propertyId: qty, value: { type: 'number', number: 5 } }] })
    check('★ 칸을 고치면 "바뀌었다"가 온다(무엇이 바뀌었는지는 싣지 않는다)', await feed.waitEvent('changed'), JSON.stringify(feed.events))
    feed.close()

    // 볼 수 없는 표 — 404(존재를 알리지 않는다) · 볼 수 있다가 회수되면 회수됨으로 닫힌다
    const mate = await joinAs(workspaceId, await createUser(`알림 동료 ${stamp}`), 'member')
    const mateHeaders = { ...authed, cookie: `nc_session=${mate.token}` }
    const mateFeed = await openFeed(db.dataSourceId, mateHeaders)
    check('동료도 표를 볼 수 있으면 구독한다', await mateFeed.waitEvent('ready'), JSON.stringify(mateFeed.events))
    const access = (body) => api('POST', `/pages/${db.id}/access`, body)
    await access({ action: 'restrict' })
    await access({ action: 'grant', principal: { type: 'user', id: ctx.userId }, level: 'full_access' })
    await access({ action: 'revoke', principal: { type: 'workspace_everyone' } })
    check('★ 권한을 잃으면 서버가 "회수됨"을 보내고 닫는다', (await mateFeed.waitEvent('revoked', 8000)) && (await (async () => {
      for (let t = 0; t < 3000 && !mateFeed.ended(); t += 50) await sleep(50)
      return mateFeed.ended()
    })()), JSON.stringify(mateFeed.events))
    const denied = await openFeed(db.dataSourceId, mateHeaders)
    check('★ 볼 수 없는 표는 404', denied.status === 404, String(denied.status))
    denied.close()
  } catch (thrown) { await sectionThrew(thrown) } }
}
