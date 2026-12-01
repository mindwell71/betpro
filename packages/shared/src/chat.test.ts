import { describe, expect, it } from 'vitest';
import { chatDisplayName, cleanChatText } from './chat';

describe('chat helpers', () => {
  it('shows first name and last initial, never more', () => {
    expect(chatDisplayName('Tendai Moyo', 5)).toBe('Tendai M.');
    expect(chatDisplayName('  rudo   chipo  banda ', 5)).toBe('rudo B.');
    expect(chatDisplayName('Farai', 5)).toBe('Farai');
    expect(chatDisplayName(null, 42)).toBe('Player 42');
    expect(chatDisplayName('   ', 42)).toBe('Player 42');
  });

  it('cleans control and direction-override characters and extra blank lines', () => {
    expect(cleanChatText('  hi‮there\u0007 \r\n\r\n\r\n\r\nbye  ')).toBe('hithere \n\nbye');
  });
});
