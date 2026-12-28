export default async function run({ client, ok, fail }) {
  console.log('\n[10] 협업 서버 신호 트리거 (0016 / CRDT 5c · F-05-19)')
  {
    // 권한 판정이 읽는 표에서 트리거 하나가 빠지면 그 쓰기로 회수된 연결이 계속 본문을 받는다 — 틀려도 조용하다.
    // 여기서는 있고 켜져 있는지만 본다. NOTIFY 는 커밋해야 오므로 롤백하는 이 스크립트로는 보이지 않는다 — 실제 쓰기로 신호가
    // 오는지는 src/lib/collab/change-feed.db.test.ts ① 이 본다.
    const expected = [
      ['doc_update', 'tg_collab_doc_update'],
      ['block', 'tg_collab_access_block'],
      ['acl_entry', 'tg_collab_access_acl_entry'],
      ['block_acl_meta', 'tg_collab_access_block_acl_meta'],
      ['workspace_member', 'tg_collab_access_workspace_member'],
      ['sso_config', 'tg_collab_access_sso_config'],
      ['user_session', 'tg_collab_access_user_session'],
      ['user_session', 'tg_collab_access_user_session_delete'],
      // 7a조각 — 그룹 멤버십이 판정의 입력이 됐다(0027 ③)
      ['group_member', 'tg_collab_access_group_member'],
      ['group_member', 'tg_collab_access_group_member_update'],
      ['group', 'tg_collab_access_group'],
      // 7c-1조각 — teamspace 멤버십 · 보관이 판정의 입력이 됐다(0028 ③)
      ['teamspace_member', 'tg_collab_access_teamspace_member'],
      ['teamspace_member', 'tg_collab_access_teamspace_member_update'],
      ['teamspace', 'tg_collab_access_teamspace'],
      // 7f-1조각 — 잠금이 협업 접속 판정의 입력이 됐다(0034)
      ['node_lock', 'tg_collab_access_node_lock'],
      // UP-3(0195) — 활동이 남으면 열린 업데이트 패널에 알린다(파티션 표 부모의 행 트리거)
      ['activity_event', 'tg_collab_activity_event'],
    ]
    const { rows } = await client.query(
      `SELECT c.relname AS tbl, t.tgname AS name, t.tgenabled AS enabled
         FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE t.tgname LIKE 'tg_collab_%' AND t.tgparentid = 0`,
    )
    const got = new Map(rows.map((r) => [`${r.tbl}.${r.name}`, r.enabled]))
    const missing = expected.filter(([tbl, name]) => got.get(`${tbl}.${name}`) !== 'O')
    if (missing.length === 0) ok(`신호 트리거 ${expected.length}개가 있고 켜져 있다`)
    else fail(`신호 트리거가 없거나 꺼져 있다: ${missing.map(([tbl, name]) => `${tbl}.${name}`).join(', ')}`)

    // 7c-3조각(0029) — 최상위 페이지는 부모만 바뀌고 경로 · 스코프가 그대로일 수 있다(teamspace 사이 이동). 트리거가 그 두 열을
    // 보는지 정의에서 본다. 실제로 신호가 오는지는 src/lib/block/move-teamspace.db.test.ts 가 본다.
    const block = await client.query(
      `SELECT pg_get_triggerdef(t.oid) AS def FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relname = 'block' AND t.tgname = 'tg_collab_access_block'`,
    )
    const def = block.rows[0]?.def ?? ''
    const watches = (col) =>
      new RegExp(`UPDATE OF [^\\n]*\\b${col}\\b[^\\n]* ON `, 'i').test(def) &&
      new RegExp(`old\\.${col} IS DISTINCT FROM new\\.${col}`, 'i').test(def)
    if (watches('parent_type') && watches('parent_id')) {
      ok('block 의 신호가 부모 이동(parent_type · parent_id)도 본다 (0029)')
    } else {
      fail(`block 의 신호가 부모 이동을 보지 않는다 — ${def}`)
    }
  }
}
