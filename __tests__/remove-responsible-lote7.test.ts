/**
 * Lote 7 da matriz (parte cliente/domínio): remover responsável em cartão fechado não apaga
 * o nome gravado que o S-13 mostra. Em cartão aberto, remove sem liberar o território.
 * (A barreira em firestore.rules fica para o fechamento após o lote 6.)
 */
import { readFileSync } from 'fs';
import { canRemoveResponsible, isClosedCard } from '../lib/rbac';
import { removeCardResponsible } from '../lib/services/shared_lists';

const mockDocs = new Map<string, any>();

jest.mock('firebase/firestore', () => {
    const apply = (path: string, data: any, base: any) => { mockDocs.set(path, { ...base, ...data }); };
    const snap = (path: string) => ({
        id: path.split('/').pop(),
        ref: { path, id: path.split('/').pop() },
        exists: () => mockDocs.has(path),
        data: () => mockDocs.get(path),
    });
    return {
        doc: (_parent: any, ...parts: string[]) => ({ path: parts.join('/'), id: parts[parts.length - 1] }),
        collection: (_db: any, path: string) => ({ path }),
        query: (coll: any, ...filters: any[]) => ({ path: coll.path, filters }),
        where: (...args: any[]) => args,
        limit: () => null,
        getDoc: async (ref: any) => snap(ref.path),
        getDocs: async () => ({ docs: [], empty: true }),
        updateDoc: async (ref: any, data: any) => apply(ref.path, data, mockDocs.get(ref.path)),
        deleteDoc: async (ref: any) => { mockDocs.delete(ref.path); },
        writeBatch: () => ({ set: jest.fn(), update: jest.fn(), delete: jest.fn(), commit: async () => {} }),
        runTransaction: async (_db: any, fn: any) => fn({ get: async (ref: any) => snap(ref.path), set: jest.fn(), update: jest.fn(), delete: jest.fn() }),
        serverTimestamp: () => 'SERVER_TIME',
        Timestamp: { fromDate: (date: Date) => date },
    };
});

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: { uid: 'servantA' } } }));
jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));
jest.mock('../lib/services/membership', () => ({ linkToCardCongregation: jest.fn() }));

beforeEach(() => {
    mockDocs.clear();
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

const source = (path: string) => readFileSync(path, 'utf8');
const viewer = (role: string, uid = 'u2', congregationId: string | null = 'congA') =>
    ({ uid, role, congregationId, circuitCongregationIds: role === 'SC' ? ['congA'] : [] });
const baseCard = {
    congregationId: 'congA',
    assignedTo: 'pubA',
    assignedName: 'Ana Silva',
    status: 'active',
    title: 'Território 1',
    items: ['terrA'],
};

describe('lote 7 — remover responsável preserva nome em cartão fechado (S-13)', () => {
    it('isClosedCard reconhece completed, archived e expired', () => {
        expect(isClosedCard({ status: 'active' })).toBe(false);
        expect(isClosedCard({ status: 'completed' })).toBe(true);
        expect(isClosedCard({ status: 'archived' })).toBe(true);
        expect(isClosedCard({ status: 'expired' })).toBe(true);
    });

    it.each(['SERVO', 'ANCIAO', 'SC', 'ADMIN'])(
        '%s pode remover responsável em cartão aberto',
        (role) => {
            expect(canRemoveResponsible(viewer(role), baseCard)).toBe(true);
        }
    );

    it.each(['completed', 'archived', 'expired'])(
        'ninguém remove responsável em cartão %s',
        (status) => {
            for (const role of ['PUBLICADOR', 'SERVO', 'ANCIAO', 'SC', 'ADMIN']) {
                expect(canRemoveResponsible(viewer(role, 'pubA'), { ...baseCard, status })).toBe(false);
            }
        }
    );

    it('ninguém remove responsável em Registro Manual', () => {
        const manual = { ...baseCard, title: 'Registro Manual' };
        for (const role of ['PUBLICADOR', 'SERVO', 'ANCIAO', 'SC', 'ADMIN']) {
            expect(canRemoveResponsible(viewer(role, 'pubA'), manual)).toBe(false);
        }
    });

    it.each([
        ['completed', { ...baseCard, status: 'completed' }],
        ['archived', { ...baseCard, status: 'archived' }],
        ['expired', { ...baseCard, status: 'expired' }],
        ['Registro Manual', { ...baseCard, title: 'Registro Manual' }],
    ])('removeCardResponsible recusa cartão %s e mantém assignedName intacto', async (_label, card) => {
        mockDocs.set('shared_lists/card1', card);

        const result = await removeCardResponsible('card1');

        expect(result.success).toBe(false);
        expect(mockDocs.get('shared_lists/card1')).toMatchObject({
            assignedTo: 'pubA',
            assignedName: 'Ana Silva',
        });
    });

    it('removeCardResponsible em cartão aberto limpa o responsável sem liberar o território', async () => {
        mockDocs.set('shared_lists/card1', baseCard);
        mockDocs.set('territories/terrA', {
            congregationId: 'congA',
            status: 'Emprestado',
            assignedToUsers: ['pubA'],
            activeLinkIds: ['card1'],
        });

        const result = await removeCardResponsible('card1');

        expect(result.success).toBe(true);
        expect(mockDocs.get('shared_lists/card1')).toMatchObject({
            assignedTo: null,
            assignedName: null,
            status: 'active',
        });
        expect(mockDocs.get('territories/terrA')).toMatchObject({
            status: 'Emprestado',
            assignedToUsers: ['pubA'],
            activeLinkIds: ['card1'],
        });
    });

    it('dashboard e cards usam removeCardResponsibleMutation e a remoção em massa filtra por canRemoveResponsible', () => {
        const dashboard = source('app/dashboard/page.tsx');
        const cards = source('app/dashboard/cards/page.tsx');

        expect(dashboard).toContain('removeCardResponsibleMutation');
        expect(dashboard).not.toMatch(/updateDoc\(doc\(db,\s*'shared_lists',\s*id\)/);

        expect(cards).toContain('removeCardResponsibleMutation');
        expect(cards).not.toContain('writeBatch');
        expect(cards).toMatch(/handleBulkRemoveResponsible[\s\S]*canRemoveResponsible\(/);
    });
});
