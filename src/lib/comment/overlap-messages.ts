/** 겹친 하이라이트의 스레드 고르개 문구(HL-1 · 한국어). */

export const overlapMessages = {
  title: (n: number): string => `이 자리의 코멘트 ${n}개`,
  groupLabel: '이 자리의 코멘트 고르기',
  choiceLabel: (author: string, preview: string): string => `${author}의 코멘트 보기 — ${preview}`,
  emptyPreview: '(내용 없음)',
} as const

/** 첫 줄의 앞부분 — 고르개 단추에 보인다. */
export function previewOf(text: string, max = 24): string {
  const line = text.split('\n')[0]!.trim()
  if (line === '') return overlapMessages.emptyPreview
  return line.length > max ? `${line.slice(0, max)}…` : line
}
