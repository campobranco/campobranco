/**
 * Matriz de permissões, lote 5: validade do link, devolução com 24h, o que o anônimo
 * lê pelo link e as visitas de quem está logado trabalhando nele.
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
    addDoc, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp,
    setDoc, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote5',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const hours = (n: number) => Timestamp.fromMillis(Date.now() + n * 3_600_000);
const WEEK = hours(7 * 24);
const card = (extra: object = {}) => ({
    congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'],
    status: 'active', assignedTo: 'pubA', assignedName: 'Ana', expiresAt: WEEK, ...extra,
});
const returned = (extra: object = {}) =>
    card({ status: 'completed', expiresAt: hours(12), expiresAtBeforeReturn: WEEK, ...extra });
const snapshot = (sharedListId: string) =>
    ({ congregationId: 'congA', sharedListId, itemId: 'addrA', type: 'address', data: { street: 'Rua 1' } });
const visit = (userId: string, sharedListId: string) =>
    ({ congregationId: 'congA', territoryId: 'terrA', addressId: 'addrA', sharedListId, userId, status: 'contacted' });

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/pubB': { role: 'PUBLICADOR', congregationId: 'congB' },
            'users/loose': { role: 'PUBLICADOR', congregationId: null },
            'addresses/addrA': { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' },
            'addresses/addrA/history/h1': { notes: 'x' },
            'shared_lists/week': card(),
            'shared_lists/never': card({ expiresAt: null }),
            'shared_lists/expired': card({ expiresAt: hours(-1) }),
            'shared_lists/returned': returned(),
            'shared_lists/returnedNever': returned({ expiresAtBeforeReturn: null }),
            'shared_lists/returnedPast': returned({ expiresAtBeforeReturn: hours(-1) }),
            'shared_lists/closed': returned({ expiresAt: hours(-1) }),
            'shared_list_snapshots/week_addrA': snapshot('week'),
            'shared_list_snapshots/never_addrA': snapshot('never'),
            'shared_list_snapshots/expired_addrA': snapshot('expired'),
            'shared_list_snapshots/week_addrA/visits/v1': { notes: 'x' },
            'shared_lists/week/results/r1': { notes: 'x' },
            'shared_lists/week/items/i1': { notes: 'x' },
            'shared_lists/week/territory_addresses/a1': { notes: 'x' },
            'visits/vOther': visit('pubA', 'week'),
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const at = (uid: string, path: string) => doc(as(uid), path);
const snapshotsOf = (db: ReturnType<typeof anon>, listId: string) =>
    getDocs(query(collection(db, 'shared_list_snapshots'), where('sharedListId', '==', listId)));

describe('1. validade', () => {
    it('link no prazo ou sem validade abre para o anônimo', async () => {
        for (const id of ['week', 'never']) {
            await assertSucceeds(snapshotsOf(anon(), id));
            await assertSucceeds(getDoc(doc(anon(), `shared_list_snapshots/${id}_addrA`)));
        }
    });

    it('vencido não abre para o anônimo, nem documento a documento', async () => {
        await assertFails(snapshotsOf(anon(), 'expired'));
        await assertFails(getDoc(doc(anon(), 'shared_list_snapshots/expired_addrA')));
    });

    it('vencido não autoriza registro; no prazo e sem validade autorizam', async () => {
        const register = (id: string) => addDoc(collection(as('loose'), 'visits'), visit('loose', id));
        await assertFails(register('expired'));
        await assertSucceeds(register('week'));
        await assertSucceeds(register('never'));
    });
});

describe('2. devolução e pegar de volta', () => {
    const giveBack = (id: string, expiresAt: Timestamp, before: Timestamp | null = WEEK) =>
        updateDoc(at('pubA', `shared_lists/${id}`), {
            status: 'completed', returnedAt: serverTimestamp(), expiresAt, expiresAtBeforeReturn: before,
        });
    const takeBack = (id: string, expiresAt: Timestamp | null) =>
        updateDoc(at('pubA', `shared_lists/${id}`), { status: 'active', returnedAt: null, expiresAt });

    it('devolve dando no máximo 24h ao link', async () => {
        await assertFails(giveBack('week', hours(72)));
        await assertSucceeds(giveBack('week', hours(24)));
    });

    it('devolver guarda a validade escolhida, sem trocar', async () => {
        await assertFails(giveBack('week', hours(24), null));
        await assertSucceeds(giveBack('never', hours(24), null));
    });

    it.each(['pubA', 'pubB'])('%s responsável devolve e pega de volta com território e snapshot', async (uid) => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            const db = ctx.firestore();
            await updateDoc(doc(db, 'shared_lists/week'), { assignedTo: uid });
            await setDoc(doc(db, 'territories/terrA'), {
                congregationId: 'congA', status: 'Emprestado', assignedToUsers: [uid], activeLinkIds: ['week'], activeLinkId: 'week',
            });
            await setDoc(doc(db, 'shared_list_snapshots/week_terrA'), {
                congregationId: 'congA', sharedListId: 'week', itemId: 'terrA', type: 'territory', data: { visitStatus: 'none' },
            });
        });
        const db = as(uid);

        const back = writeBatch(db);
        back.update(doc(db, 'territories/terrA'), {
            status: 'Disponível', assignedToUsers: [], activeLinkIds: [], activeLinkId: null, assignedTo: null,
        });
        back.update(doc(db, 'shared_lists/week'), {
            status: 'completed', returnedAt: serverTimestamp(), expiresAt: hours(24), expiresAtBeforeReturn: WEEK,
        });
        back.update(doc(db, 'shared_list_snapshots/week_terrA'), { 'data.visitStatus': 'completed' });
        await assertSucceeds(back.commit());

        const again = writeBatch(db);
        again.update(doc(db, 'territories/terrA'), {
            status: 'Emprestado', assignedToUsers: [uid], activeLinkIds: ['week'], activeLinkId: 'week', assignedTo: null,
        });
        again.update(doc(db, 'shared_lists/week'), { status: 'active', returnedAt: null, expiresAt: WEEK });
        again.update(doc(db, 'shared_list_snapshots/week_terrA'), { 'data.visitStatus': 'active' });
        await assertSucceeds(again.commit());

        // Devolve de novo: a janela de 24h recomeça e a validade escolhida continua guardada
        const renewed = hours(24);
        const last = writeBatch(db);
        last.update(doc(db, 'territories/terrA'), {
            status: 'Disponível', assignedToUsers: [], activeLinkIds: [], activeLinkId: null, assignedTo: null,
        });
        last.update(doc(db, 'shared_lists/week'), {
            status: 'completed', returnedAt: serverTimestamp(), expiresAt: renewed, expiresAtBeforeReturn: WEEK,
        });
        last.update(doc(db, 'shared_list_snapshots/week_terrA'), { 'data.visitStatus': 'completed' });
        await assertSucceeds(last.commit());
        expect((await getDoc(doc(db, 'shared_lists/week'))).data()!.expiresAt).toEqual(renewed);
    });

    it('dentro da janela volta à validade escolhida', async () => {
        await assertFails(takeBack('returned', null));
        await assertFails(takeBack('returned', hours(90 * 24)));
        await assertSucceeds(takeBack('returned', WEEK));
        await assertSucceeds(takeBack('returnedNever', null));
    });

    it('validade já vencida: mantém o fim das 24h', async () => {
        const until = (await getDoc(at('pubA', 'shared_lists/returnedPast'))).data()!.expiresAt;
        await assertFails(takeBack('returnedPast', null));
        await assertSucceeds(takeBack('returnedPast', until));
    });

    it('fora da janela não volta nem renova', async () => {
        await assertFails(takeBack('closed', WEEK));
        await assertFails(giveBack('closed', hours(24)));
        await assertFails(giveBack('expired', hours(24)));
    });

    it('responsável não muda a validade do link ativo nem renova a janela', async () => {
        await assertFails(updateDoc(at('pubA', 'shared_lists/week'), { expiresAt: null }));
        await assertFails(updateDoc(at('pubA', 'shared_lists/returned'), { expiresAt: hours(24) }));
    });
});

describe('3. anônimo', () => {
    it('lê cartão, endereços do link e o nome da congregação', async () => {
        await assertSucceeds(getDoc(doc(anon(), 'shared_lists/week')));
        await assertSucceeds(snapshotsOf(anon(), 'week'));
        await assertSucceeds(getDoc(doc(anon(), 'congregations/congA')));
    });

    it.each([
        'visits/vOther', 'addresses/addrA', 'addresses/addrA/history/h1',
        'shared_list_snapshots/week_addrA/visits/v1', 'shared_lists/week/results/r1',
        'shared_lists/week/items/i1', 'shared_lists/week/territory_addresses/a1',
    ])('não lê %s', async (path) => {
        await assertFails(getDoc(doc(anon(), path)));
    });

    it('não consulta visitas nem grava', async () => {
        await assertFails(getDocs(query(collection(anon(), 'visits'), where('sharedListId', '==', 'week'))));
        await assertFails(addDoc(collection(anon(), 'visits'), visit('anonymous', 'week')));
        await assertFails(updateDoc(doc(anon(), 'visits/vOther'), { status: 'moved' }));
        await assertFails(deleteDoc(doc(anon(), 'visits/vOther')));
        await assertFails(updateDoc(doc(anon(), 'shared_list_snapshots/week_addrA'), { 'data.visitStatus': 'moved' }));
        await assertFails(updateDoc(doc(anon(), 'shared_lists/week'), { progress: 50 }));
    });
});

describe('4. logado com o link, sem ser o responsável', () => {
    it.each(['pubB', 'loose'])('%s registra, vê, edita e exclui visita do link', async (uid) => {
        await assertSucceeds(addDoc(collection(as(uid), 'visits'), visit(uid, 'week')));
        await assertSucceeds(getDocs(query(collection(as(uid), 'visits'), where('sharedListId', '==', 'week'))));
        await assertSucceeds(updateDoc(at(uid, 'visits/vOther'), { status: 'moved' }));
        await assertSucceeds(deleteDoc(at(uid, 'visits/vOther')));
    });
});

describe('5. cartão devolvido: o SC cuida das congregações do circuito', () => {
    beforeEach(async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            const db = ctx.firestore();
            const docs: Record<string, object> = {
                'congregations/congB': { name: 'B', circuitCode: 'C1' },
                'users/sc': { role: 'SC', circuitId: 'C1', congregationId: null },
                'users/scInB': { role: 'SC', circuitId: 'C1', congregationId: 'congB' },
                'users/scOther': { role: 'SC', circuitId: 'C2', congregationId: null },
                'users/scOtherInA': { role: 'SC', circuitId: 'C2', congregationId: 'congA' },
                'users/servantA': { role: 'SERVO', congregationId: 'congA' },
                'users/servantB': { role: 'SERVO', congregationId: 'congB' },
                'visits/vReturned': visit('pubA', 'returned'),
            };
            for (const [path, data] of Object.entries(docs)) {
                await setDoc(doc(db, path), data);
            }
        });
    });

    const edit = (uid: string) => updateDoc(at(uid, 'visits/vReturned'), { status: 'moved' });
    const remove = (uid: string) => deleteDoc(at(uid, 'visits/vReturned'));

    it.each(['sc', 'scInB', 'servantA'])('%s não edita nem exclui', async (uid) => {
        await assertFails(edit(uid));
        await assertFails(remove(uid));
    });

    it.each(['scOther', 'scOtherInA', 'servantB', 'pubB'])('%s não edita nem exclui', async (uid) => {
        await assertFails(edit(uid));
        await assertFails(remove(uid));
    });

    it('SC do circuito sem entrar cuida também do território e do endereço', async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), 'territories/terrA'), { congregationId: 'congA', name: 'A' });
        });
        for (const path of ['territories/terrA', 'addresses/addrA', 'addresses/addrA/history/h1']) {
            await assertFails(updateDoc(at('scOther', path), { notes: 'y' }));
            await assertSucceeds(updateDoc(at('sc', path), { notes: 'y' }));
        }
    });
});
