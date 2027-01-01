import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TermsConsentModal from '../app/components/TermsConsentModal';
import { useAuth } from '../app/context/AuthContext';
import { usePathname } from 'next/navigation';

jest.mock('../app/context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../app/context/I18nContext', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('next/navigation', () => ({ usePathname: jest.fn() }));
jest.mock('../lib/contracts/mutations/authMutations', () => ({
    acceptTermsMutation: jest.fn(),
    ensureUserProfileMutation: jest.fn(),
}));
jest.mock('../lib/contracts/mutations/auditMutations', () => ({ logActivityMutation: jest.fn() }));
jest.mock('../lib/firebase', () => ({ auth: {}, db: {} }));
jest.mock('firebase/auth', () => ({ onIdTokenChanged: jest.fn(), signOut: jest.fn() }));
jest.mock('firebase/firestore', () => ({
    doc: jest.fn(),
    onSnapshot: jest.fn(),
    getDoc: jest.fn(),
    getDocFromServer: jest.fn(),
}));
jest.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));
jest.mock('@capacitor-firebase/authentication', () => ({ FirebaseAuthentication: {} }));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

// Sem DOM no projeto: enquanto `mockHooks` está ativo, o AuthProvider roda sobre estes hooks mínimos
let mockHooks: { useState: Function; useEffect: Function; useRef: Function } | null = null;
jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        useState: (initial: unknown) => (mockHooks ? mockHooks.useState(initial) : actual.useState(initial)),
        useEffect: (effect: unknown, deps: unknown) => (mockHooks ? mockHooks.useEffect(effect, deps) : actual.useEffect(effect, deps)),
        useRef: (initial: unknown) => (mockHooks ? mockHooks.useRef(initial) : actual.useRef(initial)),
    };
});

const render = (auth: { user: object | null; termsAccepted: boolean | null; loading?: boolean }, pathname = '/dashboard') => {
    (useAuth as jest.Mock).mockReturnValue({ loading: false, logout: jest.fn(), ...auth });
    (usePathname as jest.Mock).mockReturnValue(pathname);
    return renderToStaticMarkup(
        createElement(TermsConsentModal, null, createElement('div', null, 'DADOS-PROTEGIDOS'))
    );
};

describe('bloqueio por aceite dos termos', () => {
    it('não renderiza a página enquanto o usuário logado não aceitar', () => {
        const html = render({ user: { uid: 'u1' }, termsAccepted: false });

        expect(html).toContain('legalConsent.title');
        expect(html).not.toContain('DADOS-PROTEGIDOS');
    });

    it('libera a página depois do aceite', () => {
        const html = render({ user: { uid: 'u1' }, termsAccepted: true });

        expect(html).toContain('DADOS-PROTEGIDOS');
        expect(html).not.toContain('legalConsent.title');
    });

    it('deixa ler os documentos legais antes de aceitar', () => {
        expect(render({ user: { uid: 'u1' }, termsAccepted: false }, '/legal/privacy')).toContain('DADOS-PROTEGIDOS');
    });

    it('não bloqueia quem não está logado', () => {
        expect(render({ user: null, termsAccepted: false })).toContain('DADOS-PROTEGIDOS');
    });
});

describe('gate fail-closed: carregamento', () => {
    const user = { uid: 'u1' };

    it.each([null, false, true])('não monta a página com loading=true (termsAccepted=%s)', (termsAccepted) => {
        expect(render({ user, termsAccepted, loading: true })).not.toContain('DADOS-PROTEGIDOS');
    });

    it('não monta a página enquanto o perfil do usuário não chegou', () => {
        const html = render({ user, termsAccepted: null });

        expect(html).not.toContain('DADOS-PROTEGIDOS');
        expect(html).toContain('role="status"');
    });

    it.each(['/login', '/legal/terms', '/legal/privacy'])('mantém %s acessível durante o carregamento', (pathname) => {
        expect(render({ user, termsAccepted: null, loading: true }, pathname)).toContain('DADOS-PROTEGIDOS');
        expect(render({ user: null, termsAccepted: null, loading: true }, pathname)).toContain('DADOS-PROTEGIDOS');
    });
});

