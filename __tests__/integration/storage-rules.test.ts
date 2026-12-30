/**
 * Storage: escrita em /public só para o e-mail master verificado; `role` gravado não vale.
 * Sem o emulador de Storage a suíte aparece como pulada.
 *
 * Executar com:
 *   node scripts/build-firestore-rules.mjs --emulator
 *   npx firebase emulators:exec --config firebase.storage.json --only storage --project demo-rules "npx jest __tests__/integration/storage-rules"
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { getBytes, ref, uploadString } from 'firebase/storage';
import { buildRules, MASTER_EMAIL } from './helpers/rules';

jest.setTimeout(30000);

const withEmulator = process.env.FIREBASE_STORAGE_EMULATOR_HOST ? describe : describe.skip;

withEmulator('storage.rules', () => {
    let env: RulesTestEnvironment;

    beforeAll(async () => {
        env = await initializeTestEnvironment({
            projectId: 'demo-rules',
            storage: { rules: buildRules(MASTER_EMAIL, 'storage'), host: '127.0.0.1', port: 9199 },
        });
    });

    afterAll(async () => {
        await env?.cleanup();
    });

    beforeEach(async () => {
        await env.clearStorage();
        await env.withSecurityRulesDisabled(async (ctx) => {
            await uploadString(ref(ctx.storage(), 'public/logo.png'), 'x');
        });
    });

    const login = (uid: string, email: string, verified = true) =>
        env.authenticatedContext(uid, { email, email_verified: verified }).storage();
    const write = (storage: ReturnType<typeof login>, path: string) =>
        Promise.resolve(uploadString(ref(storage, path), 'y'));

    it('o master verificado grava em /public, sem diferenciar maiúsculas', async () => {
        await assertSucceeds(write(login('dono', MASTER_EMAIL), 'public/logo.png'));
        await assertSucceeds(write(login('dono', 'Master@Example.com'), 'public/novo.png'));
    });

    it('master com e-mail não verificado não grava', async () => {
        await assertFails(write(login('dono', MASTER_EMAIL, false), 'public/logo.png'));
    });

    it('outra conta não grava, mesmo com claim de role ADMIN', async () => {
        await assertFails(write(login('outro', 'outro@example.com'), 'public/logo.png'));
        const claimed = env.authenticatedContext('outro', { role: 'ADMIN', email: 'outro@example.com', email_verified: true }).storage();
        await assertFails(write(claimed, 'public/logo.png'));
    });

    it('conta sem e-mail e visitante não gravam', async () => {
        await assertFails(write(env.authenticatedContext('anonimo').storage(), 'public/logo.png'));
        await assertFails(write(env.unauthenticatedContext().storage(), 'public/logo.png'));
    });

    it('a leitura de /public segue aberta e profiles/ segue só do dono', async () => {
        await assertSucceeds(getBytes(ref(env.unauthenticatedContext().storage(), 'public/logo.png')));
        await assertSucceeds(write(login('u1', 'u1@example.com'), 'profiles/u1/a.png'));
        await assertFails(write(login('dono', MASTER_EMAIL), 'profiles/u1/a.png'));
    });

    // Evidência do motivo de estas regras não entrarem no deploy comum (README)
    it('avatars/, usado pela foto de perfil, é negado por este arquivo', async () => {
        await assertFails(write(login('u1', 'u1@example.com'), 'avatars/u1'));
    });
});
