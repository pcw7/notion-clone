export default async function run({ client, ok, fail }) {
  console.log('\n[83] 갤러리 카드의 페이지 커버 (0125 / §3.6 [보강] 갤러리 ④ · §3.4 [보강 PC-5] · PC-5조각)')
  {
    // 0057 의 CHECK 을 다시 세웠다 — 미리보기의 셋째 값 'page_cover'. 모르는 값은 여전히 거부.
    const viewRow = (await client.query(`SELECT id FROM view WHERE configuration ? 'gallery' LIMIT 1`)).rows[0]
      ?? (await client.query(`SELECT id FROM view LIMIT 1`)).rows[0]
    if (!viewRow) {
      ok('뷰가 없다 — 건너뛴다(CHECK 은 마이그레이션이 세웠다)')
    } else {
      const set = `UPDATE view SET configuration = jsonb_set(coalesce(configuration, '{}'::jsonb), '{gallery}', $2::jsonb, true) WHERE id = $1`
      await client.query(set, [viewRow.id, JSON.stringify({ cover: 'page_cover', cover_size: 'medium', cover_aspect: 'cover' })])
      ok('★ 미리보기 page_cover — 통과한다')
      await client.query('SAVEPOINT probe')
      try {
        await client.query(set, [viewRow.id, JSON.stringify({ cover: 'cover_image', cover_size: 'medium', cover_aspect: 'cover' })])
        await client.query('ROLLBACK TO SAVEPOINT probe')
        fail('모르는 미리보기(cover_image) — 거부되어야 하는데 통과했다')
      } catch (e) {
        await client.query('ROLLBACK TO SAVEPOINT probe')
        if (e.code === '23514' && e.constraint === 'ck_view_gallery_layout') ok('모르는 미리보기(cover_image) — ck_view_gallery_layout 가 거부함')
        else fail(`모르는 미리보기 — ck_view_gallery_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
      }

      // GF-1(0196) — 미리보기의 넷째 값 'property' + `cover_property_id`(nanoid 21자 · 그때만 · 그때는 반드시)
      const prop = 'a'.repeat(21)
      const base = { cover_size: 'medium', cover_aspect: 'cover' }
      await client.query(set, [viewRow.id, JSON.stringify({ ...base, cover: 'property', cover_property_id: prop })])
      ok("★ 미리보기 property + 속성 id(21자) — 통과한다")
      const rejectGf = async (label, gallery) => {
        await client.query('SAVEPOINT probe')
        try {
          await client.query(set, [viewRow.id, JSON.stringify(gallery)])
          await client.query('ROLLBACK TO SAVEPOINT probe')
          fail(`${label} — 거부되어야 하는데 통과했다`)
        } catch (e) {
          await client.query('ROLLBACK TO SAVEPOINT probe')
          if (e.code === '23514' && e.constraint === 'ck_view_gallery_layout') ok(`${label} — ck_view_gallery_layout 가 거부함`)
          else fail(`${label} — ck_view_gallery_layout 의 23514 가 아니라 ${e.constraint ?? '-'} ${e.code} (${e.message})`)
        }
      }
      await rejectGf("★ 'property' 인데 속성 id 가 없다", { ...base, cover: 'property' })
      await rejectGf("★ 속성 id 가 있는데 cover 가 property 가 아니다", { ...base, cover: 'page_cover', cover_property_id: prop })
      await rejectGf('★ 속성 id 가 21자 base62 가 아니다(uuid 글자)', { ...base, cover: 'property', cover_property_id: '123e4567-e89b-42d3-a456-426614174000' })
      await rejectGf('속성 id 가 글이 아니다', { ...base, cover: 'property', cover_property_id: 7 })
      await rejectGf('모르는 키', { ...base, cover: 'none', extra: true })
    }
  }
}
