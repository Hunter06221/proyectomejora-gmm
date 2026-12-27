import { describe, expect, it } from 'vitest';
import { areaAndAncestors, areaAndDescendants, areaOptions } from './areas';
import { areaOwners } from '../../supabase/functions/send-push/recipients.ts';
import { buildSeed } from './seed';

const areas = [{ id: 'cr', nombre: 'Cristales' }, { id: 'co', nombre: 'Corte', parent_id: 'cr' }, { id: 'pu', nombre: 'Pulido', parent_id: 'cr' }, { id: 'al', nombre: 'Aluminio' }];

describe('áreas anidadas', () => {
  it('el grupo incluye a sus hijas y las hijas ven a su madre', () => {
    expect([...areaAndDescendants('cr', areas)].sort()).toEqual(['co', 'cr', 'pu']);
    expect(areaAndAncestors('co', areas)).toEqual(['co', 'cr']);
    expect(areaOptions(areas).map((o) => `${o.depth}${o.area.id}`)).toEqual(['0cr', '1co', '1pu', '0al']);
  });
  it('quien tiene asignada Cristales es responsable de los equipos de Corte', () => {
    const assets = [{ id: 'm', parent_id: null, area_id: 'co' }];
    expect(areaOwners('m', assets, [{ profile_id: 's1', asset_id: null, area_id: 'cr' }], areas)).toEqual(['s1']);
  });
  it('la semilla cuelga Corte, Pulido, Destaje, Impresión y Horno de Cristales', () => {
    const a = buildSeed().areas;
    expect(a.filter((x) => x.parent_id === 'area-cristales').map((x) => x.nombre).sort()).toEqual(['Corte', 'Destaje', 'Horno', 'Impresión', 'Pulido']);
  });
});
