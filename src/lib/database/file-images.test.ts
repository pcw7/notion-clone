import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { fileCellImages } from './file-images.ts'

const W = 'ws'
const href = (id: string) => `/api/workspaces/${W}/files/${id}/content`

describe('file-images — 칸의 파일 → 크게 볼 목록', () => {
  it('그림이 아닌 파일은 빼고 칸의 차례를 지킨다 · 처음 자리는 누른 파일', () => {
    const files = [
      { id: 'a', name: '하나.png' },
      { id: 'b', name: '메모.txt' },
      { id: 'c', name: '둘.JPG' },
      { id: 'd', name: '벡터.svg' },
      { id: 'e', name: '셋.webp' },
    ]
    const { images, start } = fileCellImages(W, files, 'e')
    assert.deepEqual(images.map((i) => i.alt), ['하나.png', '둘.JPG', '셋.webp'])
    assert.equal(start, 2)
    assert.equal(fileCellImages(W, files, 'c').start, 1)
  })

  it('이름이 겹쳐도 id 로 자리를 찾는다', () => {
    const files = [
      { id: 'a', name: '사진.png' },
      { id: 'b', name: '사진.png' },
    ]
    const { images, start } = fileCellImages(W, files, 'b')
    assert.equal(start, 1)
    assert.deepEqual(images.map((i) => i.src), [href('a'), href('b')])
  })

  it('그림이 하나 — 이름이 대체 글과 캡션 · 올린 파일이라 내려받기 주소', () => {
    const { images, start } = fileCellImages(W, [{ id: 'a', name: '화면.gif' }], 'a')
    assert.equal(start, 0)
    assert.deepEqual(images, [{ src: href('a'), alt: '화면.gif', caption: '화면.gif', external: false, download: `${href('a')}?download=1` }])
  })

  it('그림이 아닌 파일 · 칸에 없는 id 는 -1', () => {
    const files = [{ id: 'a', name: '메모.txt' }]
    assert.equal(fileCellImages(W, files, 'a').start, -1)
    assert.equal(fileCellImages(W, files, 'z').start, -1)
  })
})
