/**
 * Matriz de permissões, lote 9: logado sem congregação lê o que o link dele abre.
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
    addDoc, collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp,
    setDoc, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote9',
        firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const hours = (n: number) => Timestamp.fromMillis(Date.now() + n * 3_600_000);
const card = (items: string[], extra: object = {}) => ({
    congregationId: 'congA', title: 'Cartão', type: 'territory', items,
    status: 'active', assignedTo: '', expiresAt: hours(48), ...extra,
});
const onLoan = (...links: string[]) => ({
    congregationId: 'congA', status: 'Emprestado', assignedToUsers: [],
    activeLinkIds: links, activeLinkId: links.at(-1) ?? null,
});
const address = (territoryId: string, congregationId = 'congA') =>
    ({ congregationId, territoryId, cityId: 'cityA', street: 'Rua 1' });
const snapshot = (sharedListId: string, itemId: string) =>
    ({ congregationId: 'congA', sharedListId, itemId, type: 'address', data: { territoryId: 'terrA', visitStatus: 'none' } });
const visit = (userId: string, sharedListId = 'terrA', addressId = 'addrA') =>
    ({ congregationId: 'congA', territoryId: 'terrA', addressId, sharedListId, userId, status: 'contacted' });

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'congregations/congB': { name: 'B', circuitCode: 'C2' },
            'users/pubB': { role: 'PUBLICADOR', congregationId: 'congB' },
            'users/loose': { role: 'PUBLICADOR', congregationId: null },
            'cities/cityA': { congregationId: 'congA' },

            // Cartão de um território (ID = território) e cartão de dois
            'shared_lists/terrA': card(['terrA']),
            'territories/terrA': onLoan('terrA'),
            'addresses/addrA': address('terrA'),
            'addresses/addrA/history/h1': { notes: 'x' },
            'shared_list_snapshots/terrA_addrA': snapshot('terrA', 'addrA'),
            'visits/vOther': visit('alguem'),
            'shared_lists/terrB_terrC': card(['terrB', 'terrC']),
            'territories/terrB': onLoan('terrB_terrC'),
            'territories/terrC': onLoan('terrB_terrC'),
            'addresses/addrC': address('terrC'),

            // Mesma congregação, sem link nenhum
            'territories/terrZ': onLoan(),
            'addresses/addrZ': address('terrZ'),
            'visits/vZ': visit('alguem', 'semLink', 'addrZ'),
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, { email: `${uid}@teste.com` }).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const at = (uid: string, path: string) => doc(as(uid), path);
const seed = (path: string, data: object) =>
    env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), path), data);
    });
const addressesOf = (uid: string, territoryId: string) =>
    getDocs(query(collection(as(uid), 'addresses'), where('territoryId', '==', territoryId)));
const link = (uid: string) => updateDoc(at(uid, `users/${uid}`), {
    congregationId: 'congA', circuitCode: 'C1', joinProof: { sharedListId: 'terrA', at: serverTimestamp() },
});

describe('conta nova, sem congregação, pelo link', () => {
    const createAccount = () => setDoc(at('novo', 'users/novo'), { role: 'PUBLICADOR', congregationId: null });

    it('abre o link: cartão, território, endereços e visitas', async () => {
        await assertSucceeds(createAccount());
        const db = as('novo');
        await assertSucceeds(getDoc(doc(db, 'shared_lists/terrA')));
        await assertSucceeds(getDocs(query(collection(db, 'shared_list_snapshots'), where('sharedListId', '==', 'terrA'))));
        await assertSucceeds(getDoc(doc(db, 'territories/terrA')));
        await assertSucceeds(getDoc(doc(db, 'addresses/addrA')));
        expect((await assertSucceeds(addressesOf('novo', 'terrA'))).docs.map(d => d.id)).toEqual(['addrA']);
        await assertSucceeds(getDocs(query(collection(db, 'visits'), where('sharedListId', '==', 'terrA'))));
        await assertSucceeds(getDocs(query(collection(db, 'visits'), where('sharedListId', '==', 'terrA'), where('addressId', '==', 'addrA'))));
    });

    // A sequência de reportVisit (lib/services/visits.ts)
    it('registra a visita e entra na congregação do link', async () => {
        await assertSucceeds(createAccount());
        const db = as('novo');
        await assertSucceeds(getDoc(doc(db, 'addresses/addrA')));
        await assertSucceeds(addDoc(collection(db, 'visits'), visit('novo')));
        await assertSucceeds(link('novo'));
        await assertSucceeds(updateDoc(doc(db, 'addresses/addrA'), {
            visitStatus: 'contacted', lastVisitedBy: 'novo', linkProof: { listId: 'terrA', at: serverTimestamp() },
        }));
        await assertSucceeds(updateDoc(doc(db, 'shared_list_snapshots/terrA_addrA'), { 'data.visitStatus': 'contacted' }));
        expect((await getDoc(doc(db, 'users/novo'))).data()?.congregationId).toBe('congA');
    });

    // A sequência de acceptResponsibility (lib/services/shared_lists.ts)
    it('aceita a responsabilidade: vincula antes e depois lê e assume os territórios', async () => {
        await assertSucceeds(createAccount());
        await assertSucceeds(getDoc(at('novo', 'territories/terrA')));
        await assertSucceeds(link('novo'));
        const db = as('novo');
        const batch = writeBatch(db);
        batch.update(doc(db, 'shared_lists/terrA'), { assignedTo: 'novo', status: 'active' });
        batch.update(doc(db, 'territories/terrA'), { status: 'Emprestado', assignedToUsers: ['novo'], assignedTo: null, activeLinkId: 'terrA' });
        await assertSucceeds(batch.commit());
    });

    it('cartão de vários territórios abre todos eles', async () => {
        await assertSucceeds(getDoc(at('loose', 'territories/terrB')));
        await assertSucceeds(getDoc(at('loose', 'territories/terrC')));
        await assertSucceeds(getDoc(at('loose', 'addresses/addrC')));
        await assertSucceeds(addressesOf('loose', 'terrC'));
    });

    it('vê, edita e exclui a visita do cartão', async () => {
        await assertSucceeds(updateDoc(at('loose', 'visits/vOther'), { status: 'moved' }));
        await assertSucceeds(deleteDoc(at('loose', 'visits/vOther')));
    });

    it('cartão devolvido, dentro das 24h, continua abrindo', async () => {
        // returnMap tira o link do território; o cartão de um território só tem o ID dele
        await seed('shared_lists/terrA', card(['terrA'], { status: 'completed', expiresAt: hours(12) }));
        await seed('territories/terrA', { ...onLoan(), status: 'Disponível' });
        await assertSucceeds(getDoc(at('loose', 'territories/terrA')));
        await assertSucceeds(getDoc(at('loose', 'addresses/addrA')));
        await assertSucceeds(addressesOf('loose', 'terrA'));
    });

    it('território em dois cartões: basta um valer', async () => {
        await seed('shared_lists/velho', card(['terrA'], { expiresAt: hours(-1) }));
        await seed('shared_lists/terrA_terrB', card(['terrA', 'terrB']));
        await seed('territories/terrA', onLoan('terrA_terrB', 'velho'));
        await assertSucceeds(getDoc(at('loose', 'addresses/addrA')));
    });
});

describe('sem link válido nada abre', () => {
    const denied = async (territoryId: string, addressId: string) => {
        await assertFails(getDoc(at('loose', `territories/${territoryId}`)));
        await assertFails(getDoc(at('loose', `addresses/${addressId}`)));
        await assertFails(addressesOf('loose', territoryId));
    };

    it('outro território da mesma congregação, fora do link', async () => {
        await denied('terrZ', 'addrZ');
        await assertFails(getDoc(at('loose', 'visits/vZ')));
    });

    it('não lista territórios, endereços, cidades nem visitas, e não lê cidade nem histórico', async () => {
        const db = as('loose');
        for (const name of ['territories', 'addresses', 'cities', 'visits']) {
            await assertFails(getDocs(collection(db, name)));
        }
        await assertFails(getDocs(query(collection(db, 'addresses'), where('congregationId', '==', 'congA'))));
        await assertFails(getDocs(query(collection(db, 'territories'), where('activeLinkId', '==', 'terrA'))));
        await assertFails(getDoc(doc(db, 'cities/cityA')));
        await assertFails(getDoc(doc(db, 'addresses/addrA/history/h1')));
    });

    it.each([
        ['vencido', { expiresAt: hours(-1) }],
        ['arquivado', { status: 'archived' }],
        ['registro manual', { title: 'Registro Manual' }],
        ['de outra congregação', { congregationId: 'congB' }],
        ['que não contém o território', { items: ['terrB'] }],
    ])('link %s não abre', async (_name, extra) => {
        await seed('shared_lists/terrA', card(['terrA'], extra));
        await denied('terrA', 'addrA');
    });

    it('apontar o território para um cartão que não o contém não abre', async () => {
        await seed('territories/terrZ', onLoan('terrA'));
        await denied('terrZ', 'addrZ');
    });
});

describe('quem não muda', () => {
    it('quem é de outra congregação registra pelo link sem trocar de vínculo', async () => {
        await assertSucceeds(addDoc(collection(as('pubB'), 'visits'), visit('pubB')));
        await assertSucceeds(updateDoc(at('pubB', 'addresses/addrA'), {
            visitStatus: 'contacted', lastVisitedBy: 'pubB', linkProof: { listId: 'terrA', at: serverTimestamp() },
        }));
        await assertFails(link('pubB'));
        expect((await getDoc(at('pubB', 'users/pubB'))).data()?.congregationId).toBe('congB');
    });

    it('anônimo só lê o que já lia: nada de território, endereço ou visita', async () => {
        const db = anon();
        await assertSucceeds(getDocs(query(collection(db, 'shared_list_snapshots'), where('sharedListId', '==', 'terrA'))));
        await assertFails(getDoc(doc(db, 'territories/terrA')));
        await assertFails(getDoc(doc(db, 'addresses/addrA')));
        await assertFails(getDocs(query(collection(db, 'addresses'), where('territoryId', '==', 'terrA'))));
        await assertFails(getDoc(doc(db, 'visits/vOther')));
        await assertFails(addDoc(collection(db, 'visits'), visit('x')));
    });
});
