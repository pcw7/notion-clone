/**
 * 안 쓰는 export 찾기 (순수 · HC-2) — `unused-exports.test.ts` 가 저장소에 대고 돌린다.
 *
 * 제품 파일이 `export` 한 함수 · 상수 · 클래스 · 형의 이름이 **다른 파일에도, 그 파일의 다른 줄에도** 나오지 않으면 안 쓰는 것이다.
 * 정규식으로 읽는다 — 컴파일러가 아니라 "이름이 어디에도 없는가"만 본다.
 *
 *   · 첫째 규칙(`findUnusedExports`)은 시험에서만 써도 쓰는 것으로 센다.
 *   · 둘째 규칙(`findTestOnlyExports` · HC-12)은 제품 파일(`src/lib/testing/` 밖)의 export 가 시험에서만 쓰이면 잡는다. 일부러 남기는 것
 *     (모듈 안의 상태를 보거나 비우는 갈고리 · 시험이 굳히는 규칙의 값)은 **선언 바로 위 주석에 `시험용`** 이라 적는다 — 따로 이름 목록을 두지 않는다.
 *   · 주석에만 나오는 이름은 쓰인 것으로 치지 않는다 — 줄 앞의 `//` 와 줄 앞에서 여는 블록 주석 · JSX 의 주석 묶음을 걷고 본다.
 *     코드 뒤에 붙은 `//` 주석과 글자열은 걷지 않는다(글자열로 부르는 곳이 있을 수 있다) — 거기 나오면 쓰인 것이다.
 *   · 같은 이름을 쓰는 다른 것이 있으면 놓친다(느슨한 쪽으로 틀린다).
 *   · `export default` 와 `export { … }` 묶음은 보지 않는다.
 *   · Next 의 파일 규약 파일(`src/app` 의 page · route 따위 · `src/proxy.ts`)이 규약 이름으로 내보내는 것은 프레임워크가 쓴다.
 */

export type SourceFile = {
  /** 저장소 뿌리에서의 경로(`/` 로 가른다). */
  readonly path: string
  readonly text: string
  /** 이 파일의 export 를 따지는가 — 아니면 이름을 쓰는 쪽으로만 센다. */
  readonly checked: boolean
}

export type UnusedExport = { readonly path: string; readonly line: number; readonly name: string }

const DECLARATION = /^\s*export\s+(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(?:const\s+(?=enum\b))?(?:function|const|let|var|class|type|interface|enum)(?:\s*\*\s*|\s+)([A-Za-z_$][A-Za-z0-9_$]*)/

// 이름은 ASCII 만 본다 — 저장소의 export 이름은 모두 ASCII 고, 유니코드 낱말 가르기는 파일 전부를 읽는 데 다섯 배 걸린다
const IDENTIFIER = /[A-Za-z_$][A-Za-z0-9_$]*/g

// Next 의 파일 규약(`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions` · `04-functions`)
const NEXT_FILE =
  /^src\/(?:app\/(?:.*\/)?(?:page|layout|route|loading|error|global-error|not-found|global-not-found|template|default|forbidden|unauthorized|icon|apple-icon|opengraph-image|twitter-image|manifest|robots|sitemap)|proxy|middleware|instrumentation|instrumentation-client|mdx-components)\.(?:ts|tsx)$/

const NEXT_NAMES: ReadonlySet<string> = new Set([
  ...['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'],
  ...['metadata', 'generateMetadata', 'viewport', 'generateViewport', 'generateStaticParams', 'generateImageMetadata', 'generateSitemaps'],
  ...['dynamic', 'dynamicParams', 'revalidate', 'fetchCache', 'runtime', 'preferredRegion', 'maxDuration', 'instant', 'prefetch'],
  ...['size', 'contentType', 'alt', 'config', 'proxy', 'middleware', 'register', 'onRequestError', 'onRouterTransitionStart', 'useMDXComponents'],
])

/** 주석을 지운다 — 줄 수는 그대로 둔다. */
function withoutComments(text: string): string {
  const blank = (match: string): string => match.replace(/[^\n]/g, '')
  return text
    .replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, blank)
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, blank)
    .replace(/^[ \t]*\/\/.*$/gm, blank)
}

