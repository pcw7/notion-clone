// 오프라인 절(of-1 ~ of-5)이 서비스 워커 대상에 붙는 길.
//
// 화면을 끊어도 워커의 fetch 는 따로 끊어야 한다 — 브라우저 연결을 하나 더 열어 워커 대상에 flatten 세션으로 붙고, 두 쪽의 네트워크를 함께 끈다.
import { setTimeout as sleep } from 'node:timers/promises'

export async function linkWorker({ devtoolsPort, BASE, send, E2E_NET_LATENCY }) {
  const version = await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/version`)).json()
  const browserWs = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise((ok, no) => { browserWs.onopen = ok; browserWs.onerror = no })
  let browserSeq = 0
  const browserPending = new Map()
  browserWs.onmessage = (e) => {
    const m = JSON.parse(e.data)
    if (m.id && browserPending.has(m.id)) { browserPending.get(m.id)(m); browserPending.delete(m.id) }
  }
  const browserSend = (method, params = {}, sessionId = undefined) => new Promise((ok, no) => {
    const id = ++browserSeq
    browserPending.set(id, (m) => (m.error ? no(new Error(`${method}: ${m.error.message}`)) : ok(m.result)))
    browserWs.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  let swSession = null

  /** 워커 대상을 찾아 붙는다 — 붙기 전의 `setOffline` 은 화면만 끊는다. 찾은 대상을 돌려준다. */
  const attach = async () => {
    let swTarget = null
    for (let i = 0; i < 50 && swTarget === null; i += 1) {
      const { targetInfos } = await browserSend('Target.getTargets')
      swTarget = targetInfos.find((t) => t.type === 'service_worker' && t.url === `${BASE}/sw.js`) ?? null
      if (swTarget === null) await sleep(100)
    }
    if (swTarget === null) throw new Error('서비스 워커 대상을 찾지 못했다')
    swSession = (await browserSend('Target.attachToTarget', { targetId: swTarget.targetId, flatten: true })).sessionId
    await browserSend('Network.enable', {}, swSession)
    return swTarget
  }
  const setOffline = async (offline) => {
    await send('Network.emulateNetworkConditions', { offline, latency: Math.max(0, E2E_NET_LATENCY), downloadThroughput: -1, uploadThroughput: -1 })
    if (swSession !== null) await browserSend('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }, swSession)
  }
  /** 워커에서 떨어지고 연결을 닫는다 — 연결을 되돌리는 `setOffline(false)` 뒤에 부른다. */
  const close = async () => {
    if (swSession !== null) await browserSend('Target.detachFromTarget', { sessionId: swSession }).catch(() => undefined)
    browserWs.close()
  }
  return { browserSend, attach, setOffline, close }
}
