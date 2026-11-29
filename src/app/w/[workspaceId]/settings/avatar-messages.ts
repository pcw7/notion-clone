/**
 * 프로필 사진 패널의 문구 — AC-5 (F-14-15 · DOM · DB 없음)
 *
 * 거부 코드의 말을 한 곳에 둔다. 판정은 서버다(`auth/profile.ts` — 형식은 바이트가 정한다).
 */

export function avatarFailureMessage(reason: unknown): string {
  switch (reason) {
    case 'unsupported_type':
      return 'PNG · JPEG · GIF · WEBP 이미지만 올릴 수 있습니다.'
    case 'too_large':
      return '사진이 너무 큽니다. 1MB 까지 올릴 수 있습니다.'
    case 'empty_file':
      return '빈 파일은 올릴 수 없습니다.'
    case 'session_required':
      return '이 연결로는 프로필을 바꿀 수 없습니다.'
    case 'unauthenticated':
      return '이 기기의 로그인이 풀렸습니다. 다시 로그인해 주세요.'
  }
  return '사진을 바꾸지 못했습니다. 잠시 뒤 다시 해 주세요.'
}

export const AVATAR_OFFLINE = '연결에 실패했습니다. 사진은 그대로입니다.'
export const AVATAR_UPLOADED = '사진을 바꿨습니다. 모든 워크스페이스에서 같은 사진이 보입니다.'
export const AVATAR_REMOVED = '사진을 지웠습니다. 이름의 첫 글자가 보입니다.'
