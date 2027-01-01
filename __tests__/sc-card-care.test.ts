/**
 * Tela do cartão para o SC: cuida (exclui, remove responsável, menu) nas
 * congregações do próprio circuito, mesmo sem congregação no perfil ou com
 * outra do circuito; fora do circuito, não. Servo/ancião e granular seguem
 * só na própria congregação.
 */
import { canDeleteCard, canRemoveResponsible, caresForCard, hasCardMenuOptions } from '../lib/rbac';

const card = { congregationId: 'congA', assignedTo: 'pubA', status: 'active', title: 'Cartão' };
const circuit = ['congA', 'congB'];

describe('SC cuida do cartão no circuito', () => {
    it.each([
        ['sem congregação no perfil', null],
        ['com outra congregação do circuito', 'congB'],
        ['na própria congregação do cartão', 'congA'],
    ])('SC %s exclui e remove responsável', (_label, congregationId) => {
        const viewer = { uid: 'sc', role: 'SC', congregationId, circuitCongregationIds: circuit };
        expect(caresForCard(viewer, card)).toBe(true);
        expect(canDeleteCard(viewer, card)).toBe(true);
        expect(canRemoveResponsible(viewer, card)).toBe(true);
        expect(hasCardMenuOptions(viewer, card)).toBe(true);
    });

    it('SC de outro circuito não cuida, mesmo com a congregação no perfil', () => {
        const viewer = { uid: 'sc', role: 'SC', congregationId: 'congA', circuitCongregationIds: ['congFora'] };
        expect(caresForCard(viewer, card)).toBe(false);
        expect(canDeleteCard(viewer, card)).toBe(false);
        expect(canRemoveResponsible(viewer, card)).toBe(false);
    });

    it('SC sem a lista do circuito carregada não cuida', () => {
        const viewer = { uid: 'sc', role: 'SC', congregationId: 'congA' };
        expect(caresForCard(viewer, card)).toBe(false);
    });

    it('arquivado continua sem exclusão para o SC', () => {
        const viewer = { uid: 'sc', role: 'SC', congregationId: null, circuitCongregationIds: circuit };
        expect(canDeleteCard(viewer, { ...card, status: 'archived' })).toBe(false);
    });
});

describe('demais papéis não mudam', () => {
    it.each(['SERVO', 'ANCIAO'])('%s só na própria congregação', (role) => {
        expect(caresForCard({ role, congregationId: 'congA', circuitCongregationIds: circuit }, card)).toBe(true);
        expect(caresForCard({ role, congregationId: 'congB', circuitCongregationIds: circuit }, card)).toBe(false);
    });

    it('granular de mapas só na própria congregação', () => {
        const viewer = { role: 'PUBLICADOR', congregationId: 'congB', circuitCongregationIds: circuit, canEditMaps: true, canDeleteMaps: true };
        expect(canDeleteCard(viewer, card)).toBe(false);
        expect(canDeleteCard({ ...viewer, congregationId: 'congA' }, card)).toBe(true);
    });

    it('publicador sem permissão não exclui', () => {
        const viewer = { uid: 'pubB', role: 'PUBLICADOR', congregationId: 'congA', circuitCongregationIds: circuit };
        expect(canDeleteCard(viewer, card)).toBe(false);
    });
});
