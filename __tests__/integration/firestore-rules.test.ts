/**
 * Testes das regras de segurança do Firestore para privilégios e isolamento entre congregações.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules"
 */
import { readFileSync } from 'fs';
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where } from 'firebase/firestore';

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules',
        firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'congregations/congA'), { name: 'A', circuitCode: 'C1' });
        await setDoc(doc(db, 'congregations/congB'), { name: 'B', circuitCode: 'C2' });

        const users: Record<string, object> = {
            admin: { role: 'ADMIN', congregationId: null },
            elderA: { role: 'ANCIAO', congregationId: 'congA' },
            elderA2: { role: 'ANCIAO', congregationId: 'congA' },
            servantA: { role: 'SERVO', congregationId: 'congA' },
            pubA: { role: 'PUBLICADOR', congregationId: 'congA', name: 'Pub A' },
            pubB: { role: 'PUBLICADOR', congregationId: 'congB', circuitCode: 'C2' },
            loose: { role: 'PUBLICADOR', congregationId: null },
            pre: { role: 'PUBLICADOR', congregationId: 'congA', email: 'novo@teste.com' },
            sc: { role: 'SC', congregationId: null, circuitId: 'C2' },
            scNoCircuit: { role: 'SC', congregationId: null },
            noCircuitCode: { role: 'PUBLICADOR', congregationId: 'congB', circuitCode: null },
        };
        for (const [id, data] of Object.entries(users)) {
            await setDoc(doc(db, 'users', id), data);
        }
        await setDoc(doc(db, 'cities/cityB'), { name: 'Cidade B', congregationId: 'congB' });
        await setDoc(doc(db, 'invites/tokA'), { congregationId: 'congA' });
    });
});

const as = (uid: string, email = `${uid}@teste.com`) => env.authenticatedContext(uid, { email }).firestore();
const user = (uid: string, id = uid) => doc(as(uid), 'users', id);
const joinProof = () => ({ inviteToken: 'tokA', at: serverTimestamp() });

describe('criação do próprio perfil', () => {
    const base = { email: 'x@teste.com', congregationId: null, permissions: null };

    it.each(['ADMIN', 'ANCIAO', 'SERVO', 'SC', 'INVALIDO'])('bloqueia criar como %s', async (role) => {
        await assertFails(setDoc(user('novo'), { ...base, role }));
    });

    it('bloqueia permissions, circuitId e circuitCode arbitrários', async () => {
        await assertFails(setDoc(user('novo'), { ...base, role: 'PUBLICADOR', permissions: { members: { manage: true } } }));
        await assertFails(setDoc(user('novo'), { ...base, role: 'PUBLICADOR', circuitId: 'C1' }));
        await assertFails(setDoc(user('novo'), { ...base, role: 'PUBLICADOR', circuitCode: 'C1' }));
    });

    it('bloqueia apagar o perfil e recriar como ADMIN', async () => {
        await assertSucceeds(deleteDoc(user('pubA')));
        await assertFails(setDoc(user('pubA'), { ...base, role: 'ADMIN' }));
    });

    it('permite o primeiro login e o convite', async () => {
        await assertSucceeds(setDoc(user('novo'), { ...base, role: 'PUBLICADOR' }));
        await assertSucceeds(setDoc(user('convidado'), { role: 'PUBLICADOR', congregationId: 'congA', circuitCode: 'C1', joinProof: joinProof() }, { merge: true }));
    });

    it('nenhum e-mail dá direito a criar o próprio perfil ADMIN', async () => {
        await assertFails(setDoc(doc(as('mestre', 'admin@example.com'), 'users/mestre'), { ...base, role: 'ADMIN' }));
    });
});

