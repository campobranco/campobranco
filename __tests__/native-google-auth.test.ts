import { formatGoogleSignInError, performGoogleSignIn } from '@/app/login/LoginClient';
import capacitorConfig from '@/capacitor.config';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { GoogleAuthProvider, signInWithCredential, signInWithPopup, signInWithRedirect } from 'firebase/auth';

jest.mock('@/lib/firebase', () => ({
    auth: { name: 'mock-web-auth' },
    db: {},
}));

jest.mock('@capacitor/core', () => ({
    Capacitor: {
        isNativePlatform: jest.fn(),
    },
}));

jest.mock('@capacitor-firebase/authentication', () => ({
    FirebaseAuthentication: {
        signInWithGoogle: jest.fn(),
        signOut: jest.fn(),
    },
}));

jest.mock('firebase/auth', () => ({
    GoogleAuthProvider: Object.assign(
        jest.fn().mockImplementation(() => ({
            addScope: jest.fn(),
            setCustomParameters: jest.fn(),
        })),
        {
            credential: jest.fn((idToken?: string | null, accessToken?: string | null) => ({
                providerId: 'google.com',
                idToken,
                accessToken,
            })),
        }
    ),
    signInWithCredential: jest.fn(),
    signInWithPopup: jest.fn(),
    signInWithRedirect: jest.fn(),
    getRedirectResult: jest.fn().mockResolvedValue(null),
    signInWithEmailAndPassword: jest.fn(),
}));

describe('Autenticação Google Nativa (Capacitor + Firebase Web SDK Bridge)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('deve repassar a credencial nativa (idToken) para signInWithCredential no SDK Web quando em plataforma nativa', async () => {
        // Arrange
        const mockAuth = { name: 'mock-web-auth' } as any;
        (Capacitor.isNativePlatform as jest.Mock).mockReturnValue(true);
        (FirebaseAuthentication.signInWithGoogle as jest.Mock).mockResolvedValue({
            user: { uid: 'native-uid-123', email: 'publicador@campobranco.com' },
            credential: {
                idToken: 'mock-google-id-token',
                accessToken: 'mock-google-access-token',
            },
        });
        (signInWithCredential as jest.Mock).mockResolvedValue({
            user: { uid: 'native-uid-123', email: 'publicador@campobranco.com' },
        });

        // Act
        const result = await performGoogleSignIn(mockAuth);

        // Assert
        expect(FirebaseAuthentication.signInWithGoogle).toHaveBeenCalledTimes(1);
        expect(FirebaseAuthentication.signInWithGoogle).toHaveBeenCalledWith();
        expect(GoogleAuthProvider.credential).toHaveBeenCalledWith(
            'mock-google-id-token',
            'mock-google-access-token'
        );
        expect(signInWithCredential).toHaveBeenCalledWith(
            mockAuth,
            expect.objectContaining({
                idToken: 'mock-google-id-token',
                accessToken: 'mock-google-access-token',
            })
        );
        expect(result?.user?.uid).toBe('native-uid-123');
    });

    it('deve rejeitar explicitamente (Teste Negativo / Anti-Fallback) se o login nativo não retornar idToken nem accessToken', async () => {
        // Arrange
        const mockAuth = { name: 'mock-web-auth' } as any;
        (Capacitor.isNativePlatform as jest.Mock).mockReturnValue(true);
        (FirebaseAuthentication.signInWithGoogle as jest.Mock).mockResolvedValue({
            user: { uid: 'native-uid-123', email: 'publicador@campobranco.com' },
            credential: null,
        });

        // Act & Assert
        await expect(performGoogleSignIn(mockAuth)).rejects.toThrow(
            'Credencial Google inválida: idToken/accessToken ausente no retorno nativo.'
        );
        expect(signInWithCredential).not.toHaveBeenCalled();
    });

    it('deve utilizar signInWithPopup normalmente quando estiver no navegador Web/PWA', async () => {
        // Arrange
        const mockAuth = { name: 'mock-web-auth' } as any;
        (Capacitor.isNativePlatform as jest.Mock).mockReturnValue(false);
        (signInWithPopup as jest.Mock).mockResolvedValue({
            user: { uid: 'web-uid-456', email: 'web@campobranco.com' },
        });

        // Act
        const result = await performGoogleSignIn(mockAuth);

        // Assert
        expect(FirebaseAuthentication.signInWithGoogle).not.toHaveBeenCalled();
        expect(signInWithPopup).toHaveBeenCalledTimes(1);
        expect(result?.user?.uid).toBe('web-uid-456');
    });

    it('deve declarar o provedor google.com na configuração do Capacitor para inicializar o GoogleAuthProviderHandler no Android', () => {
        // Arrange & Act
        const fbAuthPluginConfig = capacitorConfig.plugins?.FirebaseAuthentication;

        // Assert
        expect(fbAuthPluginConfig).toBeDefined();
        expect(fbAuthPluginConfig?.skipNativeAuth).toBe(false);
        expect(fbAuthPluginConfig?.providers).toContain('google.com');
    });

    it('deve usar signInWithRedirect no PWA instalado (standalone), onde popup perde o opener', async () => {
        const mockAuth = { name: 'mock-web-auth' } as any;
        (Capacitor.isNativePlatform as jest.Mock).mockReturnValue(false);
        (global as any).window = {
            matchMedia: jest.fn().mockReturnValue({ matches: true }),
            navigator: {},
        };
        try {
            const result = await performGoogleSignIn(mockAuth);
            expect(signInWithRedirect).toHaveBeenCalledTimes(1);
            expect(signInWithPopup).not.toHaveBeenCalled();
            expect(result).toBeNull();
        } finally {
            delete (global as any).window;
        }
    });

    it('deve cair para signInWithRedirect quando o popup é bloqueado', async () => {
        const mockAuth = { name: 'mock-web-auth' } as any;
        (Capacitor.isNativePlatform as jest.Mock).mockReturnValue(false);
        (global as any).window = {
            matchMedia: jest.fn().mockReturnValue({ matches: false }),
            navigator: {},
        };
        (signInWithPopup as jest.Mock).mockRejectedValue({ code: 'auth/popup-blocked' });
        try {
            const result = await performGoogleSignIn(mockAuth);
            expect(signInWithRedirect).toHaveBeenCalledTimes(1);
            expect(result).toBeNull();
        } finally {
            delete (global as any).window;
        }
    });
});


