import {
    circuitOptions,
    congregationsOfCircuit,
    initialCircuit,
    congregationAfterCircuitChange,
} from '../lib/utils/reportsCascade';

const list = [
    { id: 'ls', name: 'LS Catanduva', circuitCode: 'LS-04' },
    { id: 'outra-ls', name: 'Outra LS', circuitCode: 'LS-04' },
    { id: 'sp', name: 'Congregação SP', circuitCode: 'SP-56' },
    { id: 'sem', name: 'Sem circuito' },
];

describe('relatórios: cascata circuito → congregação', () => {
    it('lista circuitos únicos ordenados, sem circuito por último', () => {
        expect(circuitOptions(list)).toEqual(['LS-04', 'SP-56', '']);
        expect(circuitOptions([])).toEqual([]);
    });

    it('congregação só aparece depois de escolher o circuito, filtrada por ele', () => {
        expect(congregationsOfCircuit(list, null)).toEqual([]);
        expect(congregationsOfCircuit(list, 'LS-04').map(c => c.id)).toEqual(['ls', 'outra-ls']);
        expect(congregationsOfCircuit(list, 'SP-56').map(c => c.id)).toEqual(['sp']);
        expect(congregationsOfCircuit(list, '').map(c => c.id)).toEqual(['sem']);
        expect(congregationsOfCircuit(list, 'RJ-01')).toEqual([]);
    });

    it('circuito inicial é o da congregação vinculada; SC cai no próprio; master sem vínculo escolhe', () => {
        expect(initialCircuit(list, 'ls', null)).toBe('LS-04');
        expect(initialCircuit(list, 'sem', null)).toBe('');
        expect(initialCircuit(list, null, 'SP-56')).toBe('SP-56');
        expect(initialCircuit(list, 'ALL', null)).toBeNull();
        expect(initialCircuit(list, null, null)).toBeNull();
    });

    it('trocar de circuito limpa congregação de outro circuito e mantém a do mesmo', () => {
        expect(congregationAfterCircuitChange(list, 'SP-56', 'ls')).toBeNull();
        expect(congregationAfterCircuitChange(list, 'LS-04', 'ls')).toBe('ls');
        expect(congregationAfterCircuitChange(list, '', 'sem')).toBe('sem');
        expect(congregationAfterCircuitChange(list, 'LS-04', null)).toBeNull();
    });
});
