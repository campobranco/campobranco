import { fetchCircuitMembers, CIRCUIT_QUERY_CHUNK } from '../lib/utils/circuitMembers';

type Docs = Record<string, any>;
let data: Record<'congregations' | 'users', Docs>;
const inSizes: number[] = [];

jest.mock('firebase/firestore', () => ({
    collection: (_db: unknown, name: string) => name,
    doc: (name: string, id: string) => ({ name, id }),
    where: (field: string, op: string, value: any) => ({ field, op, value }),
    query: (name: string, filter: any) => ({ name, filter }),
    getDoc: async ({ name, id }: any) => {
        const found = (data as any)[name][id];
        return { id, exists: () => !!found, data: () => found };
    },
    getDocs: async ({ name, filter }: any) => {
        if (filter.op === 'in') inSizes.push(filter.value.length);
        const docs = Object.entries((data as any)[name] as Docs)
            .filter(([, d]) => filter.op === 'in' ? filter.value.includes(d[filter.field]) : d[filter.field] === filter.value)
            .map(([id, d]) => ({ id, data: () => d }));
        return { docs };
    },
}));

beforeEach(() => {
    inSizes.length = 0;
    data = {
        congregations: { a: { circuitCode: 'LS-04' }, b: { circuitCode: 'LS-04' }, x: { circuitCode: 'SP-56' } },
        users: {
            sc: { role: 'SC', circuitId: 'LS-04' },
            semCarimbo: { congregationId: 'a' },
            divergente: { congregationId: 'b', circuitCode: 'SP-56' },
            carimbado: { congregationId: 'a', circuitCode: 'LS-04' },
            semCongregacao: { circuitCode: 'LS-04' },
            outro: { congregationId: 'x', circuitCode: 'SP-56' },
            carimboAntigo: { congregationId: 'x', circuitCode: 'LS-04' },
        },
    };
});

const ids = async () => (await fetchCircuitMembers({} as any, 'LS-04', 'sc')).map(u => u.id).sort();

describe('membros do circuito para o SC', () => {
    it('traz quem é de congregação do circuito sem o carimbo ou com carimbo divergente', async () => {
        expect(await ids()).toEqual(expect.arrayContaining(['semCarimbo', 'divergente']));
    });

    it('não traz membro de congregação de outro circuito, nem por carimbo antigo', async () => {
        const found = await ids();
        expect(found).not.toContain('outro');
        expect(found).not.toContain('carimboAntigo');
    });

    it('inclui o próprio SC sem congregação e não repete quem vem de duas consultas', async () => {
        expect(await ids()).toEqual(['carimbado', 'divergente', 'sc', 'semCarimbo', 'semCongregacao']);
    });

    it('divide as congregações em lotes e funciona sem nenhuma', async () => {
        for (let i = 0; i < 20; i++) data.congregations[`c${i}`] = { circuitCode: 'LS-04' };
        data.users.ultimo = { congregationId: 'c19' };
        expect(await ids()).toContain('ultimo');
        expect(Math.max(...inSizes)).toBe(CIRCUIT_QUERY_CHUNK);

        data.congregations = {};
        expect(await ids()).toEqual(['sc', 'semCongregacao']);
    });
});
