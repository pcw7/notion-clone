// NOTIFY 는 커밋할 때만 가서 되돌리는 프로브에서는 받을 수 없다 — 신호가 실제로 오고 안 오는 것은 `page-tree-links.db.test.ts` 가 본다.
export default async function run({ client, ok, fail }) {
  console.log('\n[135] 사이드바의 페이지 링크 — 부분 색인과 트리 신호 (0234 / §3.4 [보강 LB-2])')
  {
    const { rows } = await client.query(`SELECT indexdef FROM pg_indexes WHERE tablename = 'block' AND indexname = 'ix_block_link_to_page'`)
    const def = rows[0]?.indexdef ?? ''
    if (/\(workspace_id\)/.test(def) && /lifecycle = 'live'/.test(def) && /type = 'link_to_page'/.test(def)) {
      ok('ix_block_link_to_page — 살아 있는 링크 블록만(workspace_id)')
    } else fail(`ix_block_link_to_page 가 없거나 모양이 다르다: ${def || '없음'}`)
    const functions = (
      await client.query(
        `SELECT proname, prosrc FROM pg_proc WHERE proname IN ('tree_notify_block_insert', 'tree_notify_block_delete', 'tree_notify_block_update')`,
      )
    ).rows
    for (const name of ['tree_notify_block_insert', 'tree_notify_block_delete', 'tree_notify_block_update']) {
      const src = functions.find((f) => f.proname === name)?.prosrc ?? ''
      if (src.includes("OR type = 'link_to_page'")) ok(`${name} — 링크 블록도 신호를 낸다`)
      else fail(`${name} 이 링크 블록을 보지 않는다`)
    }
    const update = functions.find((f) => f.proname === 'tree_notify_block_update')?.prosrc ?? ''
    if (update.includes("properties -> 'page_id'") && update.includes('EXCEPT')) ok('고치기 — 링크의 대상이 바뀌면 신호 · 차집합 모양 그대로(0209)')
    else fail('tree_notify_block_update 가 링크의 대상을 견주지 않거나 차집합 모양이 아니다')
  }
}
