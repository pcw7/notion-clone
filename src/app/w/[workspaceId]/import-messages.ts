/**
 * 가져오기의 문구 — 잔여 묶음 8m-1 (F-09-12 · DOM · DB 없음)
 *
 * 거부 코드(`import/import.ts` `ImportFailure`)의 말 · 가져온 뒤의 말 · 옮기지 못한 것의 요약.
 */

/** 받는 확장자 — 파일 고르개의 `accept`. 서버가 다시 거른다(`importKindOf`). ZIP 은 홀로(8m-2a). */
export const IMPORT_ACCEPT = '.md,.markdown,.txt,.html,.htm,.docx,.csv,.tsv,.zip'

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`
const count = (limit: unknown) => (typeof limit === 'number' ? limit.toLocaleString('en-US') : '정해진 수')

export function importFailureMessage(reason: unknown, file?: unknown, limit?: unknown): string {
  const name = typeof file === 'string' && file !== '' ? `${file} — ` : ''
  switch (reason) {
    case 'no_files':
      return '가져올 파일을 고르세요.'
    case 'too_many_files':
      return `한 번에 ${typeof limit === 'number' ? limit : 20}개까지 가져올 수 있습니다.`
    case 'unsupported_type':
      if (typeof file === 'string' && /\.doc$/i.test(file)) return `${name}옛 Word 형식(.doc)은 가져올 수 없습니다. Word 에서 .docx 로 저장해 주세요.`
      return `${name}마크다운(.md) · HTML(.html) · 텍스트(.txt) · Word(.docx) · CSV(.csv · .tsv) 파일, 또는 ZIP 하나만 가져올 수 있습니다.`
    case 'invalid_docx':
      return `${name}Word 문서(.docx)로 읽을 수 없습니다.`
    case 'docx_protected':
      return `${name}암호가 걸렸거나 옛 형식(.doc)인 문서는 가져올 수 없습니다. 암호 없이 .docx 로 저장해 주세요.`
    case 'invalid_csv':
      return `${name}따옴표가 닫히지 않아 표로 읽을 수 없습니다.`
    case 'too_many_rows':
      return `${name}행이 너무 많습니다. 한 번에 ${count(limit)}행까지입니다.`
    case 'too_many_columns':
      return `${name}열이 너무 많습니다. ${count(limit)}열까지입니다.`
    case 'too_many_cells':
      return `${name}값이 든 칸이 너무 많습니다. 한 번에 ${count(limit)}칸까지입니다.`
    case 'value_too_long':
      return `${name}칸 하나의 글이 너무 깁니다(${count(limit)}자까지).`
    case 'invalid_zip':
      return `${name}ZIP 으로 읽을 수 없습니다.`
    case 'too_large':
      return `${name}파일이 너무 큽니다.${typeof limit === 'number' ? ` 지금 요금제에서는 ${mb(limit)}까지입니다.` : ''}`
    case 'doc_too_large':
      return `${name}내용이 너무 많아 페이지 하나에 담을 수 없습니다. 파일을 나눠서 가져오세요.`
    case 'invalid_encoding':
      return `${name}글자를 읽을 수 없습니다. UTF-8 · UTF-16 · CP949(EUC-KR)로 저장한 파일만 가져올 수 있습니다.`
    case 'not_found':
      return '가져올 곳을 찾을 수 없습니다.'
    case 'too_deep':
      return '페이지가 너무 깊어 더 아래에 만들 수 없습니다.'
    default:
      return '가져오지 못했습니다.'
  }
}

const SKIP_LABELS: Readonly<Record<string, string>> = {
  unsafe_path: '안전하지 않은 경로',
  encrypted: '암호가 걸린 파일',
  unsupported_compression: '모르는 압축',
  corrupt: '깨진 파일',
  unsupported_type: '가져올 수 없는 형식',
  duplicate: '같은 이름',
  invalid_encoding: '글자를 읽을 수 없음(빈 페이지로 남김)',
  invalid_csv: '따옴표가 닫히지 않은 CSV',
  value_too_long: '칸 하나의 글이 너무 긴 CSV',
  too_many_columns: '열이 너무 많은 CSV',
  image_too_large: '이미지가 5 MB 를 넘음',
  invalid_docx: 'Word 문서로 읽을 수 없음(빈 페이지로 남김)',
  docx_protected: '암호가 걸렸거나 옛 형식인 Word 문서(빈 페이지로 남김)',
  docx_too_large: '내용이 너무 많은 Word 문서(빈 페이지로 남김)',
  unreferenced: '본문에서 쓰지 않은 이미지',
}

/** 건너뛴 항목의 이유(ZIP 의 부분 성공 · 8m-2a). `path` 는 CSV 의 인코딩 거부를 가른다(ZC-1 — 빈 페이지가 남지 않는다). */
export const skipReasonLabel = (reason: unknown, path?: unknown): string => {
  if (reason === 'invalid_encoding' && typeof path === 'string' && /\.(csv|tsv)$/i.test(path)) return '글자를 읽을 수 없는 CSV'
  return (typeof reason === 'string' && SKIP_LABELS[reason]) || '건너뜀'
}

/** 건너뛴 항목의 요약 — 없으면 빈 문자열. */
export const skippedNotice = (count: number): string => (count === 0 ? '' : `건너뛴 것 ${count}개`)

/** 가져온 뒤의 한 줄. CSV 는 데이터베이스가 된다(CV-1) — ZIP(ZC-1)이면 `rows` 로 데이터베이스의 행 수를 함께 말한다. */
export const importedNotice = (pages: number, databases = 0, rows?: number): string => {
  if (databases === 0) return `${pages}개 페이지를 가져왔습니다.`
  const tables = `${databases}개 데이터베이스${rows === undefined ? '' : `(행 ${rows.toLocaleString('en-US')}개)`}`
  return pages === 0 ? `${tables}를 가져왔습니다.` : `${pages}개 페이지와 ${tables}를 가져왔습니다.`
}

const TYPE_LABELS: readonly (readonly [string, string])[] = [
  ['number', '숫자'],
  ['checkbox', '체크박스'],
  ['date', '날짜'],
  ['url', 'URL'],
  ['email', '이메일'],
]

/** 데이터베이스 줄의 요약 — 행 수와 알아본 유형(글 열은 말하지 않는다) · ZIP(ZC-1)이면 본문을 넣은 행과 파일에서 더한 행. */
export function databaseSummary(database: {
  readonly rows: number
  readonly columns: number
  readonly types: Readonly<Record<string, number>>
  readonly bodies?: number
  readonly added?: number
}): string {
  const types = TYPE_LABELS.filter(([key]) => (database.types[key] ?? 0) > 0).map(([key, label]) => `${label} ${database.types[key]}`)
  const bodies = database.bodies ? [`본문 ${database.bodies.toLocaleString('en-US')}개`] : []
  const added = database.added ? [`파일에서 더한 행 ${database.added.toLocaleString('en-US')}개`] : []
  return [`행 ${database.rows.toLocaleString('en-US')}개`, `열 ${database.columns}개`, ...types, ...bodies, ...added].join(' · ')
}

const LOSS_LABELS: readonly (readonly [string, string])[] = [
  ['html', 'HTML'],
  ['embeds', '끼워 넣은 화면 · 입력칸'],
  ['images', '이미지'],
  ['links', '링크(글자만 남김)'],
  ['formatting', '꾸밈'],
  // Word 문서(WD-1)
  ['comments', '주석'],
  ['revisions', '변경 내역'],
  ['headers', '머리글 · 바닥글'],
  ['textboxes', '글상자'],
  ['shapes', '도형'],
  ['equations', '수식'],
]

/** 옮기지 못한 것의 요약 — 없으면 빈 문자열. */
export function lossesSummary(losses: Readonly<Record<string, number>> | null | undefined): string {
  if (!losses) return ''
  const parts = LOSS_LABELS.filter(([key]) => (losses[key] ?? 0) > 0).map(([key, label]) => `${label} ${losses[key]}개`)
  return parts.length === 0 ? '' : `옮기지 못한 것: ${parts.join(' · ')}`
}
