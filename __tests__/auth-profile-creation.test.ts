import { setDoc } from 'firebase/firestore';
import { ensureUserProfileMutation, VALID_USER_ROLES } from '../lib/contracts/mutations/authMutations';

// Mock do Firebase Firestore no Jest
jest.mock('firebase/firestore', () => ({
    doc: jest.fn().mockReturnValue('mock-doc-ref'),
    setDoc: jest.fn().mockResolvedValue(undefined),
    deleteDoc: jest.fn().mockResolvedValue(undefined),
    collection: jest.fn().mockReturnValue('mock-coll'),
    query: jest.fn().mockReturnValue('mock-query'),
    where: jest.fn().mockReturnValue('mock-where'),
    getDocs: jest.fn().mockResolvedValue({ empty: true, docs: [] }),
    serverTimestamp: jest.fn().mockReturnValue('mock-timestamp')
}));

jest.mock('../lib/firebase', () => ({
    db: {}
}));

jest.mock('../lib/services/audit_logs', () => ({
    logActivity: jest.fn()
}));

describe('AuthMutations - ensureUserProfileMutation', () => {

    it('deve permitir a criação de perfil quando displayName é null utilizando a parte inicial do email', async () => {
        const input = {
            uid: 'test-uid-123',
            email: 'usuario.teste@exemplo.com',
            displayName: null
        };

        const result = await ensureUserProfileMutation(input);

        expect(result.success).toBe(true);
    });

    it('deve permitir a criação de perfil quando displayName é uma string vazia', async () => {
        const input = {
            uid: 'test-uid-456',
            email: 'maria@exemplo.com',
            displayName: '   '
        };

        const result = await ensureUserProfileMutation(input);

        expect(result.success).toBe(true);
    });

    it('deve falhar se o email for nulo ou vazio', async () => {
        const input = {
            uid: 'test-uid-789',
            email: '',
            displayName: 'Novo Usuário'
        };

        const result = await ensureUserProfileMutation(input);

        expect(result.success).toBe(false);
        expect(result.message).toMatch(/E-mail do usuário obrigatório/);
    });

    it('nunca grava ADMIN, mesmo que o e-mail coincida com um "master" informado ou configurado', async () => {
        process.env.NEXT_PUBLIC_MASTER_EMAIL = 'master@exemplo.com';
        (setDoc as jest.Mock).mockClear();
        const input = { uid: 'u-master', email: 'master@exemplo.com', displayName: 'M', masterEmail: 'master@exemplo.com' };

        await ensureUserProfileMutation(input);
        await ensureUserProfileMutation({ ...input, existingData: { role: 'PUBLICADOR' } } as typeof input);
        delete process.env.NEXT_PUBLIC_MASTER_EMAIL;

        const roles = (setDoc as jest.Mock).mock.calls.map(call => call[1].role);
        expect(roles).toEqual(['PUBLICADOR']);
    });

    it('não copia o ADMIN de um pré-cadastro antigo', async () => {
        const { getDocs } = jest.requireMock('firebase/firestore');
        getDocs.mockResolvedValueOnce({ empty: false, docs: [{ id: 'pre', data: () => ({ role: 'ADMIN' }) }] });
        (setDoc as jest.Mock).mockClear();

        await ensureUserProfileMutation({ uid: 'u-pre', email: 'pre@exemplo.com', displayName: 'P' });

        expect((setDoc as jest.Mock).mock.calls[0][1].role).toBe('PUBLICADOR');
    });

    it('os privilégios válidos são os reais do sistema (SC incluso)', async () => {
        expect([...VALID_USER_ROLES].sort()).toEqual(['ADMIN', 'ANCIAO', 'PUBLICADOR', 'SC', 'SERVO']);
        const result = await ensureUserProfileMutation({
            uid: 'u-sc', email: 'sc@exemplo.com', displayName: 'SC', existingData: { role: 'SC' }
        });
        expect(result.success).toBe(true);
    });

    it('rejeita perfil existente com privilégio fora dos reais', async () => {
        const result = await ensureUserProfileMutation({
            uid: 'u-x', email: 'x@exemplo.com', displayName: 'X', existingData: { role: 'INVALIDO' }
        });
        expect(result.success).toBe(false);
        expect(result.message).toMatch(/Role de usuário existente inválida/);
    });
});