describe('fallback e diagnóstico do login Google nativo', () => {
    beforeEach(() => jest.clearAllMocks());

    it('Credential Manager sem code cai para GoogleSignIn legado', async () => {
        (Capacitor.isNativePlatform as jest.Mock).mockReturnValue(true);
        (FirebaseAuthentication.signInWithGoogle as jest.Mock)
            .mockRejectedValueOnce({ code: null, message: '[28444] Developer console is not set up correctly.' })
            .mockResolvedValueOnce({ credential: { idToken: 'legacy-token', accessToken: null } });
        (signInWithCredential as jest.Mock).mockResolvedValue({ user: { uid: 'u1' } });
        await performGoogleSignIn({} as any);
        expect(FirebaseAuthentication.signInWithGoogle).toHaveBeenNthCalledWith(2, { useCredentialManager: false });
    });

    it('cancelamento não tenta legado', async () => {
        (Capacitor.isNativePlatform as jest.Mock).mockReturnValue(true);
        (FirebaseAuthentication.signInWithGoogle as jest.Mock).mockRejectedValue({ code: null, message: 'User canceled the sign-in flow.' });
        await expect(performGoogleSignIn({} as any)).rejects.toMatchObject({ message: expect.stringContaining('canceled') });
        expect(FirebaseAuthentication.signInWithGoogle).toHaveBeenCalledTimes(1);
    });

    it('erro sem code mostra a message do plugin', () => {
        expect(formatGoogleSignInError('Erro', { code: null, message: '[28444] Developer console' }))
            .toBe('Erro ([28444] Developer console)');
        expect(formatGoogleSignInError('Erro', { code: 'auth/network-request-failed', message: 'x' }))
            .toBe('Erro (auth/network-request-failed)');
    });
});