describe('criação de membros por terceiros', () => {
    const member = (role: string, congregationId: string | null = 'congA') =>
        ({ role, roles: [role], congregationId, circuitId: null, circuitCode: 'C1' });

    it('servo cria apenas publicador na própria congregação', async () => {
        await assertSucceeds(setDoc(user('servantA', 'm1'), member('PUBLICADOR')));
        await assertFails(setDoc(user('servantA', 'm2'), member('SERVO')));
        await assertFails(setDoc(user('servantA', 'm3'), member('ADMIN')));
    });

    it('ancião cria publicador, servo ou ancião, nunca SC ou admin', async () => {
        await assertSucceeds(setDoc(user('elderA', 'm1'), member('PUBLICADOR')));
        await assertSucceeds(setDoc(user('elderA', 'm2'), member('SERVO')));
        await assertSucceeds(setDoc(user('elderA', 'm3'), member('ANCIAO')));
        for (const role of ['SC', 'ADMIN']) {
            await assertFails(setDoc(user('elderA', `m-${role}`), member(role)));
        }
    });

    it('ancião não cria membro em outra congregação', async () => {
        await assertFails(setDoc(user('elderA', 'm1'), { ...member('PUBLICADOR', 'congB'), circuitCode: 'C2' }));
    });

    it('SC sem congregação cadastra membro avulso apenas no próprio circuito', async () => {
        const loose = { role: 'PUBLICADOR', congregationId: null, circuitId: null };
        await assertSucceeds(setDoc(user('sc', 'm1'), { ...loose, circuitCode: 'C2' }));
        await assertFails(setDoc(user('sc', 'm2'), { ...loose, circuitCode: 'C1' }));
        await assertFails(setDoc(user('sc', 'm3'), { ...loose, circuitCode: 'C2', role: 'ADMIN' }));
        await assertFails(setDoc(user('scNoCircuit', 'm4'), { ...loose, circuitCode: null }));
    });

    it('admin global cria membro em qualquer congregação', async () => {
        await assertSucceeds(setDoc(user('admin', 'm1'), { ...member('ANCIAO', 'congB'), circuitCode: 'C2' }));
    });
});

describe('ancião restrito à própria congregação', () => {
    it('não dá a si mesmo o acesso de ADMIN', async () => {
        await assertFails(updateDoc(user('elderA'), { role: 'ADMIN' }));
    });

    it('não lê, edita nem apaga usuário de outra congregação', async () => {
        await assertFails(getDoc(user('elderA', 'pubB')));
        await assertFails(updateDoc(user('elderA', 'pubB'), { name: 'x' }));
        await assertFails(deleteDoc(user('elderA', 'pubB')));
    });

    it('não altera dados de outra congregação em outras coleções', async () => {
        await assertFails(updateDoc(doc(as('elderA'), 'cities/cityB'), { name: 'x' }));
    });

    it('não transforma membro em ADMIN ou SC', async () => {
        for (const role of ['ADMIN', 'SC']) {
            await assertFails(updateDoc(user('elderA', 'pubA'), { role }));
        }
    });

    it('não altera nem apaga o ADMIN ou outro ancião além do previsto', async () => {
        await assertFails(updateDoc(user('elderA', 'admin'), { name: 'x' }));
        await assertFails(deleteDoc(user('elderA', 'elderA2')));
    });

    it('designa e remove privilégio de ancião apenas na própria congregação', async () => {
        await assertSucceeds(updateDoc(user('elderA', 'pubA'), { role: 'ANCIAO' }));
        await assertSucceeds(updateDoc(user('elderA', 'pubA'), { role: 'PUBLICADOR' }));
        await assertSucceeds(updateDoc(user('elderA', 'servantA'), { role: 'ANCIAO' }));
        await assertSucceeds(updateDoc(user('elderA', 'servantA'), { role: 'SERVO' }));
        await assertFails(updateDoc(user('elderA', 'pubB'), { role: 'ANCIAO' }));
    });

    it('servo e gestor sem privilégio de ancião não mexem em anciãos', async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), 'users/manager'), {
                role: 'PUBLICADOR', congregationId: 'congA', permissions: { members: { manage: true } },
            });
        });
        for (const actor of ['servantA', 'manager']) {
            await assertFails(updateDoc(user(actor, 'pubA'), { role: 'ANCIAO' }));
            await assertFails(updateDoc(user(actor, 'elderA2'), { role: 'SERVO' }));
        }
    });

    it('lista e gerencia os membros da própria congregação', async () => {
        await assertSucceeds(getDocs(query(collection(as('elderA'), 'users'), where('congregationId', '==', 'congA'))));
        // Formato gravado pela tela de membros: nome, privilégio, congregação e circuito juntos
        await assertSucceeds(updateDoc(user('elderA', 'pubA'), { name: 'Novo', role: 'SERVO', congregationId: 'congA', circuitCode: 'C1' }));
        await assertSucceeds(updateDoc(user('elderA', 'pubA'), { permissions: { maps: { edit: true } } }));
        await assertSucceeds(updateDoc(user('elderA', 'elderA2'), { role: 'SERVO' }));
        await assertSucceeds(updateDoc(user('elderA', 'servantA'), { congregationId: null, circuitCode: null, role: 'PUBLICADOR', permissions: {} }));
        await assertSucceeds(deleteDoc(user('elderA', 'pubA')));
    });
});