/** 시험 쪽 파일 — 시험 파일과 시험 도구 폴더(HC-12). */
const TEST_PATH = /\.test\.(?:ts|tsx|mjs|js)$|^src\/lib\/testing\//

type ReadFile = SourceFile & { readonly code: string; readonly names: ReadonlySet<string> }

function readAll(files: readonly SourceFile[]): ReadFile[] {
  return files.map((file) => {
    const code = withoutComments(file.text)
    return { ...file, code, names: new Set(code.match(IDENTIFIER)) }
  })
}

/** 이름 → 그 이름이 나오는 파일 수. */
function countFiles(read: readonly ReadFile[]): Map<string, number> {
  const fileCount = new Map<string, number>()
  for (const { names } of read) for (const name of names) fileCount.set(name, (fileCount.get(name) ?? 0) + 1)
  return fileCount
}

/** 따지는 파일의 export 가운데 **그 파일의 다른 줄에는 나오지 않는** 것 — 다른 파일은 부르는 쪽이 본다. */
function unusedInOwnFile(file: ReadFile, usedElsewhere: (name: string) => boolean): UnusedExport[] {
  const lines = file.code.split('\n')
  /** 이름 → 선언한 줄들(오버로드는 여럿). */
  const declared = new Map<string, number[]>()
  lines.forEach((text, index) => {
    const name = DECLARATION.exec(text)?.[1]
    if (name !== undefined) declared.set(name, [...(declared.get(name) ?? []), index])
  })
  const found: UnusedExport[] = []
  for (const [name, at] of declared) {
    if (usedElsewhere(name)) continue
    if (NEXT_NAMES.has(name) && NEXT_FILE.test(file.path)) continue
    const word = new RegExp(`(?<![A-Za-z0-9_$])${name.replaceAll('$', '\\$')}(?![A-Za-z0-9_$])`)
    if (lines.some((text, index) => !at.includes(index) && word.test(text))) continue
    found.push({ path: file.path, line: at[0]! + 1, name })
  }
  return found
}

export function findUnusedExports(files: readonly SourceFile[]): UnusedExport[] {
  const read = readAll(files)
  const fileCount = countFiles(read)
  return read.filter((file) => file.checked).flatMap((file) => unusedInOwnFile(file, (name) => (fileCount.get(name) ?? 0) > 1))
}

/** 선언 바로 위에 붙은 주석(`//` 줄들 · 블록 주석). `line` 은 1부터다. */
function commentAbove(text: string, line: number): string {
  const lines = text.split('\n')
  const above: string[] = []
  let inBlock = false
  for (let index = line - 2; index >= 0; index -= 1) {
    const trimmed = lines[index]!.trim()
    if (!inBlock && trimmed.endsWith('*/')) inBlock = true
    if (!inBlock && !trimmed.startsWith('//')) break
    above.push(trimmed)
    if (inBlock && trimmed.includes('/*')) inBlock = false
  }
  return above.join('\n')
}

/**
 * 시험만 쓰는 제품 export (HC-12) — 시험 쪽이 아닌 파일 어디에도(그 파일의 다른 줄에도) 이름이 없고 시험에는 있다.
 * 선언 바로 위 주석에 `시험용` 이라 적혀 있으면 지난다.
 */
export function findTestOnlyExports(files: readonly SourceFile[]): UnusedExport[] {
  const read = readAll(files)
  const fileCount = countFiles(read)
  const productCount = countFiles(read.filter((file) => !TEST_PATH.test(file.path)))
  return read
    .filter((file) => file.checked && !TEST_PATH.test(file.path))
    .flatMap((file) =>
      // 어디에도 없는 것은 `findUnusedExports` 의 몫이다
      unusedInOwnFile(file, (name) => (productCount.get(name) ?? 0) > 1 || (fileCount.get(name) ?? 0) <= 1).filter(
        (found) => !commentAbove(file.text, found.line).includes('시험용'),
      ),
    )
}
