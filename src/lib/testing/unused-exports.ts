/**
 * 안 쓰는 export 찾기 (순수 · HC-2) — `unused-exports.test.ts` 가 저장소에 대고 돌린다.
 *
 * 제품 파일이 `export` 한 함수 · 상수 · 클래스 · 형의 이름이 **다른 파일에도, 그 파일의 다른 줄에도** 나오지 않으면 안 쓰는 것이다.
 * 정규식으로 읽는다 — 컴파일러가 아니라 "이름이 어디에도 없는가"만 본다.
 *
 *   · 시험에서만 써도 쓰는 것이다.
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

export function findUnusedExports(files: readonly SourceFile[]): UnusedExport[] {
  const read = files.map((file) => {
    const code = withoutComments(file.text)
    return { ...file, code, names: new Set(code.match(IDENTIFIER)) }
  })
  /** 이름 → 그 이름이 나오는 파일 수. */
  const fileCount = new Map<string, number>()
  for (const { names } of read) for (const name of names) fileCount.set(name, (fileCount.get(name) ?? 0) + 1)

  const unused: UnusedExport[] = []
  for (const { path, code, checked } of read) {
    if (!checked) continue
    const lines = code.split('\n')
    /** 이름 → 선언한 줄들(오버로드는 여럿). */
    const declared = new Map<string, number[]>()
    lines.forEach((text, index) => {
      const name = DECLARATION.exec(text)?.[1]
      if (name !== undefined) declared.set(name, [...(declared.get(name) ?? []), index])
    })
    for (const [name, at] of declared) {
      if ((fileCount.get(name) ?? 0) > 1) continue
      if (NEXT_NAMES.has(name) && NEXT_FILE.test(path)) continue
      const word = new RegExp(`(?<![A-Za-z0-9_$])${name.replaceAll('$', '\\$')}(?![A-Za-z0-9_$])`)
      if (lines.some((text, index) => !at.includes(index) && word.test(text))) continue
      unused.push({ path, line: at[0]! + 1, name })
    }
  }
  return unused
}