describe('gate fail-closed: AuthProvider + modal', () => {
    const { AuthProvider } = jest.requireActual('../app/context/AuthContext');
    const { onIdTokenChanged } = jest.requireMock('firebase/auth');
    const { onSnapshot, getDocFromServer } = jest.requireMock('firebase/firestore');
    const { ensureUserProfileMutation } = jest.requireMock('../lib/contracts/mutations/authMutations');

    const firebaseUser = { uid: 'u1', email: 'novo@exemplo.com', getIdToken: async () => 'token' };
    const profile = (data: object | null, fromCache = false) => ({
        exists: () => data !== null,
        data: () => data,
        metadata: { fromCache },
    });

    let emitAuth: (user: object | null) => Promise<void>;
    let emitProfile: (snap: object) => Promise<void>;
    let failProfile: (error: Error) => void;

    // Monta o provider real e devolve o valor atual do contexto
    const mountProvider = () => {
        const states: any[] = [];
        const refs: { current: unknown }[] = [];
        const effects: { deps: unknown[]; cleanup?: (() => void) | void }[] = [];
        let value: any;
        const run = () => {
            let s = 0;
            let e = 0;
            let r = 0;
            const pending: (() => void)[] = [];
            mockHooks = {
                useState: (initial: unknown) => {
                    const i = s++;
                    if (!(i in states)) states[i] = initial;
                    return [states[i], (next: any) => {
                        const resolved = typeof next === 'function' ? next(states[i]) : next;
                        if (Object.is(resolved, states[i])) return;
                        states[i] = resolved;
                        run();
                    }];
                },
                useRef: (initial: unknown) => {
                    const i = r++;
                    if (!(i in refs)) refs[i] = { current: initial };
                    return refs[i];
                },
                useEffect: (effect: () => (() => void) | void, deps: unknown[]) => {
                    const i = e++;
                    if (effects[i] && deps.every((d, k) => Object.is(d, effects[i].deps[k]))) return;
                    pending.push(() => {
                        effects[i]?.cleanup?.();
                        effects[i] = { deps };
                        effects[i].cleanup = effect();
                    });
                },
            };
            value = AuthProvider({ children: null }).props.value;
            mockHooks = null;
            pending.forEach(apply => apply());
        };
        run();
        return () => value;
    };

    // Renderiza o gate com o contexto produzido pelo provider
    const gate = (auth: () => any) => render(auth());

    beforeEach(() => {
        jest.useFakeTimers();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'error').mockImplementation(() => {});
        onIdTokenChanged.mockImplementation((_auth: unknown, cb: typeof emitAuth) => {
            emitAuth = cb;
            return jest.fn();
        });
        onSnapshot.mockImplementation((_ref: unknown, next: typeof emitProfile, error: typeof failProfile) => {
            emitProfile = next;
            failProfile = error;
            return jest.fn();
        });
        ensureUserProfileMutation.mockResolvedValue({ success: true });
        (global as any).document = { cookie: '' };
    });

    afterEach(() => {
        mockHooks = null;
        delete (global as any).document;
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('nasce sem aceite comprovado', () => {
        expect(mountProvider()().termsAccepted).toBeNull();
    });

    it('erro no listener de perfil não libera a página', async () => {
        const auth = mountProvider();
        await emitAuth(firebaseUser);
        failProfile(new Error('permission-denied'));

        expect(auth().loading).toBe(false);
        expect(gate(auth)).toContain('legalConsent.title');
        expect(gate(auth)).not.toContain('DADOS-PROTEGIDOS');
    });

    it('falha ao confirmar o perfil no servidor não libera a página', async () => {
        getDocFromServer.mockRejectedValue(new Error('offline'));
        const auth = mountProvider();
        await emitAuth(firebaseUser);
        await emitProfile(profile(null, true));
        jest.advanceTimersByTime(50);

        expect(auth().loading).toBe(false);
        expect(gate(auth)).not.toContain('DADOS-PROTEGIDOS');
    });

    it('timeout de segurança sem resposta do perfil não libera a página', async () => {
        const auth = mountProvider();
        await emitAuth(firebaseUser);
        jest.advanceTimersByTime(10000);

        expect(auth().loading).toBe(false);
        expect(gate(auth)).toContain('legalConsent.title');
        expect(gate(auth)).not.toContain('DADOS-PROTEGIDOS');
    });

    it('login feito após a abertura do app não fica preso carregando', async () => {
        const auth = mountProvider();
        await emitAuth(null);
        jest.advanceTimersByTime(10000);
        await emitAuth(firebaseUser);

        expect(gate(auth)).toContain('role="status"');
        jest.advanceTimersByTime(10000);
        expect(gate(auth)).toContain('legalConsent.title');
    });

    it('perfil novo cai no modal sem snapshot posterior', async () => {
        const auth = mountProvider();
        await emitAuth(firebaseUser);
        await emitProfile(profile(null));
        jest.advanceTimersByTime(50);

        expect(ensureUserProfileMutation).toHaveBeenCalled();
        expect(auth().termsAccepted).toBe(false);
        expect(gate(auth)).toContain('legalConsent.title');
        expect(gate(auth)).not.toContain('DADOS-PROTEGIDOS');
    });

    it('libera assim que o perfil comprova o aceite e mantém a liberação em erro posterior', async () => {
        const auth = mountProvider();
        await emitAuth(firebaseUser);
        await emitProfile(profile({ role: 'PUBLICADOR' }));
        jest.advanceTimersByTime(50);
        expect(gate(auth)).not.toContain('DADOS-PROTEGIDOS');

        await emitProfile(profile({ role: 'PUBLICADOR', termsAcceptedAt: 'agora' }));
        expect(gate(auth)).toContain('DADOS-PROTEGIDOS');

        failProfile(new Error('unavailable'));
        expect(gate(auth)).toContain('DADOS-PROTEGIDOS');
    });

    it('não reaproveita o aceite depois do logout, nem para outro usuário', async () => {
        const auth = mountProvider();
        await emitAuth(firebaseUser);
        await emitProfile(profile({ termsAcceptedAt: 'agora' }));

        await emitAuth({ ...firebaseUser, uid: 'u2' });
        expect(auth().termsAccepted).toBeNull();

        await emitAuth(null);
        await emitAuth(firebaseUser);
        expect(auth().termsAccepted).toBeNull();
    });

    it('deslogado sai do carregamento', async () => {
        const auth = mountProvider();
        expect(gate(auth)).not.toContain('DADOS-PROTEGIDOS');

        await emitAuth(null);
        expect(gate(auth)).toContain('DADOS-PROTEGIDOS');
    });
});
