import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, userId, wsId }) {
  console.log('\n[125] 댓글에 붙은 파일 — 셋까지 · 빈 댓글 · 지운 댓글 · 참조 수 (0224 / §3.9 [보강 CA-1])')
  {
    const pageId = randomUUID()
    const discussionId = randomUUID()
    const files = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    await client.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key,
                          ancestor_path, perm_scope_id, properties, format, created_at, last_edited_at)
       VALUES ($1, $2, 'page', 'workspace', $2, $3, '{}', $1, '{}'::jsonb, '{}'::jsonb, now(), now())`,
      [pageId, wsId, `z${randomUUID().replace(/-/g, '')}`],
    )
    await client.query(
      `INSERT INTO discussion (id, workspace_id, page_id, parent_block_id, created_by, created_at) VALUES ($1, $2, $3, $3, $4, now())`,
      [discussionId, wsId, pageId, userId],
    )
    for (const id of files) {
      await client.query(
        `INSERT INTO file (id, workspace_id, region_id, storage_key, mime, size_bytes, original_name, ref_count, created_at)
         SELECT $1, w.id, w.region_id, $2, 'text/plain', 1, 'a.txt', 0, now() FROM workspace w WHERE w.id = $3`,
        [id, `probe/${id}`, wsId],
      )
    }
    const refs = async () => {
      const { rows } = await client.query(`SELECT id, ref_count FROM file WHERE id = ANY($1::uuid[])`, [files])
      return files.map((id) => rows.find((r) => r.id === id).ref_count).join('')
    }
    const insert = `INSERT INTO comment (id, discussion_id, created_by, rich_text, file_ids, created_at) VALUES ($1, $2, $3, $4::jsonb, $5::uuid[], now())`
    const text = '[{"type":"text"}]'
    const expectRefs = async (label, want) => {
      const got = await refs()
      if (got === want) ok(`${label} — 참조 수 ${got}`)
      else fail(`${label} — 참조 수가 ${want} 가 아니라 ${got}`)
    }
    const rejects = async (label, constraint, sql, params) => {
      await client.query('SAVEPOINT probe')
      try {
        await client.query(sql, params)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === constraint) ok(`${label} — ${constraint} 가 거부함`)
        else fail(`${label} — ${constraint} 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }
    }

    const only = randomUUID()
    await client.query(insert, [only, discussionId, userId, '[]', files.slice(0, 3)])
    await expectRefs('★ 글 없이 파일 셋만 있는 댓글이 선다', '1110')
    const both = randomUUID()
    await client.query(insert, [both, discussionId, userId, text, [files[0]]])
    await expectRefs('둘째 댓글에 같은 파일', '2110')
    await client.query(`UPDATE comment SET file_ids = $2::uuid[] WHERE id = $1`, [only, [files[3], files[1]]])
    await expectRefs('★ 고치기 — 뺀 것은 내리고 더한 것만 올린다', '1101')
    await client.query(`UPDATE comment SET file_ids = $2::uuid[] WHERE id = $1`, [only, [files[1], files[3]]])
    await expectRefs('차례만 바꾸면 그대로', '1101')

    const one = [randomUUID(), discussionId, userId]
    await rejects('★ 파일 넷', 'ck_comment_file_ids', insert, [...one, text, files])
    await rejects('같은 파일 두 번', 'ck_comment_file_ids', insert, [...one, text, [files[0], files[0]]])
    await rejects('셋 가운데 첫째와 셋째가 같다', 'ck_comment_file_ids', insert, [...one, text, [files[0], files[1], files[0]]])
    await rejects('NULL 이 든 목록', 'ck_comment_file_ids', insert, [...one, text, [files[0], null]])
    await rejects('★ 글도 파일도 없는 댓글', 'ck_comment_shape', insert, [...one, '[]', []])
    await rejects('★ 없는 파일', 'ck_comment_file_known', insert, [...one, text, [randomUUID()]])
    await rejects('★ 지웠는데 파일이 남았다', 'ck_comment_deleted_empty', `UPDATE comment SET rich_text = '[]'::jsonb, deleted_at = now() WHERE id = $1`, [both])

    await client.query(`UPDATE comment SET rich_text = '[]'::jsonb, file_ids = '{}', deleted_at = now() WHERE id = $1`, [both])
    await expectRefs('댓글을 지우면 내린다', '0101')
    await client.query(`DELETE FROM discussion WHERE id = $1`, [discussionId])
    await expectRefs('★ 스레드가 지워지면 CASCADE 로도 내린다', '0000')
  }
}
