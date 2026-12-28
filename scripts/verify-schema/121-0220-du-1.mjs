export default async function run({ client, ok, fail }) {
  console.log('\n[DU-1] 웹 게시의 복제 허용은 기본 꺼짐 (0220 / §3.3 [보강 DU-1])')
  {
    const { rows } = await client.query(
      `SELECT column_default, is_nullable FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'public_link' AND column_name = 'allow_duplicate'`,
    )
    const column = rows[0]
    if (column?.column_default === 'false' && column.is_nullable === 'NO') ok('public_link.allow_duplicate — NOT NULL DEFAULT false')
    else fail(`public_link.allow_duplicate 의 기본값이 다르다: ${JSON.stringify(column ?? null)}`)
  }
}
