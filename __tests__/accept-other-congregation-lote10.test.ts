/**
 * Lote 10 da matriz: aceitar cartão de outra congregação não é bloqueado para quem já tem
 * vínculo; ajuda como responsável sem trocar o vínculo.
 */
import { readFileSync } from 'fs';
import { processSharedListAction } from '../lib/services/shared_lists';
import { auth } from '../lib/firebase';

const mockDocs = new Map<string, any>();

jest.mock('firebase/firestore', () => {
    const apply = (path: string, data: any, base: any) => {
        const next = { ...base };
        for (const [key, value] of Object.entries(data)) {
            if (value === 'DELETE') delete next[key];
            else next[key] = value;
        }
        mockDocs.set(path, next);
    };
    const snap = (path: string) => ({
        id: path.split('/').pop(),
        ref: { path, id: path.split('/').pop() },
        exists: () => mockDocs.has(path),
        data: () => mockDocs.get(path),
    });
    const getDoc = async (ref: any) => snap(ref.path);
    const writer = {
        set: async (ref: any, data: any) => apply(ref.path, data, {}),
        update: async (ref: any, data: any) => apply(ref.path, data, mockDocs.get(ref.path)),
        delete: async (ref: any) => { mockDocs.delete(ref.path); },
    };
    return {
        doc: (_parent: any, ...parts: string[]) => ({ path: parts.join('/'), id: parts[parts.length - 1] }),
        collection: (_db: any, path: string) => ({ path }),
        query: (coll: any, ...filters: any[]) => ({ path: coll.path, filters }),
        where: (...args: any[]) => args,
        limit: () => null,
        getDoc,
        getDocs: async () => ({ docs: [], empty: true }),
        updateDoc: writer.update,
        deleteDoc: writer.delete,
        writeBatch: () => ({ ...writer, commit: async () => {} }),
        runTransaction: async (_db: any, fn: any) => fn({ ...writer, get: getDoc }),
        serverTimestamp: () => new Date(),
        deleteField: () => 'DELETE',
        Timestamp: { fromDate: (date: Date) => date },
    };
});

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: null } }));
jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));

const source = (path: string) => readFileSync(path, 'utf8');

beforeEach(() => {
    mockDocs.clear();
    mockDocs.set('congregations/congA', { name: 'A', circuitCode: 'C1' });
    mockDocs.set('congregations/congB', { name: 'B', circuitCode: 'C2' });
    mockDocs.set('users/pubB', { role: 'PUBLICADOR', congregationId: 'congB', circuitCode: 'C2' });
    mockDocs.set('users/servantB', { role: 'SERVO', congregationId: 'congB', circuitCode: 'C2' });
    mockDocs.set('territories/terrA', {
        congregationId: 'congA',
        status: 'Emprestado',
        assignedToUsers: [],
        activeLinkIds: ['card'],
    });
    mockDocs.set('shared_lists/card', {
        congregationId: 'congA',
        title: 'Cartão A',
        type: 'territory',
        items: ['terrA'],
        status: 'active',
        assignedTo: '',
        assignedName: '',
    });
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

describe('lote 10 — aceitar cartão de outra congregação sem trocar o vínculo', () => {
    it.each([
        ['pubB', 'PUBLICADOR', 'Bia'],
        ['servantB', 'SERVO', 'Carlos'],
    ])('%s (%s de congB) aceita cartão aberto de congA e mantém vínculo em congB', async (uid, role, userName) => {
        (auth as any).currentUser = { uid, email: `${uid}@teste.com` };

        const result = await processSharedListAction('card', 'acceptResponsibility', {
            userId: uid,
            userName,
            userCongregationId: 'congA',
        });

        expect(result).toEqual({ success: true, reloadRequired: false });
        expect(mockDocs.get('shared_lists/card')).toMatchObject({
            congregationId: 'congA',
            status: 'active',
            assignedTo: uid,
            assignedName: userName,
        });
        expect(mockDocs.get('territories/terrA').assignedToUsers).toContain(uid);
        expect(mockDocs.get(`users/${uid}`)).toEqual({
            role,
            congregationId: 'congB',
            circuitCode: 'C2',
        });
    });

    it('SharedListView abre o modal de aceite para quem já é de outra congregação', () => {
        const view = source('app/components/SharedListView.tsx');
        expect(view).toContain('{isResponsibilityModalOpen && (');
        expect(view).not.toContain('(!userCongregationId || userCongregationId === listData?.congregationId)');
    });

    it('firestore.rules permite aceite por qualquer usuário com vínculo, sem exigir a mesma congregação', () => {
        const rules = source('firestore.rules');
        const acceptBlock = rules.slice(
            rules.indexOf('// 2. Aceite de responsabilidade'),
            rules.indexOf('// 3. Ações do responsável atual')
        );
        expect(acceptBlock).toContain('getCongId(getUserData()) != null');
        expect(acceptBlock).not.toContain("getCongId(getUserData()) == resource.data.get('congregationId', '')");
    });
});
