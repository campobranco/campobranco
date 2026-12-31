/**
 * Avatar no Spark: só photoURL da conta Google em users.photoURL.
 * Executar com o emulador do Firestore (porta 8080).
 */
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

jest.setTimeout(30000);
let env: RulesTestEnvironment;
beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-avatar-spark',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});
afterAll(async () => { await env?.cleanup(); });
beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'users/pubA'), { role: 'PUBLICADOR', congregationId: null });
    });
});
const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();

describe('avatar da conta Google em users.photoURL', () => {
    it('dono sincroniza photoURL do Google ou limpa', async () => {
        await assertSucceeds(updateDoc(doc(as('pubA'), 'users/pubA'), { photoURL: 'https://lh3.googleusercontent.com/a/foto=s96-c' }));
        await assertSucceeds(updateDoc(doc(as('pubA'), 'users/pubA'), { photoURL: null }));
    });
    it('recusa upload/base64, Storage e URL arbitrária', async () => {
        await assertFails(updateDoc(doc(as('pubA'), 'users/pubA'), { photoURL: 'data:image/jpeg;base64,/9j/4AAQ' }));
        await assertFails(updateDoc(doc(as('pubA'), 'users/pubA'), { photoURL: 'https://firebasestorage.googleapis.com/foto' }));
        await assertFails(updateDoc(doc(as('pubA'), 'users/pubA'), { photoURL: 'https://example.com/foto.png' }));
    });
});
