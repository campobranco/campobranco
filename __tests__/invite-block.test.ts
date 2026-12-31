import { getInviteBlockReason } from '@/lib/utils/inviteBlock';

const reason = (data: Parameters<typeof getInviteBlockReason>[0]) => getInviteBlockReason(data, 'congA', 'Central');

describe('getInviteBlockReason', () => {
    it('libera conta nova, publicador sem congregação e quem já é da congregação', () => {
        expect(reason(null)).toBeNull();
        expect(reason({ role: 'PUBLICADOR', congregationId: null })).toBeNull();
        expect(reason({ role: 'ANCIAO', congregationId: 'congA' })).toBeNull();
    });

    it.each([
        ['ANCIAO', 'superintendente de serviço'],
        ['SERVO', 'servo de territórios'],
        ['SC', 'superintendente de circuito'],
        ['ADMIN', 'administrador'],
    ])('explica o bloqueio para %s', (role, label) => {
        expect(reason({ role, congregationId: null })).toContain(label);
    });

    it('orienta o publicador vinculado a outra congregação', () => {
        expect(reason({ role: 'PUBLICADOR', congregationId: 'congB' })).toContain('outra congregação');
    });
});
