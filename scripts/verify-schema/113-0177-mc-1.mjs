import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[MC-1] MCP 도구 호출 기록 (0177 / §3.1 [보강 MCP-1] ⑥ · MC-1조각)')
  {
    // 호출 기록의 CHECK — 상태 넷 · 인자는 sha256 hex 뿐(원문이 들어가는 실수를 막는다) · 걸린 시간은 음수가 아니다 · 토큰의 주인과 맞아야 한다
    await client.query(
      `INSERT INTO workspace_member (workspace_id, user_id, role, status) VALUES ($1, $2, 'member', 'active') ON CONFLICT (workspace_id, user_id) DO NOTHING`,
      [wsId, userId],
    )
    const tokenId = randomUUID()
    const hex = (n) => n.toString(16).padStart(64, '0')
    await client.query(
      `INSERT INTO api_token (id, user_id, workspace_id, name, token_hash, last4) VALUES ($1, $2, $3, 'MCP 프로브', $4, 'Mc1x')`,
      [tokenId, userId, wsId, hex(0xc0ffee)],
    )
    const put = `INSERT INTO mcp_tool_call (workspace_id, user_id, api_token_id, tool, target_id, status, args_digest, duration_ms)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`
    const row = (over = {}) => {
      const r = { ws: wsId, user: userId, token: tokenId, tool: 'search', target: null, status: 'ok', digest: hex(0xabc), ms: 12, ...over }
      return [r.ws, r.user, r.token, r.tool, r.target, r.status, r.digest, r.ms]
    }
    for (const status of ['ok', 'error', 'denied', 'rate_limited']) await client.query(put, row({ status, target: status === 'ok' ? randomUUID() : null }))
    ok('mcp_tool_call 정상 삽입 (상태 넷 · 대상 있음/없음)')
    const rejectsBy = async (label, params, ...names) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(put, params)
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        if (names.includes(e.constraint)) ok(`${label} — ${e.constraint} 가 거부함 (${e.code})`)
        else fail(`${label} — ${names.join(' | ')} 가 아니라 ${e.constraint ?? e.code} (${String(e.message).split('\n')[0]})`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
    await rejectsBy('★ 모르는 상태', row({ status: 'allowed' }), 'ck_mcp_tool_call_status')
    await rejectsBy('★ 인자 원문(검색어)이 digest 자리에 들어간다', row({ digest: '비밀 검색어' }), 'ck_mcp_tool_call_digest')
    await rejectsBy('digest 가 63자', row({ digest: hex(1).slice(1) }), 'ck_mcp_tool_call_digest')
    await rejectsBy('digest 가 대문자 hex', row({ digest: 'A'.repeat(64) }), 'ck_mcp_tool_call_digest')
    await rejectsBy('★ 걸린 시간이 음수', row({ ms: -1 }), 'ck_mcp_tool_call_duration')
    await rejectsBy('도구 이름이 비었다', row({ tool: '' }), 'ck_mcp_tool_call_tool')
    await rejectsBy('도구 이름에 공백', row({ tool: 'a b' }), 'ck_mcp_tool_call_tool')
    await rejectsBy('★ 다른 사람의 토큰으로 남긴 기록(주인이 다르다)', row({ user: randomUUID() }), 'fk_mcp_tool_call_token', 'mcp_tool_call_user_id_fkey')
    await rejectsBy('없는 토큰', row({ token: randomUUID() }), 'fk_mcp_tool_call_token')
    const idx = (await client.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'mcp_tool_call' ORDER BY indexname`)).rows.map((r) => r.indexname)
    if (idx.includes('ix_mcp_tool_call_workspace') && idx.includes('ix_mcp_tool_call_token')) ok('인덱스 둘 — (워크스페이스 · 시각 DESC) · (토큰 · 시각 DESC)')
    else fail(`인덱스가 다르다: ${idx.join(', ')}`)
  }
}
