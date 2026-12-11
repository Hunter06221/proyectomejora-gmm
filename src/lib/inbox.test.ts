import { describe, expect, it } from 'vitest';
import { timeAgo, unreadCount, type Notice } from './inbox';

const NOW = new Date('2026-11-30T12:00:00Z').getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000; const H = 60 * MIN; const D = 24 * H;

describe('bandeja de avisos', () => {
  it('cuenta solo los no leídos', () => {
    const n = (id: string, read_at: string | null): Notice => ({ id, title: 't', body: '', url: '/', created: ago(0), read_at });
    expect(unreadCount([n('1', null), n('2', ago(MIN)), n('3', null)])).toBe(2);
    expect(unreadCount([])).toBe(0);
  });
  it('tiempo transcurrido en español', () => {
    expect(timeAgo(ago(20_000), NOW)).toBe('ahora');
    expect(timeAgo(ago(5 * MIN), NOW)).toBe('hace 5 min');
    expect(timeAgo(ago(3 * H), NOW)).toBe('hace 3 h');
    expect(timeAgo(ago(30 * H), NOW)).toBe('ayer');
    expect(timeAgo(ago(4 * D), NOW)).toBe('hace 4 días');
    expect(timeAgo(ago(20 * D), NOW)).toMatch(/^\d{2}-\d{2}$|^\d{2}\/\d{2}$/);
  });
});
