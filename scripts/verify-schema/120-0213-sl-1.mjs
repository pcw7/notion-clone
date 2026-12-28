export default async function run({ client, ok, fail }) {
  console.log('\n[SL-1] 페이지 트리 · 휴지통 목록의 부분 색인 (0213 / §3.4 [보강 SL-1])')
  {
    const { rows } = await client.query(
      `SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'block' AND indexname IN ('ix_block_page_tree', 'ix_block_trash')`,
    )
    const defOf = (name) => rows.find((r) => r.indexname === name)?.indexdef ?? ''
    const kinds = /type = ANY \(ARRAY\['page'::text, 'database'::text\]\)/
    const tree = defOf('ix_block_page_tree')
    if (/\(workspace_id, perm_scope_id\)/.test(tree) && /lifecycle = 'live'/.test(tree) && kinds.test(tree) && /parent_type <> 'data_source'/.test(tree)) {
      ok('ix_block_page_tree — (workspace_id, perm_scope_id) · 살아 있는 페이지와 데이터베이스만(표의 행 · 본문 블록은 없다)')
    } else fail(`ix_block_page_tree 가 없거나 모양이 다르다: ${tree || '없음'}`)
    const trash = defOf('ix_block_trash')
    if (/\(workspace_id, trashed_at DESC\)/.test(trash) && /lifecycle = 'trashed'/.test(trash) && kinds.test(trash) && /trash_root_id = id/.test(trash)) {
      ok('ix_block_trash — 휴지통의 삭제 루트만(페이지 · 데이터베이스)')
    } else fail(`ix_block_trash 가 없거나 모양이 다르다: ${trash || '없음'}`)
  }
}
