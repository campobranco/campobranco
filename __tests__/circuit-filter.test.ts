import { parseCircuitParam, visibleCongregations } from '../lib/utils/circuitFilter';

const list = [
    { id: 'a', circuitCode: 'LS-04' },
    { id: 'b', circuitCode: 'SP-56' },
    { id: 'c', circuitCode: 'LS-04' },
    { id: 'd' },
];
const admin = { isAdmin: true, isCircuitOverseer: false, userCircuitId: null };
const overseer = { isAdmin: false, isCircuitOverseer: true, userCircuitId: 'SP-56' };
const ids = (scope: typeof admin | typeof overseer, param: string | null) =>
    visibleCongregations(list, scope, parseCircuitParam(param)).map(c => c.id);

describe('lista de congregações filtrada por circuito', () => {
    it('filtra só o circuito pedido', () => {
        expect(ids(admin, 'LS-04')).toEqual(['a', 'c']);
    });

    it('sem parâmetro lista tudo do escopo', () => {
        expect(ids(admin, null)).toEqual(['a', 'b', 'c', 'd']);
        expect(ids(overseer, null)).toEqual(['b']);
    });

    it('código inválido é ignorado', () => {
        for (const value of ['', 'ls-04', 'LS-4', 'LS-040', 'LS-04 ', 'xx', '../LS-04']) {
            expect(parseCircuitParam(value)).toBeNull();
            expect(ids(admin, value)).toEqual(['a', 'b', 'c', 'd']);
            expect(ids(overseer, value)).toEqual(['b']);
        }
    });

    it('SC não vê outro circuito pelo parâmetro', () => {
        expect(ids(overseer, 'LS-04')).toEqual([]);
        expect(ids(overseer, 'SP-56')).toEqual(['b']);
    });

    it('sem privilégio, ou SC sem circuito, nada aparece', () => {
        expect(ids({ ...overseer, userCircuitId: null as any }, null)).toEqual([]);
        expect(ids({ ...overseer, isCircuitOverseer: false }, 'SP-56')).toEqual([]);
    });

    it('circuito sem congregações fica vazio', () => {
        expect(ids(admin, 'RJ-01')).toEqual([]);
    });
});
