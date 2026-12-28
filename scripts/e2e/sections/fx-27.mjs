import { setTimeout as sleep } from 'node:timers/promises'

export default async function run(e2e) {
  const {
    api, BASE, check, clickSelector, evaluate, key, sectionIf, sectionThrew, send, textRun, titlePropertyOf, waitFor, waitHydrated,
    workspaceId,
  } = e2e

  if (sectionIf('칸을 고르는 순간의 맞추기 (FX-27 · F-05-16 · F-03-10)')) { try {
    // "하나만 연결" 칸은 고르는 즉시 편집기가 닫히고 그 칸이 포커스를 받는다. 그 사이(닫기로 했지만 아직 그리지 않은 때)에 남의 변경이 오면
    // 포커스가 사라졌다. React 가 그릴 차례를 넘기는 신호(MessagePort)를 **붙들어** 그 순간을 만든다. 정본 [보강 RT-4] 의 FX-27.
    const stamp = Date.now()
    const made = []
    const titleCell = (propertyId, text) => ({ propertyId, value: { type: 'title', title: [textRun(text)] } })
    const where = () =>
      evaluate(`JSON.stringify({ editor: !!document.querySelector('[data-testid="db-relation-editor"]'), focus: document.activeElement?.dataset?.cell ?? document.activeElement?.dataset?.testid ?? document.activeElement?.tagName })`)
    try {
      const customers = (await api('POST', '/databases', { name: `고객 ${stamp}` })).body.database
      const orders = (await api('POST', '/databases', { name: `주문 ${stamp}` })).body.database
      made.push(customers.id, orders.id)
      const customerTitle = await titlePropertyOf(customers)
      const orderTitle = await titlePropertyOf(orders)
      const customer = (await api('POST', `/views/${customers.defaultViewId}/rows`, { cells: [titleCell(customerTitle, '가나상사')] })).body.row.id
      const orderIds = []
      for (const name of ['주문 1', '주문 2']) orderIds.push((await api('POST', `/views/${orders.defaultViewId}/rows`, { cells: [titleCell(orderTitle, name)] })).body.row.id)
      const relation = await api('POST', `/data-sources/${orders.dataSourceId}/relations`, { name: '담당 고객', targetDataSourceId: customers.dataSourceId, limit: 'one' })
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/db/${orders.id}` })
      await waitFor(`!!document.querySelector('[data-testid="db-table"] tbody tr')`, 15000)
      await waitHydrated('[data-testid="db-add-column"]')
      const CELL = 'td[data-cell="0:1"]'
      const OTHER = `document.querySelector('td[data-cell="1:0"]')?.textContent ?? ''`
      // 실시간이 붙었다 — 남의 변경이 한 번 와 본 뒤에 시작한다
      await api('PATCH', `/rows/${orderIds[1]}`, { cells: [titleCell(orderTitle, '주문 둘')] })
      const live = await waitFor(`(${OTHER}).includes('주문 둘')`, 15000)
      await clickSelector(CELL)
      await waitFor(`document.activeElement === document.querySelector('${CELL}')`, 3000)
      await key('Enter')
      const opened = (await waitFor(`document.activeElement?.matches('[data-testid="db-relation-input"]')`, 8000))
        && (await waitFor(`document.querySelectorAll('[data-testid="db-relation-candidate"]').length === 1`, 8000))
      await evaluate(`(() => {
          const real = MessagePort.prototype.postMessage
          const kept = []
          MessagePort.prototype.postMessage = function (...args) { kept.push(() => real.apply(this, args)) }
          window.__letGo = () => { MessagePort.prototype.postMessage = real; for (const send of kept.splice(0)) send() }
        })()`)
      let linked = false
      let came = false
      let during = null
      try {
        await clickSelector('[data-testid="db-relation-candidate"]')
        for (let i = 0; i < 40 && !linked; i += 1) {
          linked = ((await api('GET', `/rows/${orderIds[0]}/relations/${relation.body.property.id}`)).body?.items ?? []).some((it) => it.id === customer)
          if (!linked) await sleep(100)
        }
        await sleep(300) // 답이 화면에 닿아 "이 칸을 고른다"까지 — 그리는 것은 붙들려 있다
        await api('PATCH', `/rows/${orderIds[1]}`, { cells: [titleCell(orderTitle, '주문 두 번째')] })
        came = await waitFor(`(${OTHER}).includes('주문 두 번째')`, 10000)
        during = await where()
      } finally {
        await evaluate(`window.__letGo()`)
      }
      check('붙든 사이에 연결이 저장되고 남의 변경이 화면에 왔다', live && opened && linked && came, JSON.stringify([live, opened, linked, came, during]))
      check('★ 고르는 순간에 남의 변경이 와도 편집기가 닫히고 그 칸이 포커스를 받는다',
        await waitFor(`!document.querySelector('[data-testid="db-relation-editor"]') && document.activeElement === document.querySelector('${CELL}')`, 5000),
        `${during} → ${await where()}`)
      await key('ArrowDown')
      check('그 자리에서 키보드로 이어 간다 — ↓ 는 아래 칸', await waitFor(`document.activeElement?.dataset?.cell === '1:1'`, 3000), await where())
      // 거꾸로 — 포커스가 정말 다른 곳에 있으면 남의 변경이 뺏지 않는다(IB-1c)
      await clickSelector('[data-testid="db-add-column"]')
      const named = await waitFor(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`, 5000)
      await api('PATCH', `/rows/${orderIds[1]}`, { cells: [titleCell(orderTitle, '주문 세 번째')] })
      const again = await waitFor(`(${OTHER}).includes('주문 세 번째')`, 10000)
      await sleep(300)
      check('★ 다른 곳에서 치던 포커스는 남의 변경이 뺏지 않는다', named && again && (await evaluate(`document.activeElement?.getAttribute('aria-label') === '속성 이름'`)), `${named} ${again} ${await where()}`)
      await key('Escape')
    } finally {
      for (const id of made) await api('POST', `/pages/${id}/trash`, {}).catch(() => undefined)
    }
  } catch (thrown) { await sectionThrew(thrown) } }
}
