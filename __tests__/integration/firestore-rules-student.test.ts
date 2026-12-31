/**
 * Regras das marcações "Estudante" e "Revisitando".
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
import { doc, serverTimestamp, setDoc, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-student',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const NOW = '2026-12-31T12:00:00.000Z';
const base = { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1', isActive: true };

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        await setDoc(doc(db, 'users/pubA'), { role: 'PUBLICADOR', congregationId: 'congA' });
        await setDoc(doc(db, 'users/pubB'), { role: 'PUBLICADOR', congregationId: 'congB' });
        await setDoc(doc(db, 'users/servoA'), { role: 'SERVO', congregationId: 'congA' });
        await setDoc(doc(db, 'addresses/plain'), base);
        await setDoc(doc(db, 'addresses/rev'), { ...base, isRevisiting: true, revisitingBy: 'Pub A' });
        await setDoc(doc(db, 'addresses/stu'), { ...base, isActive: false, isStudent: true });
        await setDoc(doc(db, 'addresses/dnv'), { ...base, visitStatus: 'doNotVisit', doNotVisitVisitId: null });
        await setDoc(doc(db, 'shared_lists/card'), { congregationId: 'congA', status: 'active', items: ['terrA'] });
        await setDoc(doc(db, 'shared_list_snapshots/card_rev'), {
            sharedListId: 'card', itemId: 'rev', congregationId: 'congA',
            data: { street: 'Rua 1', isActive: true, isRevisiting: true, visitStatus: 'none' },
        });
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore() as unknown as Firestore;
const anon = () => env.unauthenticatedContext().firestore() as unknown as Firestore;
const mark = { isStudent: true, isActive: false, inactivatedAt: NOW, isRevisiting: false, revisitingBy: null };
const off = { isStudent: false, isActive: true, inactivatedAt: null };
const snapMark = {
    'data.isStudent': true, 'data.isActive': false, 'data.inactivatedAt': NOW, 'data.isRevisiting': false,
};
const transition = (db: Firestore) => {
    const batch = writeBatch(db);
    batch.update(doc(db, 'addresses/rev'), mark);
    batch.update(doc(db, 'shared_list_snapshots/card_rev'), snapMark);
    return batch.commit();
};

describe('da revisita para estudante', () => {
    it('publicador da congregação marca endereço e link juntos', async () => {
        await assertSucceeds(transition(as('pubA')));
    });

    it('bloqueia outra congregação e visitante sem login', async () => {
        await assertFails(transition(as('pubB')));
        await assertFails(transition(anon()));
    });

    it('sem revisita marcada, ou sobre "não visitar", o publicador não marca', async () => {
        await assertFails(updateDoc(doc(as('pubA'), 'addresses/plain'), mark));
        await assertFails(updateDoc(doc(as('pubA'), 'addresses/dnv'), mark));
    });

    it('não leva outros campos nem estado contraditório', async () => {
        const rev = doc(as('pubA'), 'addresses/rev');
        await assertFails(updateDoc(rev, { ...mark, street: 'Outra' }));
        await assertFails(updateDoc(rev, { ...mark, isActive: true }));
        await assertFails(updateDoc(rev, { ...mark, isRevisiting: true }));
    });

    it('o link não recebe estudante que o endereço não tem', async () => {
        await assertFails(updateDoc(doc(as('pubA'), 'shared_list_snapshots/card_rev'), snapMark));
    });
});

describe('legado com revisita e "não visitar"', () => {
    const legacy = { ...base, isRevisiting: true, revisitingBy: 'Pub A', visitStatus: 'doNotVisit', doNotVisitVisitId: null };
    beforeEach(async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), 'addresses/legacy'), legacy);
        });
    });

    it('publicador não marca estudante, nem limpando o "não visitar" junto', async () => {
        const ref = doc(as('pubA'), 'addresses/legacy');
        await assertFails(updateDoc(ref, mark));
        await assertFails(updateDoc(ref, { ...mark, visitStatus: 'none', doNotVisitVisitId: null }));
    });

    it('quem cuida dos territórios resolve pelo cadastro', async () => {
        await assertSucceeds(updateDoc(doc(as('servoA'), 'addresses/legacy'),
            { ...mark, visitStatus: 'none', doNotVisitVisitId: null }));
    });
});

describe('remoção e cadastro são de quem cuida dos territórios', () => {
    it('publicador não tira a marcação nem reativa', async () => {
        const stu = doc(as('pubA'), 'addresses/stu');
        await assertFails(updateDoc(stu, off));
        await assertFails(updateDoc(stu, { isActive: true }));
        await assertFails(updateDoc(stu, { isRevisiting: true, revisitingBy: 'Pub A' }));
    });

    it('servo marca sem revisita e remove', async () => {
        await assertSucceeds(updateDoc(doc(as('servoA'), 'addresses/plain'), mark));
        await assertSucceeds(updateDoc(doc(as('servoA'), 'addresses/plain'), off));
    });

    it('nem o servo grava estado contraditório', async () => {
        const db = as('servoA');
        await assertFails(updateDoc(doc(db, 'addresses/stu'), { isActive: true }));
        await assertFails(updateDoc(doc(db, 'addresses/stu'), { visitStatus: 'doNotVisit' }));
        await assertFails(updateDoc(doc(db, 'addresses/rev'), { visitStatus: 'doNotVisit' }));
        await assertFails(setDoc(doc(db, 'addresses/new'), { ...base, isStudent: true }));
        await assertSucceeds(setDoc(doc(db, 'addresses/new'), { ...base, isStudent: true, isActive: false }));
    });
});

describe('visitas', () => {
    const visit = (status: string) => ({
        visitStatus: status, lastVisitedBy: 'pubA', linkProof: { listId: 'card', at: serverTimestamp() },
    });

    it('registro pelo link funciona no estudante sem mexer na marcação', async () => {
        await assertSucceeds(updateDoc(doc(as('pubA'), 'addresses/stu'), visit('contacted')));
        await assertFails(updateDoc(doc(as('pubA'), 'addresses/stu'), { ...visit('contacted'), isActive: true }));
    });

    it('"não visitar" só entra encerrando a revisita, no endereço e no link', async () => {
        const db = as('pubA');
        await assertFails(updateDoc(doc(db, 'addresses/rev'), visit('doNotVisit')));
        await assertSucceeds(updateDoc(doc(db, 'addresses/rev'),
            { ...visit('doNotVisit'), isRevisiting: false, revisitingBy: null }));
        await assertSucceeds(updateDoc(doc(db, 'shared_list_snapshots/card_rev'),
            { 'data.visitStatus': 'doNotVisit', 'data.isRevisiting': false }));
    });
});
