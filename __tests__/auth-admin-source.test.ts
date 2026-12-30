/**
 * O privilégio exibido pela tela vem só de users/{uid}.role, a mesma fonte das regras.
 * Nenhum e-mail configurado transforma alguém em ADMIN no cliente.
 */
import { AuthProvider } from '../app/context/AuthContext';
import { onIdTokenChanged } from 'firebase/auth';
import { onSnapshot } from 'firebase/firestore';
import { ensureUserProfileMutation } from '../lib/contracts/mutations/authMutations';

jest.mock('../lib/contracts/mutations/authMutations', () => ({ ensureUserProfileMutation: jest.fn() }));
jest.mock('../lib/contracts/mutations/auditMutations', () => ({ logActivityMutation: jest.fn() }));
jest.mock('../lib/firebase', () => ({ auth: {}, db: {} }));
jest.mock('firebase/auth', () => ({ onIdTokenChanged: jest.fn(), signOut: jest.fn() }));
jest.mock('firebase/firestore', () => ({ doc: jest.fn(), onSnapshot: jest.fn(), getDoc: jest.fn(), getDocFromServer: jest.fn() }));
jest.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));
jest.mock('@capacitor-firebase/authentication', () => ({ FirebaseAuthentication: {} }));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

// Sem DOM no projeto: enquanto `mockHooks` está ativo, o AuthProvider roda sobre estes hooks mínimos
let mockHooks: { useState: Function; useEffect: Function } | null = null;
jest.mock('react', () => {
    const actual = jest.requireActual('react');
    return {
        ...actual,
        useState: (initial: unknown) => (mockHooks ? mockHooks.useState(initial) : actual.useState(initial)),
        useEffect: (effect: unknown, deps: unknown) => (mockHooks ? mockHooks.useEffect(effect, deps) : actual.useEffect(effect, deps)),
    };
});

const EMAIL = 'master@example.com';
const firebaseUser = { uid: 'u1', email: EMAIL, getIdToken: async () => 'token' };

// Monta o provider real e devolve o valor atual do contexto
const mountProvider = () => {
    const states: any[] = [];
    const effects: { deps: unknown[]; cleanup?: (() => void) | void }[] = [];
    let value: any;
    const run = () => {
        let s = 0;
        let e = 0;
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

describe('AuthProvider: acesso de ADMIN', () => {
    let emitAuth: (user: object) => Promise<void>;
    let emitProfile: (snap: object) => Promise<void>;

    const login = async (profile: object | null) => {
        const auth = mountProvider();
        await emitAuth(firebaseUser);
        await emitProfile({ exists: () => profile !== null, data: () => profile, metadata: { fromCache: false } });
        return auth();
    };

    beforeEach(() => {
        jest.useFakeTimers();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        process.env.NEXT_PUBLIC_MASTER_EMAIL = EMAIL;
        (onIdTokenChanged as jest.Mock).mockImplementation((_auth, cb) => { emitAuth = cb; return jest.fn(); });
        (onSnapshot as jest.Mock).mockImplementation((_ref, next) => { emitProfile = next; return jest.fn(); });
        (ensureUserProfileMutation as jest.Mock).mockResolvedValue({ success: true });
        (global as any).document = { cookie: '' };
    });

    afterEach(() => {
        delete process.env.NEXT_PUBLIC_MASTER_EMAIL;
        delete (global as any).document;
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    it('não mostra ADMIN para quem o documento trata como publicador', async () => {
        const auth = await login({ role: 'PUBLICADOR' });
        expect(auth.role).toBe('PUBLICADOR');
        expect(auth.isAdminRoleGlobal).toBe(false);
    });

    it('perfil ainda inexistente nasce como publicador', async () => {
        const auth = await login(null);
        expect(auth.role).toBe('PUBLICADOR');
        expect(auth.isAdminRoleGlobal).toBe(false);
    });

    it('mostra ADMIN para quem o documento diz que é ADMIN, sem e-mail configurado', async () => {
        delete process.env.NEXT_PUBLIC_MASTER_EMAIL;
        const auth = await login({ role: 'ADMIN' });
        expect(auth.role).toBe('ADMIN');
        expect(auth.isAdminRoleGlobal).toBe(true);
    });
});
