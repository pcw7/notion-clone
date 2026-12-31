import { randomUUID } from 'node:crypto'

export default async function run({ client, ok, fail, wsId }) {
  console.log('\n[127] 파일 속성의 바깥 링크 — 원소의 모양 · 주소 · 중복 · 상한 · 섞인 칸의 참조 장부 (0226 / §3.5 [보강 PT-1] ⑨ · EF-1)')
  {
    const dbBlock = randomUUID()
    const dsId = randomUUID()
    const rowPage = randomUUID()
    const block = `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                                      created_at, last_edited_at)
                   VALUES ($1, $2, $3, $4, $5, 'a0', $6::uuid[], $7, '{}'::jsonb, '{}'::jsonb, now(), now())`
    await client.query(block, [dbBlock, wsId, 'database', 'block', randomUUID(), [], dbBlock])
    await client.query(`INSERT INTO database (id) VALUES ($1)`, [dbBlock])
    await client.query(`INSERT INTO data_source (id, owner_database_id, name, schema_version) VALUES ($1, $2, '파일', 1)`, [dsId, dbBlock])
    const prop = `fil${randomUUID().replaceAll('-', '').slice(0, 18)}`
    await client.query(
      `INSERT INTO property (id, data_source_id, name, type, config, order_idx, created_at, updated_at)
       VALUES ($1, $2, '첨부', 'files', '{}'::jsonb, 'a0', now(), now())`,
      [prop, dsId],
    )
    await client.query(block, [rowPage, wsId, 'page', 'data_source', dsId, [dbBlock], dbBlock])
    await client.query(`INSERT INTO page (id, data_source_id) VALUES ($1, $2)`, [rowPage, dsId])

    const file = async () => {
      const id = randomUUID()
      await client.query(
        `INSERT INTO file (id, workspace_id, region_id, storage_key, mime, size_bytes, original_name, ref_count, created_at)
         VALUES ($1, $2, 'local', $3, 'text/plain', 10, 'a.txt', 0, now())`,
        [id, wsId, `probe/${id}`],
      )
      return id
    }
    const fileA = await file()
    const fileB = await file()
    const refs = async (id) => (await client.query(`SELECT ref_count FROM file WHERE id = $1`, [id])).rows[0].ref_count
    const up = (id, name = 'a.txt') => ({ id, name })
    const link = (url, name = '링크') => ({ url, name })
    const put = (...files) =>
      client.query(
        `INSERT INTO page_property_value (page_id, property_id, value) VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (page_id, property_id) DO UPDATE SET value = EXCLUDED.value`,
        [rowPage, prop, JSON.stringify({ type: 'files', files })],
      )

    await put(link('https://a.test/x.pdf'), up(fileA), link('HTTP://b.test/'))
    if ((await refs(fileA)) === 1) ok('★ 링크와 올린 파일이 섞인 칸 — 선다 · 올린 파일만 +1')
    else fail(`섞인 칸의 참조 수가 ${await refs(fileA)}`)
    await put(link('https://a.test/x.pdf'))
    if ((await refs(fileA)) === 0) ok('★ 링크를 남기고 올린 파일을 빼면 −1')
    else fail(`링크를 남기고 뺐는데 참조 수가 ${await refs(fileA)}`)
    await put(link('https://a.test/x.pdf'), up(fileB))
    if ((await refs(fileB)) === 1) ok('★ 링크만 있던 칸에 올린 파일을 더하면 +1')
    else fail(`링크 옆에 더했는데 참조 수가 ${await refs(fileB)}`)
    await client.query(`DELETE FROM page_property_value WHERE page_id = $1 AND property_id = $2`, [rowPage, prop])
    if ((await refs(fileB)) === 0) ok('★ 섞인 칸이 사라지면 −1')
    else fail(`섞인 칸을 지웠는데 참조 수가 ${await refs(fileB)}`)
    await put(link(`https://a.test/${'x'.repeat(2048 - 15)}`))
    ok('주소 2048자 — 통과한다')

    const tryReject = async (label, ...files) => {
      await client.query('SAVEPOINT probe')
      try {
        await put(...files)
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail(`${label} — 거부되어야 하는데 통과했다`)
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.constraint === 'tg_ppv_files_shape') ok(`${label} — tg_ppv_files_shape 가 거부함 (${e.code})`)
        else fail(`${label} — tg_ppv_files_shape 가 아니라 ${e.constraint ?? e.code} 에 걸렸다 (${e.message})`)
      }
    }
    await tryReject('★ javascript: 주소', link('javascript:alert(1)'))
    await tryReject('★ 주소가 비었다', link(''))
    await tryReject('★ 호스트가 없다', link('https://'))
    await tryReject('★ 주소가 글자가 아니다', { url: 1, name: '링크' })
    await tryReject('★ 주소 2049자', link(`https://a.test/${'x'.repeat(2049 - 15)}`))
    await tryReject('★ id 와 url 을 함께', { id: fileA, url: 'https://a.test/', name: '둘 다' })
    await tryReject('★ 링크에 이름이 없다', { url: 'https://a.test/' })
    await tryReject('★ 링크의 이름 256자', link('https://a.test/', 'n'.repeat(256)))
    await tryReject('★ 같은 주소 두 번', link('https://a.test/', '하나'), link('https://a.test/', '둘'))
    await tryReject('★ 객체가 아닌 원소', 'https://a.test/')
    await tryReject('★ 섞어서 21개', up(fileA), ...Array.from({ length: 20 }, (_, i) => link(`https://a.test/${i}`)))
  }
}
