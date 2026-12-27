import { describe, expect, it } from 'vitest';
import { LIVE_TABLES, MIN_REFRESH_MS, REFRESH_EVERY_MS, debeRefrescar } from './refresh';

describe('refresco automático de datos', () => {
  it('refresca cuando pasó el mínimo desde el último y no hay otro en curso', () => {
    expect(debeRefrescar(0, MIN_REFRESH_MS, MIN_REFRESH_MS, false)).toBe(true);
    expect(debeRefrescar(1_000, 1_000 + 3 * MIN_REFRESH_MS, MIN_REFRESH_MS, false)).toBe(true);
  });
  it('no refresca si el último fue muy reciente', () => {
    expect(debeRefrescar(5_000, 5_000 + MIN_REFRESH_MS - 1, MIN_REFRESH_MS, false)).toBe(false);
  });
  it('no refresca si ya hay un refresco en curso, por mucho que haya pasado', () => {
    expect(debeRefrescar(0, 10 * REFRESH_EVERY_MS, MIN_REFRESH_MS, true)).toBe(false);
  });
  it('solo recarga las tablas que cambian a menudo, e incluye las fallas', () => {
    expect(LIVE_TABLES).toContain('failures');
    expect(LIVE_TABLES).toContain('feedback');
    expect(LIVE_TABLES).toContain('solpeds');
    expect(LIVE_TABLES).not.toContain('profiles');
    expect(new Set(LIVE_TABLES).size).toBe(LIVE_TABLES.length);
  });
  it('el temporizador es mayor que el mínimo entre refrescos', () => {
    expect(REFRESH_EVERY_MS).toBeGreaterThan(MIN_REFRESH_MS);
  });
});
