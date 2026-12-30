/**
 * Matriz de permissões, lote 4: excluir cartão, remover responsável, gerar link,
 * testemunho público, "não visitar" e permissão de gerenciar membros.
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
import {
    deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch,
} from 'firebase/firestore';

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote4',
        firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const FUTURE = new Date(Date.now() + 86_400_000);
const card = (extra: object = {}) => ({
    congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'],
    status: 'active', assignedTo: 'pubA', assignedName: 'Ana', expiresAt: FUTURE, ...extra,
});
const member = (role: string, congregationId: string, permissions?: object) =>
    ({ role, congregationId, ...(permissions ? { permissions } : {}) });

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'circuits/C1': { code: 'C1' },
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'users/admin': { role: 'ADMIN', congregationId: null },
            'users/scInA': { role: 'SC', congregationId: 'congA', circuitId: 'C1' },
            'users/elderA': member('ANCIAO', 'congA'),
            'users/servantA': member('SERVO', 'congA'),
            'users/servantB': member('SERVO', 'congB'),
            'users/pubA': member('PUBLICADOR', 'congA'),
            'users/pubA2': member('PUBLICADOR', 'congA'),
            'users/pubB': member('PUBLICADOR', 'congB'),
            'users/linksA': member('PUBLICADOR', 'congA', { links: { create: true } }),
            'users/mapsA': member('PUBLICADOR', 'congA', { maps: { view: true, create: true, edit: true, delete: true } }),
            'users/s13A': member('PUBLICADOR', 'congA', { s13: { delete: true } }),
            'users/managerA': member('PUBLICADOR', 'congA', { members: { manage: true } }),
            'territories/terrA': { congregationId: 'congA', status: 'Emprestado', assignedToUsers: ['pubA'], activeLinkIds: ['terrA'] },
            'addresses/addrA': { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' },
            'shared_lists/terrA': card(),
            'shared_lists/done': card({ status: 'completed' }),
            'shared_lists/helper': card({ assignedTo: 'pubB' }),
            'shared_lists/legacy': card({ createdBy: 'pubA2' }),
            'shared_lists/manual': card({ title: 'Registro Manual' }),
            'witnessing_points/wpA': { congregationId: 'congA', name: 'Praça', activeUsers: [], status: 'AVAILABLE' },
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@teste.com` }).firestore();
const at = (uid: string, path: string) => doc(as(uid), path);
const release = () => ({ assignedTo: null, assignedName: null, updatedAt: serverTimestamp() });
const newCard = () => card({ assignedTo: '', assignedName: '', createdAt: serverTimestamp() });

describe('1. excluir cartão é de quem cuida dos territórios', () => {
    it.each(['pubA', 'pubA2', 'linksA', 'mapsA', 'pubB', 'servantB'])('%s não exclui', async (uid) => {
        await assertFails(deleteDoc(at(uid, 'shared_lists/terrA')));
        await assertFails(deleteDoc(at(uid, 'shared_lists/legacy')));
    });

    it.each(['servantA', 'elderA', 'scInA', 'admin'])('%s exclui', async (uid) => {
        await assertSucceeds(deleteDoc(at(uid, 'shared_lists/terrA')));
    });

    it('registro manual mantém a permissão de S-13', async () => {
        await assertFails(deleteDoc(at('pubA', 'shared_lists/manual')));
        await assertSucceeds(deleteDoc(at('s13A', 'shared_lists/manual')));
    });
});

describe('2. remover responsável', () => {
    it('o próprio responsável se remove, inclusive ajudando outra congregação', async () => {
        await assertSucceeds(updateDoc(at('pubA', 'shared_lists/terrA'), release()));
        await assertSucceeds(updateDoc(at('pubB', 'shared_lists/helper'), release()));
    });

    it('publicador não remove outra pessoa nem passa o cartão adiante', async () => {
        for (const uid of ['pubA2', 'linksA', 'mapsA']) {
            await assertFails(updateDoc(at(uid, 'shared_lists/terrA'), release()));
        }
        await assertFails(updateDoc(at('pubA2', 'shared_lists/legacy'), release()));
        await assertFails(updateDoc(at('pubA', 'shared_lists/terrA'), { assignedTo: 'pubA2' }));
    });

    it('cartão encerrado guarda o nome, também contra quem tem a permissão de gerar link', async () => {
        await assertFails(updateDoc(at('pubA', 'shared_lists/done'), release()));
        await assertFails(updateDoc(at('linksA', 'shared_lists/done'), release()));
    });

    it('servo remove', async () => {
        await assertSucceeds(updateDoc(at('servantA', 'shared_lists/terrA'), release()));
    });
});

describe('3. permissão de gerar link', () => {
    it.each(['servantA', 'elderA', 'linksA'])('%s gera', async (uid) => {
        await assertSucceeds(setDoc(at(uid, 'shared_lists/novo'), newCard()));
    });

    it.each(['pubA', 'mapsA'])('%s não gera', async (uid) => {
        await assertFails(setDoc(at(uid, 'shared_lists/novo'), newCard()));
        await assertFails(setDoc(at(uid, 'shared_lists/done'), newCard()));
    });

    it('com a permissão: grava cartão, território e snapshot, sem tirar responsável', async () => {
        const db = as('linksA');
        const batch = writeBatch(db);
        batch.set(doc(db, 'shared_lists/done'), newCard());
        batch.update(doc(db, 'territories/terrA'), { activeLinkIds: ['terrA', 'done'], assignedToUsers: ['pubA'] });
        batch.set(doc(db, 'shared_list_snapshots/done_addrA'), { congregationId: 'congA', sharedListId: 'done', itemId: 'addrA', data: {} });
        await assertSucceeds(batch.commit());
        await assertFails(updateDoc(at('linksA', 'territories/terrA'), { assignedToUsers: [] }));
    });

    it('o ancião concede e retira; o servo e o próprio publicador não', async () => {
        const grant = (uid: string, create: boolean) =>
            updateDoc(at(uid, 'users/pubA'), { permissions: { links: { create } }, updatedAt: serverTimestamp() });
        await assertFails(grant('servantA', true));
        await assertFails(grant('pubA', true));
        await assertSucceeds(grant('elderA', true));
        await assertSucceeds(setDoc(at('pubA', 'shared_lists/n1'), newCard()));
        await assertSucceeds(grant('elderA', false));
        await assertFails(setDoc(at('pubA', 'shared_lists/n2'), newCard()));
    });
});

describe('4. testemunho público', () => {
    it.each(['pubA', 'linksA'])('%s participa e não gerencia', async (uid) => {
        const me = { uid, name: 'Eu', timestamp: Date.now() };
        await assertSucceeds(getDoc(at(uid, 'witnessing_points/wpA')));
        await assertSucceeds(updateDoc(at(uid, 'witnessing_points/wpA'), { activeUsers: [me], status: 'OCCUPIED' }));
        await assertSucceeds(updateDoc(at(uid, 'witnessing_points/wpA'), { activeUsers: [], status: 'AVAILABLE' }));
        await assertFails(updateDoc(at(uid, 'witnessing_points/wpA'), { name: 'Outra' }));
        await assertFails(setDoc(at(uid, 'witnessing_points/novo'), { congregationId: 'congA' }));
        await assertFails(deleteDoc(at(uid, 'witnessing_points/wpA')));
    });

    it('quem cuida gerencia', async () => {
        await assertSucceeds(updateDoc(at('servantA', 'witnessing_points/wpA'), { name: 'Outra' }));
        await assertSucceeds(deleteDoc(at('servantA', 'witnessing_points/wpA')));
    });
});

describe('5. "não visitar"', () => {
    it('publicador marca pelo link; quem cuida desativa', async () => {
        await assertSucceeds(updateDoc(at('pubB', 'addresses/addrA'), {
            visitStatus: 'doNotVisit', lastVisitedBy: 'pubB', linkProof: { listId: 'terrA', at: serverTimestamp() },
        }));
        await assertFails(updateDoc(at('pubA2', 'addresses/addrA'), { visitStatus: 'none' }));
        await assertSucceeds(updateDoc(at('servantA', 'addresses/addrA'), { visitStatus: 'none' }));
    });
});

describe('6. publicador com permissão de gerenciar membros (sem mudança)', () => {
    const setRole = (role: string) =>
        updateDoc(at('managerA', 'users/pubA2'), { role, roles: [role], updatedAt: serverTimestamp() });

    it('designa e remove privilégio de servo, não de ancião', async () => {
        await assertSucceeds(setRole('SERVO'));
        await assertSucceeds(setRole('PUBLICADOR'));
        await assertFails(setRole('ANCIAO'));
    });

    it('edita permissões dos outros', async () => {
        await assertSucceeds(updateDoc(at('managerA', 'users/pubA2'), { permissions: { maps: { view: true } } }));
        await assertFails(updateDoc(at('pubA', 'users/pubA2'), { permissions: { maps: { view: true } } }));
    });
});
