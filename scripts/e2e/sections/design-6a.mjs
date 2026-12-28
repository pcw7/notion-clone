export default async function run(e2e) {
  const { apiUrl, authed, BASE, check, evaluate, sectionIf, sectionThrew, send, waitFor, workspaceId } = e2e

  if (sectionIf('디자인 — 데이터베이스 표 (디자인-6a)')) { try {
    // 표가 노션 앱 실측과 같다 — 머리 칸 36px · 14px · 굵기 400 · rgb(125, 122, 117) · 아래 선만(세로선 없음) · 칸은 오른쪽 · 아래 선
    // rgba(42, 28, 0, 0.07) · 줄 37px.
    const stamp = Date.now().toString(36)
    const created = (await (await fetch(`${apiUrl}/databases`, { method: 'POST', headers: authed, body: JSON.stringify({ name: `표 모양 ${stamp}` }) })).json()).database
    const dbId = created.id
    await fetch(`${apiUrl}/views/${created.defaultViewId}/rows`, { method: 'POST', headers: authed, body: '{}' })
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    try {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${dbId}` })
      await waitFor(`!!document.querySelector('thead th[data-property-id]') && !!document.querySelector('td[data-cell="0:0"]')`, 15000)
      const m = await evaluate(`(() => {
          const th = getComputedStyle(document.querySelector('thead th[data-property-id]'))
          const thBox = document.querySelector('thead th[data-property-id]').getBoundingClientRect()
          const tdEl = document.querySelector('td[data-cell="0:0"]')
          const td = getComputedStyle(tdEl)
          const tr = tdEl.closest('tr').getBoundingClientRect()
          return {
            head: [Math.round(thBox.height), th.fontSize, th.fontWeight, th.color, th.borderBottomWidth, th.borderBottomColor, th.borderRightWidth].join(' '),
            cell: [td.borderRightWidth, td.borderRightColor, td.borderBottomWidth, Math.round(tr.height)].join(' '),
          }
        })()`)
      check('★ 표 — 머리 36px · 14px · 400 · 흐린 글자 · 아래 선만 · 칸은 오른쪽 · 아래 선 rgba(42, 28, 0, 0.07) · 줄 37px',
        m.head === '36 14px 400 rgb(125, 122, 117) 1px rgba(42, 28, 0, 0.07) 0px' && m.cell === '1px rgba(42, 28, 0, 0.07) 1px 37', JSON.stringify(m))
    } finally {
      await send('Emulation.clearDeviceMetricsOverride')
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
