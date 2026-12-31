import { fetchCircuitStats } from '../lib/utils/circuitStats';
import { residentsOf, totalResidents, totalResidentsFromAggregates } from '../lib/utils/residents';

let data: Record<string, Record<string, any>>;

jest.mock('firebase/firestore', () => {
    const run = ({ name, filters }: any) => Object.entries((data[name] || {}) as Record<string, any>)
        .filter(([, d]) => filters.every(({ field, op, value }: any) =>
            op === 'in' ? value.includes(d[field])
                : op === '>' ? typeof d[field] === 'number' && d[field] > value
                    : d[field] === value))
        .map(([id, d]) => ({ id, data: () => d }));
    return {
        collection: (_db: unknown, name: string) => ({ name, filters: [] }),
        where: (field: string, op: string, value: any) => ({ field, op, value }),
        query: (ref: any, ...filters: any[]) => ({ name: ref.name, filters: [...ref.filters, ...filters] }),
        getDocs: async (q: any) => ({ docs: run(q) }),
        getCountFromServer: async (q: any) => ({ data: () => ({ count: run(q).length }) }),
        count: () => 'count',
        sum: (field: string) => ({ field }),
        getAggregateFromServer: async (q: any, spec: any) => ({
            data: () => Object.fromEntries(Object.entries(spec).map(([key, agg]: any) => [key, agg === 'count'
                ? run(q).length
                : run(q).reduce((total, d) => total + (Number(d.data()[agg.field]) || 0), 0)])),
        }),
    };
});

const serviceYear = { start: new Date('2026-09-01'), end: new Date('2027-08-31') };
const stats = (includeResidents = true) => fetchCircuitStats({} as any, 'LS-04', { includeResidents, serviceYear });
const addr = (congregationId: string, extra: object = {}) => ({ congregationId, isActive: true, ...extra });

beforeEach(() => {
    data = {
        congregations: { a: { name: 'A', circuitCode: 'LS-04' }, b: { name: 'B', circuitCode: 'LS-04' }, x: { circuitCode: 'SP-56' } },
        cities: { c1: { congregationId: 'a' }, c2: { congregationId: 'b' }, c3: { congregationId: 'x' } },
        territories: {
            t1: { congregationId: 'a' },
            t2: { congregationId: 'a' },
            t3: { congregationId: 'b', manualLastCompletedDate: '2026-10-10' },
            t4: { congregationId: 'b' },
            t9: { congregationId: 'x', lastVisit: '2026-10-10' },
        },
        addresses: {
            semNumero: addr('a'),
            casal: addr('a', { gender: 'CASAL' }),
            informado: addr('b', { residentsCount: 5 }),
            casalInformado: addr('b', { gender: 'CASAL', residentsCount: 3 }),
            zerado: addr('b', { residentsCount: 0 }),
            inativo: { congregationId: 'a', isActive: false, residentsCount: 9 },
            fora: addr('x', { residentsCount: 40 }),
        },
        visits: { v1: { congregationId: 'a' }, v2: { congregationId: 'b' }, v3: { congregationId: 'b' }, v4: { congregationId: 'x' } },
        shared_lists: {
            l1: { congregationId: 'a', status: 'completed', returnedAt: '2026-11-01', territoryId: 't1', items: ['t1', 'idDeEndereco'] },
            l2: { congregationId: 'a', status: 'archived', returnedAt: '2025-11-01', territoryId: 't2' },
        },
    };
});

describe('números do circuito', () => {
    it('soma as duas congregações em todas as métricas', async () => {
        expect(await stats()).toMatchObject({ cities: 2, maps: 4, addresses: 5, visits: 3, residents: 1 + 2 + 5 + 3 + 1 });
        expect((await stats()).congregations.map(c => c.id)).toEqual(['a', 'b']);
    });

    it('cobertura usa os mapas do circuito inteiro, sem repetir nem contar id que não é território', async () => {
        data.shared_lists.l3 = { congregationId: 'a', status: 'completed', returnedAt: '2026-12-01', territoryId: 't1' };
        expect((await stats()).coverage).toBe(50); // t1 (cartão) e t3 (data manual) de 4
    });

    it('não lê moradores em circuito tradicional', async () => {
        expect((await stats(false)).residents).toBe(0);
    });

    it('circuito sem congregação fica zerado', async () => {
        data.congregations = {};
        expect(await stats()).toMatchObject({ cities: 0, maps: 0, addresses: 0, residents: 0, visits: 0, coverage: 0 });
    });
});

describe('moradores', () => {
    it('número informado prevalece; sem ele casal vale 2 e o resto 1', () => {
        expect(residentsOf({ gender: 'CASAL', residentsCount: 3 })).toBe(3);
        expect(residentsOf({ gender: 'casal' })).toBe(2);
        expect(residentsOf({ residentsCount: 0 })).toBe(1);
        expect(residentsOf({})).toBe(1);
    });

    it('a conta por agregados dá o mesmo que somar endereço por endereço', () => {
        // exemplo do relato: 109 endereços, só 2 moradores informados em número
        const list = [{ residentsCount: 2 }, ...Array.from({ length: 108 }, () => ({}))];
        expect(totalResidents(list)).toBe(110);
        expect(totalResidentsFromAggregates({ addresses: 109, informedAddresses: 1, informedSum: 2, couples: [] })).toBe(110);
    });
});