describe('vínculo do próprio usuário a uma congregação', () => {
    it.each(['ANCIAO', 'SERVO', 'SC'])('%s sem congregação não escolhe uma sozinho', async (role) => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), 'users/unlinked'), { role, congregationId: null, circuitId: 'C1' });
        });
        // congB está fora do circuito C1
        await assertFails(updateDoc(user('unlinked'), { congregationId: 'congB' }));
    });

    it('publicador sem congregação se vincula (convite)', async () => {
        await assertSucceeds(updateDoc(user('loose'), { congregationId: 'congA', circuitCode: 'C1', joinProof: joinProof() }));
    });

    it('SC entra e sai de congregação do próprio circuito', async () => {
        await assertSucceeds(updateDoc(user('sc'), { congregationId: 'congB' }));
        await assertSucceeds(updateDoc(user('sc'), { congregationId: null }));
    });

    it('admin vincula um ancião', async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), 'users/unlinked'), { role: 'ANCIAO', congregationId: null });
        });
        await assertSucceeds(updateDoc(user('admin', 'unlinked'), { congregationId: 'congA', circuitCode: 'C1' }));
    });
});

describe('SC dentro de uma congregação do próprio circuito', () => {
    beforeEach(async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await updateDoc(doc(ctx.firestore(), 'users/sc'), { congregationId: 'congB' });
        });
    });

    it('edita, designa e remove privilégio e remove membros', async () => {
        await assertSucceeds(updateDoc(user('sc', 'pubB'), { name: 'Novo nome' }));
        await assertSucceeds(updateDoc(user('sc', 'pubB'), { role: 'ANCIAO' }));
        await assertSucceeds(updateDoc(user('sc', 'pubB'), { name: 'Outro', role: 'SERVO', congregationId: 'congB', circuitCode: 'C2' }));
        await assertSucceeds(updateDoc(user('sc', 'pubB'), { congregationId: null, circuitCode: null, role: 'PUBLICADOR', permissions: {} }));
    });

    it('não cria ADMIN ou SC', async () => {
        await assertFails(updateDoc(user('sc', 'pubB'), { role: 'ADMIN' }));
        await assertFails(updateDoc(user('sc', 'pubB'), { role: 'SC' }));
    });
});

describe('circuito', () => {
    it('usuário não define um circuitCode diferente do da sua congregação', async () => {
        await assertFails(updateDoc(user('pubA'), { circuitCode: 'C2' }));
        await assertSucceeds(updateDoc(user('pubA'), { circuitCode: 'C1' }));
        await assertSucceeds(updateDoc(user('pubA'), { name: 'Outro nome' }));
    });

    it('convite grava o vínculo junto com o circuito', async () => {
        await assertFails(updateDoc(user('loose'), { congregationId: 'congA', circuitCode: 'C2', joinProof: joinProof() }));
        await assertSucceeds(updateDoc(user('loose'), { congregationId: 'congA', circuitCode: 'C1', joinProof: joinProof() }));
    });

    it('SC lê apenas usuários do próprio circuito', async () => {
        await assertSucceeds(getDoc(user('sc', 'pubB')));
        await assertSucceeds(getDocs(query(collection(as('sc'), 'users'), where('circuitCode', '==', 'C2'))));
        await assertFails(getDoc(user('sc', 'pubA')));
    });

    it('SC sem circuito não lê usuários sem circuitCode', async () => {
        await assertFails(getDoc(user('scNoCircuit', 'noCircuitCode')));
        await assertFails(getDoc(user('scNoCircuit', 'loose')));
    });
});

