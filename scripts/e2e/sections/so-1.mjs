import { randomUUID } from 'node:crypto'

export default async function run(e2e) {
  const { authed, BASE, check, evaluate, saveBody, sectionIf, sectionThrew, send, textRun, waitFor, waitSteady, workspaceId } = e2e

  if (sectionIf('토글 안 하위 페이지의 사이드바 순서 (SO-1 · F-02-08)')) { try {
    // 사이드바의 형제 순서는 본문 순서다 — 본문에 하위 페이지 A · 토글(안에 하위 페이지 B) · 하위 페이지 C 를 두면 사이드바도 A B C 이고,
    // 본문에서 토글을 맨 위로 옮기면 B A C 로 따라 바뀐다(서버가 그린 사이드바 · 새로고침 뒤). 정본 [보강 SO-1]. 스스로 데이터를 만든다.
    const stamp = Date.now()
    const mkPage = async (title, parentPageId) =>
      (await (await fetch(`${BASE}/api/workspaces/${workspaceId}/pages`, { method: 'POST', headers: authed, body: JSON.stringify({ title: `${title} ${stamp}`, ...(parentPageId ? { parentPageId } : {}) }) })).json()).page.id
    const P = await mkPage('SO-1 부모')
    const [A, B, C] = [await mkPage('SO-1 가', P), await mkPage('SO-1 나', P), await mkPage('SO-1 다', P)]
    const T = randomUUID()
    const pageRef = (bid) => ({ id: bid, type: 'page', title: [], properties: {}, format: {}, children: [] })
    const toggle = { id: T, type: 'toggle', title: [textRun('SO-1 토글')], properties: {}, format: {}, children: [pageRef(B)] }
    await saveBody(P, { blocks: [pageRef(A), toggle, pageRef(C)] })
    const names = JSON.stringify({ [A]: 'A', [B]: 'B', [C]: 'C' })
    const orderOf = async () => {
      await send('Page.navigate', { url: `${BASE}/w/${workspaceId}/${C}` })
      await waitSteady(`[data-tree-id="${C}"] a`)
      await waitFor(`['${A}', '${B}', '${C}'].every((id) => !!document.querySelector('[data-tree-id="' + id + '"]'))`, 10000)
      return evaluate(`[...document.querySelectorAll('[data-tree-id]')].map((e) => (${names})[e.dataset.treeId] ?? '').join('')`)
    }
    const first = await orderOf()
    check('★ 본문이 A · 토글(B) · C 면 사이드바도 A B C', first === 'ABC', first)
    await saveBody(P, { blocks: [toggle, pageRef(A), pageRef(C)] })
    const second = await orderOf()
    check('★ 본문에서 토글을 맨 위로 옮기면 사이드바는 B A C', second === 'BAC', second)
  } catch (thrown) { await sectionThrew(thrown) } }
}
