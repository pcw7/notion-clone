/**
 * 파일 칸의 그림을 크게 보기 (IZ-2 · F-01-15) — 넘기는 목록과 처음 자리. 순수 함수.
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 IZ-2]
 */

import { fileContentHref, isImageName } from './file-chip.ts'

/** `ImageViewer` 의 `ViewerImage` 와 같은 모양(화면 모듈을 끌어오지 않게 여기 따로 적는다). */
export type FileCellImage = {
  readonly src: string
  readonly alt: string
  readonly caption: string
  readonly external: false
  readonly download: string
}

/**
 * 칸의 파일 가운데 그림만 칸의 차례대로. 처음 자리는 **id** 로 찾는다(이름은 겹칠 수 있다). 누른 파일이 그림이 아니거나 칸에 없으면 `start` 는 -1.
 */
export function fileCellImages(
  workspaceId: string,
  files: readonly { readonly id: string; readonly name: string }[],
  fileId: string,
): { readonly images: readonly FileCellImage[]; readonly start: number } {
  const pictures = files.filter((file) => isImageName(file.name))
  const images = pictures.map((file): FileCellImage => {
    const src = fileContentHref(workspaceId, file.id)
    return { src, alt: file.name, caption: file.name, external: false, download: `${src}?download=1` }
  })
  return { images, start: pictures.findIndex((file) => file.id === fileId) }
}
