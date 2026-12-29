/**
 * Regras da marcação "Revisitando".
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
import { doc, setDoc, updateDoc } from 'firebase/firestore';

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-revisit',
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
        await setDoc(doc(db, 'users/pubA'), { role: 'PUBLICADOR', congregationId: 'congA' });
        await setDoc(doc(db, 'users/pubB'), { role: 'PUBLICADOR', congregationId: 'congB' });
        await setDoc(doc(db, 'addresses/a1'), { congregationId: 'congA', street: 'Rua 1' });
        await setDoc(doc(db, 'shared_list_snapshots/s1'), { congregationId: 'congA', data: { street: 'Rua 1' } });
    });
});

const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@teste.com` }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const mark = { isRevisiting: true, revisitingBy: 'Pub A' };

describe('marcação "revisitando"', () => {
    it('publicador marca endereço da própria congregação', async () => {
        await assertSucceeds(updateDoc(doc(as('pubA'), 'addresses/a1'), mark));
        await assertSucceeds(updateDoc(doc(as('pubA'), 'shared_list_snapshots/s1'), { 'data.isRevisiting': true }));
    });

    it('bloqueia outra congregação e visitante sem login', async () => {
        for (const db of [as('pubB'), anon()]) {
            await assertFails(updateDoc(doc(db, 'addresses/a1'), mark));
            await assertFails(updateDoc(doc(db, 'shared_list_snapshots/s1'), { 'data.isRevisiting': true }));
        }
    });

    it('não abre a edição de outros campos', async () => {
        await assertFails(updateDoc(doc(as('pubA'), 'addresses/a1'), { ...mark, street: 'Outra' }));
    });
});
