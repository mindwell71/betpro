/** Chat rules shared by the API and the apps. */
export const CHAT_MAX_LENGTH = 1000;
export const CHAT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const CHAT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Pictures are stored at most this many pixels on the longest side. */
export const CHAT_IMAGE_MAX_SIDE = 1600;
export const STAFF_DISPLAY_NAME = 'BetProStar Support';

/**
 * The name other players see: first name and last initial ("Tendai M."), never a phone number.
 * Players without a name are shown as "Player <id>".
 */
export function chatDisplayName(fullName: string | null | undefined, userId: number): string {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return `Player ${userId}`;
  const first = parts[0]!.slice(0, 20);
  return parts.length > 1 ? `${first} ${parts.at(-1)!.charAt(0).toUpperCase()}.` : first;
}

/** Clean up a message: trim, collapse runs of blank lines, drop control characters. */
export function cleanChatText(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
