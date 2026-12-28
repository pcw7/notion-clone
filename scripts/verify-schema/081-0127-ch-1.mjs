export default async function run({ client, ok, fail }) {
  console.log('\n[85] 차트 뷰의 레이아웃 (0127 / §3.6 [보강 CH-1] ③ · CH-1조각)')
  {
    // configuration.chart = { kind, data_labels, cumulative } — 정확히 이 세 키 · kind 네 값 · 둘은 boolean.
    const viewRow = (await client.query(`SELECT id FROM view LIMIT 1`)).rows[0]
    const has = (await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ck_view_chart_layout'`)).rowCount
    if (has === 1) ok('ck_view_chart_layout 이 있다')
    else fail('ck_view_chart_layout 이 없다')
    if (!viewRow) {
      ok('뷰가 없다 — 건너뛴다(CHECK 은 마이그레이션이 세웠다)')
    } else {
      const set = `UPDATE view SET configuration = jsonb_set(coalesce(configuration, '{}'::jsonb), '{chart}', $2::jsonb, true) WHERE id = $1`
      const chart = (over) => JSON.stringify({ kind: 'column', data_labels: false, cumulative: false, ...over })
      await client.query(set, [viewRow.id, chart({ kind: 'donut', data_labels: true, cumulative: true })])
      ok('★ 세 키 모두 올바른 값 — 통과한다')
      const rejects = async (label, json) => {
        await client.query('SAVEPOINT probe')
        try {
          await client.query(set, [viewRow.id, json])
          await client.query('ROLLBACK TO SAVEPOINT probe')
          fail(`${label} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT probe')
          if (e.code === '23514' && e.constraint === 'ck_view_chart_layout') ok(`${label} — ck_view_chart_layout 가 거부함`)
          else fail(`${label} — ck_view_chart_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
        }
      }
      await rejects('★ 모르는 종류(pie)', chart({ kind: 'pie' }))
      await rejects('★ 모르는 키(stack)', chart({ stack: true }))
      await rejects('★ data_labels 가 boolean 이 아니다', chart({ data_labels: 'yes' }))
      await rejects('★ cumulative 가 빠졌다(NULL 이면 통과하는 구멍)', JSON.stringify({ kind: 'bar', data_labels: true }))
      await rejects('차트 키가 객체가 아니다', JSON.stringify('column'))
      // 0197 — 꾸밈 다섯 키(선택 · 있으면 모양이 맞아야 한다)
      await client.query(set, [viewRow.id, JSON.stringify({ kind: 'column', data_labels: false, cumulative: false })])
      ok('★ 꾸밈 키가 없는 옛 모양(세 키) — 그대로 통과한다')
      await client.query(set, [
        viewRow.id,
        chart({ color: 'red', x_axis_name: '달', y_axis_name: null, legend: false, grid_lines: false }),
      ])
      ok('★ 꾸밈 다섯 키가 올바른 값 — 통과한다')
      await client.query(set, [viewRow.id, chart({ x_axis_name: 'a'.repeat(60) })])
      ok('★ 축 이름 60자 — 통과한다')
      await rejects('★ 모르는 색(magenta)', chart({ color: 'magenta' }))
      await rejects('★ default 색(회색과 구분되지 않아 뺐다)', chart({ color: 'default' }))
      await rejects('★ 색이 글이 아니다', chart({ color: 1 }))
      await rejects('★ 축 이름이 61자', chart({ x_axis_name: 'a'.repeat(61) }))
      await rejects('★ 축 이름이 빈 글(null 로 저장해야 한다)', chart({ y_axis_name: '' }))
      await rejects('★ 축 이름 앞뒤에 공백', chart({ x_axis_name: ' 달 ' }))
      await rejects('★ 축 이름이 숫자', chart({ x_axis_name: 3 }))
      await rejects('★ legend 가 boolean 이 아니다', chart({ legend: 'yes' }))
      await rejects('★ grid_lines 가 null', chart({ grid_lines: null }))
      await rejects('★ 모르는 키(axis)는 새 키가 늘어도 거부', chart({ axis: 'x' }))
    }
  }
}
