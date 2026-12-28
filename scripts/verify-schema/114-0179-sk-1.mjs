import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, mustReject, userId, wsId }) {
  console.log('\n[SK-1] 스킬 — 페이지의 표시 (0179 / §3.10 [보강 SK-1] · SK-1조각)')
  {
    // block.is_skill · skill_description — type='page' 만(lifecycle 과 같은 방식) · 설명은 스킬일 때만 · 1~300자 · 앞뒤 공백 없음
    const pageId = randomUUID()
    const paraId = randomUUID()
    for (const [id, type, key] of [[pageId, 'page', 'sk1'], [paraId, 'paragraph', 'sk1-para']]) {
      await client.query(
        `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                            ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
         VALUES ($1, $2, $3, 'workspace', $2, $4, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
        [id, wsId, type, `${key}-${id}`],
      )
    }
    const set = `UPDATE block SET is_skill = $2, skill_description = $3 WHERE id = $1`
    await client.query(set, [pageId, true, null])
    await client.query(set, [pageId, true, 'x'.repeat(300)])
    await client.query(set, [pageId, true, '가 나\n다'])
    ok('★ 스킬 페이지 — 설명 없음 · 300자 · 가운데 공백 · 줄바꿈이 통과한다')
    const rejects = async (label, constraint, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(set, params)
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
      await client.query('ROLLBACK TO SAVEPOINT probe')
    }
    await rejects('★ 페이지가 아닌 블록이 스킬', 'ck_block_skill_page_only', [paraId, true, null])
    await rejects('★ 스킬이 아닌데 설명이 있다', 'ck_block_skill_description_on', [pageId, false, '설명만'])
    await rejects('★ 빈 설명(NULL 로 둔다)', 'ck_block_skill_description_shape', [pageId, true, ''])
    await rejects('★ 301자 설명', 'ck_block_skill_description_shape', [pageId, true, 'x'.repeat(301)])
    await rejects('앞 공백', 'ck_block_skill_description_shape', [pageId, true, ' x'])
    await rejects('끝 공백', 'ck_block_skill_description_shape', [pageId, true, 'x '])
    await rejects('끝 줄바꿈', 'ck_block_skill_description_shape', [pageId, true, 'x\n'])
    // 부분 인덱스 · 뷰가 새 칸을 안다 · 활동 종류
    const idx = (await client.query(`SELECT indexdef FROM pg_indexes WHERE indexname = 'ix_block_skill'`)).rows[0]?.indexdef ?? ''
    if (/\(workspace_id\)/.test(idx) && /WHERE is_skill/.test(idx)) ok('ix_block_skill — (workspace_id) WHERE is_skill')
    else fail(`ix_block_skill 이 없거나 모양이 다르다: ${idx || '없음'}`)
    const viewSkill = (await client.query(`SELECT is_skill, skill_description FROM live_block WHERE id = $1`, [pageId])).rows[0]
    if (viewSkill?.is_skill === true) ok('live_block 이 새 칸(is_skill · skill_description)을 안다')
    else fail('live_block 이 새 칸을 모른다(뷰를 다시 만들지 않았다)')
    await client.query(
      `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'page.skill_changed', '{"change":"enabled"}'::jsonb, now())`,
      [randomUUID(), wsId, pageId, userId],
    )
    ok('★ 활동 이벤트 종류 page.skill_changed — 통과한다(0179)')
    await mustReject('모르는 활동 이벤트 종류(0179 뒤에도)', `INSERT INTO activity_event (id, workspace_id, page_id, actor_id, type, payload, created_at)
       VALUES ($1, $2, $3, $4, 'page.skill_exploded', '{}'::jsonb, now())`, [randomUUID(), wsId, pageId, userId])
  }
}
