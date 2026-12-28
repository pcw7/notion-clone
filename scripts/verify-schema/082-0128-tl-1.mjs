export default async function run({ client, ok, fail }) {
  console.log('\n[86] 타임라인 뷰의 레이아웃 (0128 / §3.6 [보강 TL-1] ② · TL-1조각)')
  {
    // configuration.timeline = { date_property_id, zoom, show_table } — 정확히 이 세 키 · zoom 다섯 값 · date_property_id 는 글자 · show_table 은 boolean.
    const viewRow = (await client.query(`SELECT id FROM view LIMIT 1`)).rows[0]
    const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ck_view_timeline_layout'`)).rowCount
    if (has === 1) ok('ck_view_timeline_layout 이 있다')
    else fail('ck_view_timeline_layout 이 없다')
    if (!viewRow) {
      ok('뷰가 없다 — 건너뛴다(CHECK 은 마이그레이션이 세웠다)')
    } else {
      const set = `UPDATE view SET configuration = jsonb_set(coalesce(configuration, '{}'::jsonb), '{timeline}', $2::jsonb, true) WHERE id = $1`
      const timeline = (over) => JSON.stringify({ date_property_id: 'p1', zoom: 'week', show_table: true, ...over })
      await client.query(set, [viewRow.id, timeline({ zoom: 'quarter', show_table: false })])
      ok('★ 세 키 모두 올바른 값 — 통과한다')
      const rejects = async (label, json) => {
        await client.query('SAVEPOINT probe')
        try {
          await client.query(set, [viewRow.id, json])
          await client.query('ROLLBACK TO SAVEPOINT probe')
          fail(`${label} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT probe')
          if (e.code === '23514' && e.constraint === 'ck_view_timeline_layout') ok(`${label} — ck_view_timeline_layout 가 거부함`)
          else fail(`${label} — ck_view_timeline_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
        }
      }
      await rejects('★ 모르는 줌(hour)', timeline({ zoom: 'hour' }))
      await rejects('★ 모르는 키(tint)', timeline({ tint: 'x' }))
      await rejects('★ show_table 이 빠졌다(NULL 이면 통과하는 구멍)', JSON.stringify({ date_property_id: 'p1', zoom: 'week' }))
      await rejects('★ date_property_id 가 글자가 아니다', timeline({ date_property_id: 7 }))
      await rejects('타임라인 키가 객체가 아니다', JSON.stringify('week'))
    }
  }
}
