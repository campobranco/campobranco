/**
 * Teste real no canário: histórico do endereço sem entrada repetida e data de expiração
 * calculada na geração do link.
 */
import { addressStatusAlreadyRecorded } from '../lib/utils/visitHistory';
import { linkExpiryDate } from '../lib/utils/shareLink';

const day = (d: number, h = 12) => new Date(2026, 11, d, h).toISOString();

describe('histórico do endereço: o cadastro não repete a visita', () => {
    const visit = { status: 'contacted', visitDate: day(30, 9) };

    it('o último registro do cadastro já está nas visitas', () => {
        expect(addressStatusAlreadyRecorded([visit], 'contacted', day(30, 9))).toBe(true);
        // visita antiga, só com createdAt do Firestore
        expect(addressStatusAlreadyRecorded(
            [{ status: 'contacted', createdAt: { toDate: () => new Date(day(30)) } }], 'contacted', day(30))).toBe(true);
        // visita editada no mesmo dia sem o cadastro acompanhar
        expect(addressStatusAlreadyRecorded([visit], 'moved', day(30, 18))).toBe(true);
    });

    it('sem visita daquele dia, a entrada do cadastro continua', () => {
        expect(addressStatusAlreadyRecorded([], 'contacted', day(30))).toBe(false);
        expect(addressStatusAlreadyRecorded([visit], 'contacted', day(20))).toBe(false);
    });

    it('"não visitar" não some atrás de outra resposta do mesmo dia', () => {
        expect(addressStatusAlreadyRecorded([visit], 'doNotVisit', day(30))).toBe(false);
        expect(addressStatusAlreadyRecorded([{ ...visit, status: 'doNotVisit' }], 'doNotVisit', day(30))).toBe(true);
    });
});

it('a validade escolhida vira a data mostrada', () => {
    const from = new Date(2026, 11, 30, 19);
    expect(linkExpiryDate('7d', from)).toEqual(new Date(2027, 0, 6, 19));
    expect(linkExpiryDate('14d', from)).toEqual(new Date(2027, 0, 13, 19));
    expect(linkExpiryDate('30d', from)).toEqual(new Date(2027, 0, 29, 19));
    expect(linkExpiryDate('never', from)).toBeNull();
});
