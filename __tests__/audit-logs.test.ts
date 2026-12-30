/**
 * Falhas de auditoria não podem ser silenciosas (issue #3): são reportadas ao
 * Sentry e devolvidas como resultado tipado, sem rejeitar a promise.
 */
import * as Sentry from '@sentry/nextjs';
import { auth } from '@/lib/firebase';
import { addDoc, getDoc } from 'firebase/firestore';
import { logActivity, logPermissionDenied } from '../lib/services/audit_logs';
import { logActivityMutation } from '../lib/contracts/mutations/auditMutations';

jest.mock('firebase/firestore', () => ({
    collection: jest.fn(),
    doc: jest.fn(),
    getDoc: jest.fn(),
    addDoc: jest.fn(),
    serverTimestamp: jest.fn(),
    Timestamp: class {},
}));
jest.mock('@/lib/firebase', () => ({
    db: {},
    auth: { currentUser: { uid: 'uid-1', email: 'pessoa@example.com' } },
}));
jest.mock('@sentry/nextjs', () => ({ captureException: jest.fn() }));

const addDocMock = addDoc as jest.Mock;
const getDocMock = getDoc as jest.Mock;
const captureMock = Sentry.captureException as jest.Mock;

const entry = { category: 'TERRITORY' as const, action: 'CREATE', message: 'Teste' };

describe('auditoria: falhas não são silenciosas', () => {
    let consoleSpy: jest.SpyInstance;

    beforeEach(() => {
        jest.resetAllMocks();
        consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        getDocMock.mockResolvedValue({ exists: () => true, data: () => ({ role: 'SERVO' }) });
        addDocMock.mockResolvedValue({ id: 'log-1' });
    });

    afterEach(() => consoleSpy.mockRestore());

    it('registra o master verificado como ADMIN', async () => {
        process.env.NEXT_PUBLIC_MASTER_EMAIL = 'pessoa@example.com';
        (auth.currentUser as { emailVerified?: boolean }).emailVerified = true;
        await logActivity(entry);
        delete process.env.NEXT_PUBLIC_MASTER_EMAIL;
        delete (auth.currentUser as { emailVerified?: boolean }).emailVerified;

        expect(addDocMock.mock.calls[0][1].role).toBe('ADMIN');
    });

    it('não registra ADMIN pelo role gravado de quem não é o master', async () => {
        getDocMock.mockResolvedValue({ exists: () => true, data: () => ({ role: 'ADMIN' }) });
        await logActivity(entry);

        expect(addDocMock.mock.calls[0][1].role).toBe('PUBLICADOR');
    });

    it('devolve falha tipada e reporta ao Sentry quando a gravação falha', async () => {
        const error = new Error('permission-denied');
        addDocMock.mockRejectedValue(error);

        await expect(logActivity(entry)).resolves.toEqual({ success: false, error: 'permission-denied' });
        expect(captureMock).toHaveBeenCalledTimes(1);
        expect(captureMock).toHaveBeenCalledWith(error, {
            tags: { auditStage: 'write', auditCategory: 'TERRITORY', auditAction: 'CREATE' },
        });
    });

    it('devolve sucesso sem chamar o Sentry quando a gravação funciona', async () => {
        await expect(logActivity(entry)).resolves.toEqual({ success: true });
        expect(captureMock).not.toHaveBeenCalled();
    });

    it('reporta a falha de leitura do privilégio e ainda grava como PUBLICADOR', async () => {
        const error = new Error('unavailable');
        getDocMock.mockRejectedValue(error);

        await expect(logActivity(entry)).resolves.toEqual({ success: true });
        expect(captureMock).toHaveBeenCalledTimes(1);
        expect(captureMock).toHaveBeenCalledWith(error, {
            tags: { auditStage: 'role_read', auditCategory: 'TERRITORY', auditAction: 'CREATE' },
        });
        expect(addDocMock.mock.calls[0][1].role).toBe('PUBLICADOR');
    });

    it('não rejeita mesmo que o próprio Sentry falhe', async () => {
        addDocMock.mockRejectedValue(new Error('offline'));
        captureMock.mockImplementation(() => { throw new Error('sentry indisponível'); });

        await expect(logActivity(entry)).resolves.toEqual({ success: false, error: 'offline' });
    });

    it('logPermissionDenied devolve a falha e reporta uma única vez', async () => {
        addDocMock.mockRejectedValue(new Error('permission-denied'));

        await expect(logPermissionDenied('excluir território', 'TERRITORY'))
            .resolves.toEqual({ success: false, error: 'permission-denied' });
        expect(captureMock).toHaveBeenCalledTimes(1);
    });

    it('logActivityMutation repassa o resultado', async () => {
        addDocMock.mockRejectedValue(new Error('offline'));

        await expect(logActivityMutation(entry)).resolves.toEqual({ success: false, error: 'offline' });
    });
});
