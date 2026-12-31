/**
 * Exclusão de congregação: lista do servidor, segunda exclusão sem erro e instância do Firestore quebrada.
 * @jest-environment node
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const mockExists = jest.fn();
const mockGetDocs = jest.fn();
const mockGetDocsFromServer = jest.fn();
const mockWrites = jest.fn();

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: null } }));
jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));
jest.mock('firebase/firestore', () => ({
    collection: (_db: unknown, col: string) => ({ col }),
    where: () => ({}),
    query: (base: object) => base,
    doc: (_db: unknown, col: string, id: string) => ({ col, id }),
    getDoc: async () => ({ exists: () => mockExists(), data: () => undefined }),
    getDocFromServer: async () => ({ exists: () => mockExists(), data: () => undefined }),
    getDocs: (...args: unknown[]) => mockGetDocs(...args),
    getDocsFromServer: (...args: unknown[]) => mockGetDocsFromServer(...args),
    arrayRemove: () => ({}),
    updateDoc: mockWrites,
    deleteDoc: mockWrites,
    writeBatch: () => ({ set: mockWrites, update: mockWrites, delete: mockWrites, commit: mockWrites }),
}));

import { deleteCongregation, getCongregations } from '../lib/services/admin';
import { isFirestoreAssertionError } from '../lib/utils/firestoreErrors';

const empty = { empty: true, size: 0, docs: [] };

beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetDocs.mockResolvedValue(empty);
});

describe('segunda exclusão', () => {
    it('documento que já não existe é sucesso, sem cascata nem escrita', async () => {
        mockExists.mockReturnValue(false);
        expect(await deleteCongregation('congA')).toEqual({ success: true, alreadyDeleted: true });
        expect(mockGetDocs).not.toHaveBeenCalled();
        expect(mockWrites).not.toHaveBeenCalled();
    });

    it('documento que existe é excluído', async () => {
        mockExists.mockReturnValue(true);
        expect(await deleteCongregation('congA')).toEqual({ success: true });
        expect(mockWrites).toHaveBeenCalled();
    });
});

describe('lista administrativa', () => {
    it('vem do servidor', async () => {
        mockGetDocsFromServer.mockResolvedValue({ docs: [{ id: 'congB', data: () => ({ name: 'B' }) }] });
        expect(await getCongregations()).toEqual({ success: true, congregations: [{ id: 'congB', name: 'B' }] });
        expect(mockGetDocs).not.toHaveBeenCalled();
    });

    it('sem servidor, o erro sobe em vez de usar o cache', async () => {
        mockGetDocsFromServer.mockRejectedValue(new Error('offline'));
        expect(await getCongregations()).toEqual({ success: false, error: 'offline' });
        expect(mockGetDocs).not.toHaveBeenCalled();
    });
});

describe('instância do Firestore quebrada', () => {
    it('reconhece só a assertion interna do SDK', () => {
        expect(isFirestoreAssertionError(new Error('FIRESTORE (12.15.0) INTERNAL ASSERTION FAILED: Unexpected state (ID: b815)'))).toBe(true);
        expect(isFirestoreAssertionError(new Error('Missing or insufficient permissions.'))).toBe(false);
        expect(isFirestoreAssertionError(undefined)).toBe(false);
    });
});

describe('tela de congregações', () => {
    const page = readFileSync(join(process.cwd(), 'app/admin/congregations/page.tsx'), 'utf8');

    it('tira da lista na hora, antes de recarregar', () => {
        expect(page).toMatch(/setCongregations\(prev => prev\.filter\(c => c\.id !== id\)\);\s*(\/\/.*\s*)*await fetchCongregations\(\)/);
    });

    it('bloqueia exclusão repetida enquanto a primeira roda', () => {
        expect(page).toMatch(/if \(!id \|\| deletingRef\.current\) return;/);
        expect(page).toMatch(/deletingRef\.current = false;/);
    });

    it('troca a assertion pelo pedido de recarregar, nos três erros', () => {
        expect(page.match(/isFirestoreAssertionError\(error\)/g)).toHaveLength(3);
    });
});
