import { describe, expect, it } from 'vitest';
import { formatCLP, sumNum, toNum } from './format';

describe('helpers de números y moneda CLP', () => {
  it('convierte números y textos numéricos de PostgREST', () => {
    expect(toNum(1500000)).toBe(1500000);
    expect(toNum('1500000')).toBe(1500000);
    expect(toNum(' 119000.00 ')).toBe(119000);
    expect(toNum('12,5')).toBe(12.5);
    expect(toNum(0)).toBe(0);
    expect(toNum('0')).toBe(0);
  });

  it('usa fallback para null, undefined, cadena vacía y valores no numéricos', () => {
    expect(toNum(null)).toBe(0);
    expect(toNum(undefined)).toBe(0);
    expect(toNum('')).toBe(0);
    expect(toNum(Number.NaN)).toBe(0);
    expect(toNum('abc')).toBe(0);
    expect(toNum(null, -1)).toBe(-1);
    expect(toNum(Number.POSITIVE_INFINITY, 5)).toBe(5);
  });

  it('suma correctamente montos que llegan como texto sin concatenar', () => {
    const rows = [{ monto: '1500000' }, { monto: '119000' }];
    expect(sumNum(rows, (r) => r.monto)).toBe(1619000);
    expect(sumNum([{ monto: null }, { monto: '' }, { monto: 25000 }], (r) => r.monto)).toBe(25000);
    expect(sumNum([], () => 0)).toBe(0);
  });

  it('formatea CLP con separador de miles y maneja vacíos', () => {
    expect(formatCLP(1500000)).toBe('$1.500.000');
    expect(formatCLP('1500000')).toBe('$1.500.000');
    expect(formatCLP('119000.4')).toBe('$119.000');
    expect(formatCLP(0)).toBe('$0');
    expect(formatCLP(null)).toBe('—');
    expect(formatCLP(undefined)).toBe('—');
    expect(formatCLP('')).toBe('—');
    expect(formatCLP(null, { empty: '$0' })).toBe('$0');
  });
});
