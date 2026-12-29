import { formatRelativeDate } from '../lib/dateUtils';

const NOW = new Date(2026, 5, 15, 12, 0, 0);
const daysFromNow = (days: number) => new Date(2026, 5, 15 + days, 12, 0, 0);
const relative = (days: number) => formatRelativeDate(daysFromNow(days)).match(/\((.*)\)$/)?.[1];

describe('formatRelativeDate', () => {
    beforeEach(() => {
        jest.useFakeTimers().setSystemTime(NOW);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('mantém a data no formato dd/mm/aaaa antes do texto relativo', () => {
        expect(formatRelativeDate(daysFromNow(1))).toBe('16/06/2026 (em 1 dia)');
        expect(formatRelativeDate(daysFromNow(-1))).toBe('14/06/2026 (1 dia atrás)');
    });

    it('mostra "hoje" para a data atual', () => {
        expect(relative(0)).toBe('hoje');
    });

    it.each([
        [1, 'em 1 dia'],
        [10, 'em 10 dias'],
        [40, 'em 1 mês'],
        [70, 'em 2 meses'],
        [400, 'em 1 ano'],
        [800, 'em 2 anos'],
    ])('futuro: %i dias -> "%s"', (days, expected) => {
        expect(relative(days)).toBe(expected);
    });

    it.each([
        [-1, '1 dia atrás'],
        [-10, '10 dias atrás'],
        [-40, '1 mês atrás'],
        [-70, '2 meses atrás'],
        [-400, '1 ano atrás'],
        [-800, '2 anos atrás'],
    ])('passado: %i dias -> "%s"', (days, expected) => {
        expect(relative(days)).toBe(expected);
    });

    it('usa a mesma magnitude nos dois sentidos para qualquer distância', () => {
        const mismatches: number[] = [];
        for (let days = 1; days <= 1200; days++) {
            const past = relative(-days)?.replace(/ atrás$/, '');
            const future = relative(days)?.replace(/^em /, '');
            if (past !== future) mismatches.push(days);
        }
        expect(mismatches).toEqual([]);
    });
});