describe('pré-cadastro (limitação conhecida)', () => {
    it('usuário sem perfil não consegue buscar o pré-cadastro pelo e-mail', async () => {
        const db = as('novo', 'novo@teste.com');
        await assertFails(getDocs(query(collection(db, 'users'), where('email', '==', 'novo@teste.com'))));
    });
});

describe('ADMIN master único', () => {
    const member = { congregationId: 'congA', circuitId: null, circuitCode: 'C1' };
    const seed = (id: string, data: object) =>
        env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), 'users', id), data);
        });

    it('as regras não reconhecem ninguém pelo e-mail', () => {
        const rules = readFileSync('firestore.rules', 'utf8');
        expect(rules).not.toMatch(/token\.email/);
        expect(rules).not.toMatch(/[\w.+-]+@[\w-]+\.\w+/);
    });

    it('quem já tem role ADMIN no documento continua com acesso total', async () => {
        await assertSucceeds(getDoc(user('admin', 'pubB')));
        await assertSucceeds(setDoc(doc(as('admin'), 'circuits/C9'), { code: 'C9' }));
        await assertSucceeds(updateDoc(user('admin'), { name: 'Outro', termsAcceptedAt: new Date() }));
        await assertSucceeds(updateDoc(user('admin'), { congregationId: 'congA' }));
    });

    it('admin continua designando os demais privilégios', async () => {
        for (const role of ['SERVO', 'ANCIAO']) {
            await assertSucceeds(updateDoc(user('admin', 'pubA'), { role }));
        }
        await assertSucceeds(updateDoc(user('admin', 'pubA'), { role: 'SC', circuitId: 'C1' }));
        await assertSucceeds(updateDoc(user('admin', 'pubA'), { role: 'PUBLICADOR', circuitId: null, circuitCode: 'C1' }));
    });

    it('nem o admin cria perfil ADMIN', async () => {
        await assertFails(setDoc(user('admin', 'm1'), { ...member, role: 'ADMIN' }));
        await assertFails(setDoc(user('admin', 'm2'), { ...member, role: 'PUBLICADOR', roles: ['ADMIN'] }));
    });

    it('nem o admin dá a alguém o acesso de ADMIN', async () => {
        await assertFails(updateDoc(user('admin', 'pubA'), { role: 'ADMIN' }));
        await assertFails(updateDoc(user('admin', 'pubA'), { roles: ['ADMIN'] }));
        await assertFails(setDoc(user('admin', 'pubA'), { role: 'ADMIN' }, { merge: true }));
    });

    it('o app não remove o acesso do ADMIN', async () => {
        await assertFails(updateDoc(user('admin'), { role: 'PUBLICADOR' }));
        await assertFails(updateDoc(user('admin'), { role: 'INVALIDO' }));
        await assertFails(setDoc(user('admin'), { name: 'sem privilégio' }));
    });

    it.each(['pubA', 'servantA', 'elderA', 'sc'])('%s não grava ADMIN nem valor inválido em si nem em outro', async (actor) => {
        for (const role of ['ADMIN', 'INVALIDO']) {
            await assertFails(updateDoc(user(actor), { role }));
            await assertFails(updateDoc(user(actor), { roles: [role] }));
            await assertFails(updateDoc(user(actor, 'pubA'), { role }));
            await assertFails(setDoc(user(actor, `novo-${actor}`), { ...member, role }));
        }
    });

    it('valor fora dos privilégios reais não tem poder de admin e pode ser corrigido pelo admin', async () => {
        await seed('invalid', { role: 'INVALIDO', congregationId: null });
        await assertFails(getDoc(user('invalid', 'pubB')));
        await assertFails(setDoc(doc(as('invalid'), 'circuits/C9'), { code: 'C9' }));
        await assertSucceeds(updateDoc(user('admin', 'invalid'), { role: 'PUBLICADOR' }));
    });
});
