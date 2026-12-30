/**
 * Correções lote 6: o ADMIN master não exclui a própria conta pelo app.
 */
import { readFileSync } from 'fs';
import { deleteOwnAccount } from '../lib/services/account';
import { getDoc, getDocsFromServer, deleteDoc, updateDoc } from 'firebase/firestore';

jest.mock('firebase/firestore', () => ({
    getDoc: jest.fn(async () => ({ data: () => ({}) })),
    getDocsFromServer: jest.fn(async () => ({ docs: [] })),
    deleteDoc: jest.fn(async () => {}),
    updateDoc: jest.fn(async () => {}),
    doc: jest.fn(), collection: jest.fn(), query: jest.fn(), where: jest.fn(),
    arrayRemove: jest.fn(), serverTimestamp: jest.fn(), writeBatch: jest.fn(),
}));
jest.mock('../lib/firebase', () => ({ db: {} }));

const MASTER = 'master@example.com';

beforeEach(() => {
    jest.clearAllMocks();
    process.env.NEXT_PUBLIC_MASTER_EMAIL = MASTER;
});
afterAll(() => { delete process.env.NEXT_PUBLIC_MASTER_EMAIL; });

it('recusa o master sem ler, escrever nem apagar o login', async () => {
    const deleteLogin = jest.fn(async () => {});

    await expect(deleteOwnAccount({ uid: 'm', email: ' Master@Example.com ' }, deleteLogin))
        .rejects.toThrow('administrador master');

    for (const call of [getDoc, getDocsFromServer, updateDoc, deleteDoc, deleteLogin]) {
        expect(call).not.toHaveBeenCalled();
    }
});

it('as demais contas seguem excluindo', async () => {
    const deleteLogin = jest.fn(async () => {});

    await deleteOwnAccount({ uid: 'p', email: 'pub@example.com' }, deleteLogin);

    expect(deleteLogin).toHaveBeenCalledTimes(1);
});

it('a tela troca o botão pelo aviso para o master', () => {
    const settings = readFileSync('app/settings/page.tsx', 'utf8');
    expect(settings).toMatch(/\{isAdminRoleGlobal \? \(\s*<p[^>]*>\s*\{t\('settings\.dangerZone\.masterAccount'\)\}/);
});
