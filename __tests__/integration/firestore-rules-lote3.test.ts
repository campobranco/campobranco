/**
 * Matriz de permissões, lote 3: escopo e privilégio.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules"
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
    collection, deleteDoc, deleteField, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where,
    arrayRemove, arrayUnion, writeBatch,
} from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote3',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const OLD_PERMISSIONS = { maps: { edit: true }, members: { manage: true } };
const member = (role: string, congregationId: string, circuitCode: string) =>
    ({ role, congregationId, circuitCode });

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'circuits/C1': { code: 'C1' },
            'circuits/C2': { code: 'C2' },
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'congregations/congB': { name: 'B', circuitCode: 'C2' },
            'invites/tokA': { congregationId: 'congA' },
            'users/admin': { role: 'ADMIN', congregationId: null },
            'users/sc': { role: 'SC', congregationId: null, circuitId: 'C1' },
            'users/elderA': member('ANCIAO', 'congA', 'C1'),
            'users/elderA2': { ...member('ANCIAO', 'congA', 'C1'), roles: ['ANCIAO'], permissions: OLD_PERMISSIONS },
            'users/servantA': member('SERVO', 'congA', 'C1'),
            'users/pubA': member('PUBLICADOR', 'congA', 'C1'),
            'users/scInA': { role: 'SC', congregationId: 'congA', circuitId: 'C1' },
            'users/elderB': member('ANCIAO', 'congB', 'C2'),
            'users/pubB': member('PUBLICADOR', 'congB', 'C2'),
            'users/legacyElder': { role: 'ANCIAO', congregationId: null },
            'users/loose': { role: 'PUBLICADOR', congregationId: null },
            'shared_lists/cardA': { congregationId: 'congA', title: 'A', items: ['t'], status: 'active', assignedTo: '' },
            'shared_lists/cardB': { congregationId: 'congB', title: 'B', items: ['t'], status: 'active', assignedTo: '' },
            'reports/rA': { congregationId: 'congA' },
            'reports/rB': { congregationId: 'congB' },
            'closed_service_years/congB_2026': { congregationId: 'congB' },
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const at = (uid: string, path: string) => doc(as(uid), path);
const unlink = { congregationId: null, circuitCode: null, role: 'PUBLICADOR', roles: ['PUBLICADOR'], permissions: {} };

describe('1. privilégio sem escopo não é gravado', () => {
    it.each(['ANCIAO', 'SERVO'])('ninguém cria %s sem congregação', async (role) => {
        for (const uid of ['admin', 'sc']) {
            await assertFails(setDoc(at(uid, 'users/n'), { role, congregationId: null, circuitCode: uid === 'sc' ? 'C1' : null }));
        }
    });

    it('nem SC sem circuito', async () => {
        await assertFails(setDoc(at('admin', 'users/n'), { role: 'SC', congregationId: 'congA' }));
        await assertFails(updateDoc(at('admin', 'users/elderA'), { role: 'SC' }));
        await assertFails(updateDoc(at('admin', 'users/sc'), { circuitId: null }));
        await assertSucceeds(updateDoc(at('admin', 'users/sc'), { circuitId: deleteField(), role: 'PUBLICADOR' }));
    });

    it('SC sem congregação mantém o privilégio', async () => {
        await assertSucceeds(updateDoc(at('scInA', 'users/scInA'), { congregationId: null }));
    });

    it('desvincular exige voltar a publicador (ADMIN, ancião e SC)', async () => {
        await assertFails(updateDoc(at('admin', 'users/elderA2'), { congregationId: null, circuitCode: null }));
        await assertFails(updateDoc(at('elderA', 'users/servantA'), { congregationId: null, circuitCode: null }));
        await assertFails(updateDoc(at('scInA', 'users/elderA2'), { congregationId: null, circuitCode: null }));
        await assertSucceeds(updateDoc(at('elderA', 'users/servantA'), unlink));
        await assertSucceeds(updateDoc(at('scInA', 'users/elderA2'), unlink));
    });

    it('cadastro antigo irregular ainda salva o próprio perfil', async () => {
        await assertSucceeds(updateDoc(at('legacyElder', 'users/legacyElder'), { name: 'Novo' }));
    });

    it('quem perdeu o privilégio entra pelo link ou convite como publicador comum', async () => {
        await assertSucceeds(updateDoc(at('admin', 'users/elderA2'), unlink));
        const join = {
            congregationId: 'congA', circuitCode: 'C1',
            joinProof: { inviteToken: 'tokA', at: serverTimestamp() },
        };
        await assertFails(updateDoc(at('elderA2', 'users/elderA2'), { ...join, role: 'ANCIAO' }));
        await assertFails(updateDoc(at('elderA2', 'users/elderA2'), { ...join, permissions: OLD_PERMISSIONS }));
        await assertSucceeds(updateDoc(at('elderA2', 'users/elderA2'), join));
        const saved = (await getDoc(at('admin', 'users/elderA2'))).data()!;
        expect(saved).toMatchObject({ role: 'PUBLICADOR', roles: ['PUBLICADOR'], permissions: {} });
    });
});

describe('2. SC e congregações', () => {
    const cong = (circuitCode: string | null) => ({ name: 'Nova', circuitCode });

    it('cria, edita e exclui só dentro do próprio circuito', async () => {
        const created = as('sc');
        await assertSucceeds(writeBatch(created)
            .set(doc(created, 'congregations/n1'), cong('C1'))
            .update(doc(created, 'circuits/C1'), { congregationIds: arrayUnion('n1') })
            .commit());
        await assertSucceeds(updateDoc(at('sc', 'congregations/congA'), { name: 'Outro' }));
        await assertFails(setDoc(at('sc', 'congregations/n2'), cong('C2')));
        await assertFails(updateDoc(at('sc', 'congregations/congB'), { name: 'x' }));
        await assertFails(updateDoc(at('sc', 'congregations/congA'), { circuitCode: 'C2' }));
        await assertFails(updateDoc(at('sc', 'congregations/congB'), { circuitCode: 'C1' }));
        await assertFails(deleteDoc(at('sc', 'congregations/congB')));
        const removed = as('sc');
        await assertSucceeds(writeBatch(removed)
            .delete(doc(removed, 'congregations/n1'))
            .update(doc(removed, 'circuits/C1'), { congregationIds: arrayRemove('n1') })
            .commit());
    });

    it('consulta os vínculos e limpa os convites da congregação do circuito', async () => {
        await assertSucceeds(getDocs(query(collection(as('sc'), 'users'), where('congregationId', '==', 'congA'))));
        await assertFails(getDocs(query(collection(as('sc'), 'users'), where('congregationId', '==', 'congB'))));
        await assertSucceeds(getDocs(query(collection(as('sc'), 'invites'), where('congregationId', '==', 'congA'))));
        await assertSucceeds(deleteDoc(at('sc', 'invites/tokA')));
    });

    it('não cria nem exclui circuito e não designa SC nem ADMIN', async () => {
        await assertFails(setDoc(at('sc', 'circuits/C9'), { code: 'C9' }));
        await assertFails(deleteDoc(at('sc', 'circuits/C1')));
        for (const role of ['SC', 'ADMIN']) {
            await assertFails(updateDoc(at('scInA', 'users/pubA'), { role, circuitId: 'C1' }));
            await assertFails(updateDoc(at('scInA', 'users/pubA'), { role }));
        }
    });

    it('só o ADMIN cria e exclui circuito e designa SC', async () => {
        await assertSucceeds(setDoc(at('admin', 'circuits/C9'), { code: 'C9', congregationsTracked: true, congregationIds: [] }));
        await assertSucceeds(deleteDoc(at('admin', 'circuits/C9')));
        await assertSucceeds(updateDoc(at('admin', 'users/pubA'), { role: 'SC', circuitId: 'C1' }));
    });
});

describe('3. congregação sempre tem circuito', () => {
    it.each([undefined, null, '', 'NAO-EXISTE', 7])('nem o ADMIN grava circuito %p', async (circuitCode) => {
        const data = circuitCode === undefined ? { name: 'x' } : { name: 'x', circuitCode };
        await assertFails(setDoc(at('admin', 'congregations/n'), data));
        await assertFails(setDoc(at('admin', 'congregations/congA'), data));
    });

    it('nem remove o circuito de uma existente', async () => {
        await assertFails(updateDoc(at('admin', 'congregations/congA'), { circuitCode: deleteField() }));
        // A troca move a congregação de uma lista de circuito para a outra
        const moved = as('admin');
        await assertSucceeds(writeBatch(moved)
            .update(doc(moved, 'congregations/congA'), { circuitCode: 'C2' })
            .update(doc(moved, 'circuits/C2'), { congregationIds: arrayUnion('congA') })
            .commit());
    });
});

describe('4. o circuito é o da congregação', () => {
    it('ninguém grava circuito divergente, nem o ADMIN', async () => {
        await assertFails(updateDoc(at('admin', 'users/pubA'), { circuitCode: 'C2' }));
        await assertFails(updateDoc(at('admin', 'users/pubA'), { congregationId: 'congB' }));
        await assertFails(setDoc(at('admin', 'users/n'), member('PUBLICADOR', 'congA', 'C2')));
        await assertSucceeds(updateDoc(at('admin', 'users/pubA'), { congregationId: 'congB', circuitCode: 'C2' }));
    });

    it('não se entra em congregação sem levar o circuito dela', async () => {
        const joinProof = { inviteToken: 'tokA', at: serverTimestamp() };
        await assertFails(updateDoc(at('loose', 'users/loose'), { congregationId: 'congA', joinProof }));
    });

    it('quem deixa de ser SC passa a ter o circuito da congregação', async () => {
        await assertFails(updateDoc(at('admin', 'users/scInA'), { role: 'PUBLICADOR', circuitId: null }));
        await assertSucceeds(updateDoc(at('admin', 'users/scInA'), { role: 'PUBLICADOR', circuitId: null, circuitCode: 'C1' }));
    });

    it('ancião não troca o circuito da própria congregação', async () => {
        await assertFails(updateDoc(at('elderA', 'congregations/congA'), { circuitCode: 'C2' }));
        await assertSucceeds(updateDoc(at('elderA', 'congregations/congA'), { name: 'Outro' }));
    });
});

describe('5. ancião e servo só na própria congregação', () => {
    const byCong = (uid: string, name: string, congregationId: string) =>
        getDocs(query(collection(as(uid), name), where('congregationId', '==', congregationId)));

    it.each(['elderA', 'servantA'])('%s não vê usuários, cartões nem relatórios de outra', async (uid) => {
        await assertFails(byCong(uid, 'users', 'congB'));
        await assertFails(byCong(uid, 'shared_lists', 'congB'));
        await assertFails(getDocs(collection(as(uid), 'shared_lists')));
        await assertFails(getDoc(at(uid, 'reports/rB')));
        await assertFails(getDoc(at(uid, 'closed_service_years/congB_2026')));
        await assertSucceeds(byCong(uid, 'shared_lists', 'congA'));
        await assertSucceeds(getDoc(at(uid, 'reports/rA')));
    });

    it.each(['elderA', 'servantA'])('%s não cria nem exclui congregação ou circuito', async (uid) => {
        await assertFails(setDoc(at(uid, 'congregations/n'), { name: 'n', circuitCode: 'C1' }));
        await assertFails(deleteDoc(at(uid, 'congregations/congA')));
        await assertFails(setDoc(at(uid, 'circuits/C9'), { code: 'C9' }));
        await assertFails(deleteDoc(at(uid, 'circuits/C1')));
    });

    it('ancião não designa SC nem ADMIN e não mexe em SC na própria congregação', async () => {
        for (const role of ['SC', 'ADMIN']) {
            await assertFails(updateDoc(at('elderA', 'users/pubA'), { role }));
        }
        await assertFails(updateDoc(at('elderA', 'users/scInA'), { name: 'x' }));
        await assertFails(updateDoc(at('elderA', 'users/scInA'), unlink));
        await assertFails(updateDoc(at('elderA', 'users/scInA'), { permissions: {} }));
        await assertFails(deleteDoc(at('elderA', 'users/scInA')));
    });

    it('servo não designa, não exclui, não desvincula nem edita permissão ou configurações', async () => {
        await assertFails(updateDoc(at('servantA', 'users/pubA'), { role: 'SERVO' }));
        await assertFails(updateDoc(at('servantA', 'users/elderA2'), { role: 'PUBLICADOR' }));
        await assertFails(deleteDoc(at('servantA', 'users/pubA')));
        await assertFails(updateDoc(at('servantA', 'users/pubA'), unlink));
        await assertFails(updateDoc(at('servantA', 'users/pubA'), { permissions: OLD_PERMISSIONS }));
        await assertFails(updateDoc(at('servantA', 'congregations/congA'), { name: 'x' }));
        await assertFails(updateDoc(at('servantA', 'users/pubB'), { name: 'x' }));
    });
});

describe('6. SC com circuitId null não casa com circuito vazio', () => {
    beforeEach(async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            const db = ctx.firestore();
            await setDoc(doc(db, 'users/scNull'), { role: 'SC', congregationId: null, circuitId: null });
            await setDoc(doc(db, 'congregations/semCircuito'), { name: 'S' });
            await setDoc(doc(db, 'circuits/semCodigo'), { name: 'S' });
        });
    });

    it.each([['congregations', 'circuitCode'], ['circuits', 'code']])('não lista %s', async (name, field) => {
        const ref = collection(as('scNull'), name);
        await assertFails(getDocs(ref));
        await assertFails(getDocs(query(ref, where(field, '==', null))));
    });

    it('não lê circuito sem código', async () => {
        await assertFails(getDoc(at('scNull', 'circuits/semCodigo')));
    });

    it('SC com circuito segue listando o próprio', async () => {
        await assertSucceeds(getDocs(query(collection(as('sc'), 'congregations'), where('circuitCode', '==', 'C1'))));
        await assertSucceeds(getDocs(query(collection(as('sc'), 'circuits'), where('code', '==', 'C1'))));
    });
});
