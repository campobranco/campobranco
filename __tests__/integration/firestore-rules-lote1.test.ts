/**
 * Matriz de permissões, lote 1: leitura com vínculo, convite, visitas, designação e links.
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
    collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, setDoc, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import { buildRules, claims } from './helpers/rules';

jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote1',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const FUTURE = new Date(Date.now() + 86_400_000);
const PAST = new Date(Date.now() - 86_400_000);
const card = (extra: object = {}) => ({
    congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'],
    status: 'active', assignedTo: '', expiresAt: FUTURE, ...extra,
});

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
            'users/elderA': { role: 'ANCIAO', congregationId: 'congA' },
            'users/servantA': { role: 'SERVO', congregationId: 'congA' },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/pubA2': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/linksA': { role: 'PUBLICADOR', congregationId: 'congA', permissions: { links: { create: true } } },
            'users/pubB': { role: 'PUBLICADOR', congregationId: 'congB' },
            'users/servantB': { role: 'SERVO', congregationId: 'congB' },
            'users/loose': { role: 'PUBLICADOR', congregationId: null },
            'users/sc': { role: 'SC', congregationId: null, circuitId: 'C2' },
            'cities/cityA': { congregationId: 'congA' },
            'cities/cityB': { congregationId: 'congB' },
            'territories/terrA': { congregationId: 'congA', status: 'Disponível', assignedToUsers: [], activeLinkIds: ['terrA'], activeLinkId: 'terrA' },
            'territories/terrB': { congregationId: 'congA', status: 'Disponível', assignedToUsers: [], activeLinkIds: [] },
            'addresses/addrA': { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' },
            'addresses/addrOther': { congregationId: 'congA', territoryId: 'terrZ', street: 'Rua 2' },
            'addresses/addrA/history/h1': { notes: 'x' },
            'witnessing_points/wpA': { congregationId: 'congA', activeUsers: [{ uid: 'pubA2', name: 'Outro', timestamp: Date.now() }], status: 'OCCUPIED' },
            'shared_lists/terrA': card(),
            'shared_lists/expired': card({ expiresAt: PAST }),
            'shared_list_snapshots/terrA_addrA': { congregationId: 'congA', sharedListId: 'terrA', itemId: 'addrA', data: { visitStatus: 'none' } },
            'visits/vPubA': { congregationId: 'congA', sharedListId: 'expired', addressId: 'addrA', userId: 'pubA', status: 'contacted' },
            'visits/vLink': { congregationId: 'congA', sharedListId: 'terrA', addressId: 'addrA', userId: 'pubA', status: 'contacted' },
            'system_logs/l1': { message: 'x' },
            'reports/r1': { title: 'x' },
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const anon = () => env.unauthenticatedContext().firestore();
const at = (uid: string, path: string) => doc(as(uid), path);
const seed = (path: string, data: object) =>
    env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), path), data);
    });
const proof = (listId: string) => ({ listId, at: serverTimestamp() });

describe('1. leitura exige vínculo', () => {
    // terrA e addrA estão num link válido (lote 9); o que o link não cobre segue fechado
    it.each(['cities/cityA', 'territories/terrB', 'addresses/addrOther', 'witnessing_points/wpA', 'visits/vPubA', 'addresses/addrA/history/h1'])(
        'sem congregação não lê %s',
        async (path) => {
            await assertFails(getDoc(at('loose', path)));
        });

    it('sem congregação lê o território e o endereço que um link válido abre', async () => {
        await assertSucceeds(getDoc(at('loose', 'territories/terrA')));
        await assertSucceeds(getDoc(at('loose', 'addresses/addrA')));
    });

    it('sem congregação não lista congregações, circuitos nem snapshots de todos', async () => {
        for (const name of ['congregations', 'circuits', 'shared_list_snapshots']) {
            await assertFails(getDocs(collection(as('loose'), name)));
        }
    });

    it('quem tem vínculo lê outra congregação; ADMIN lê tudo', async () => {
        for (const uid of ['pubB', 'admin']) {
            await assertSucceeds(getDoc(at(uid, 'territories/terrA')));
            await assertSucceeds(getDocs(query(collection(as(uid), 'addresses'), where('congregationId', '==', 'congA'))));
            await assertSucceeds(getDocs(collection(as(uid), 'congregations')));
        }
    });

    it('SC sem congregação lê só o próprio circuito', async () => {
        await assertFails(getDoc(at('sc', 'cities/cityA')));
        await assertFails(getDocs(collection(as('sc'), 'congregations')));
        await assertSucceeds(getDoc(at('sc', 'cities/cityB')));
        await assertSucceeds(getDocs(query(collection(as('sc'), 'congregations'), where('circuitCode', '==', 'C2'))));
        await assertSucceeds(getDocs(query(collection(as('sc'), 'circuits'), where('code', '==', 'C2'))));
    });

    it('SC consulta em lote as congregações do circuito (lote de 8)', async () => {
        const ids = Array.from({ length: 8 }, (_, i) => `c2-${i}`);
        for (const id of ids) await seed(`congregations/${id}`, { circuitCode: 'C2' });
        await assertSucceeds(getDocs(query(collection(as('sc'), 'cities'), where('congregationId', 'in', ids))));
    });
});

describe('2. convite', () => {
    const join = (uid: string, congregationId: string, inviteToken?: string) =>
        setDoc(at(uid, `users/${uid}`), {
            congregationId,
            circuitCode: congregationId === 'congA' ? 'C1' : 'C2',
            role: 'PUBLICADOR',
            ...(inviteToken ? { joinProof: { inviteToken, at: serverTimestamp() } } : {}),
        }, { merge: true });

    it('não entra em congregação sem o token dela', async () => {
        await assertFails(join('loose', 'congA'));
        await assertFails(join('loose', 'congB', 'tokA'));
        await assertFails(join('loose', 'congA', 'errado'));
        await assertFails(join('novo', 'congA'));
    });

    it('entra com o token, com perfil novo ou existente', async () => {
        await assertSucceeds(getDoc(doc(anon(), 'invites/tokA')));
        await assertSucceeds(join('loose', 'congA', 'tokA'));
        await assertSucceeds(join('novo', 'congA', 'tokA'));
    });

    it('só a própria congregação lista o token', async () => {
        const list = (uid: string) => getDocs(query(collection(as(uid), 'invites'), where('congregationId', '==', 'congA')));
        await assertSucceeds(list('servantA'));
        await assertFails(list('servantB'));
        await assertFails(list('loose'));
    });

    it('ancião troca o token e não o grava na congregação', async () => {
        const db = as('elderA');
        const batch = writeBatch(db);
        batch.delete(doc(db, 'invites/tokA'));
        batch.set(doc(db, 'invites/tokA2'), { congregationId: 'congA' });
        await assertSucceeds(batch.commit());
        await assertFails(updateDoc(doc(db, 'congregations/congA'), { inviteToken: 'x' }));
        await assertFails(setDoc(at('servantB', 'invites/x'), { congregationId: 'congA' }));
    });

    it('cartão válido vincula; vencido ou de outra congregação não', async () => {
        const byCard = (congregationId: string, sharedListId: string) =>
            updateDoc(at('loose', 'users/loose'), {
                congregationId, circuitCode: congregationId === 'congA' ? 'C1' : 'C2',
                joinProof: { sharedListId, at: serverTimestamp() },
            });
        await assertFails(byCard('congA', 'expired'));
        await assertFails(byCard('congB', 'terrA'));
        await assertSucceeds(byCard('congA', 'terrA'));
    });
});

describe('3. visitas', () => {
    const visit = (userId: string, extra: object = {}) =>
        ({ congregationId: 'congA', sharedListId: 'terrA', addressId: 'addrA', userId, status: 'partial', ...extra });

    it('criar exige link válido ou vínculo, em nome próprio', async () => {
        await assertFails(setDoc(at('pubB', 'visits/n1'), visit('pubB', { sharedListId: 'expired' })));
        await assertFails(setDoc(at('loose', 'visits/n2'), visit('loose', { sharedListId: 'nao-existe' })));
        await assertFails(setDoc(at('pubB', 'visits/n3'), visit('pubA')));
        await assertFails(setDoc(at('pubB', 'visits/n4'), visit('pubB', { congregationId: 'congB' })));
        await assertSucceeds(setDoc(at('pubB', 'visits/n5'), visit('pubB')));
        await assertSucceeds(setDoc(at('loose', 'visits/n6'), visit('loose')));
        // Só o vínculo (link vencido): vale para a congregação do cartão, e para mais ninguém
        await assertSucceeds(setDoc(at('pubA', 'visits/n7'), visit('pubA', { sharedListId: 'expired' })));
        await assertFails(setDoc(at('loose', 'visits/n8'), visit('loose', { sharedListId: 'expired' })));
    });

    it('fora do link, visita alheia não se edita nem exclui', async () => {
        for (const uid of ['pubA2', 'pubB', 'servantB', 'loose']) {
            await assertFails(updateDoc(at(uid, 'visits/vPubA'), { status: 'moved' }));
            await assertFails(deleteDoc(at(uid, 'visits/vPubA')));
        }
    });

    it('autor e quem cuida editam', async () => {
        await assertSucceeds(updateDoc(at('pubA', 'visits/vPubA'), { status: 'moved' }));
        await assertSucceeds(deleteDoc(at('servantA', 'visits/vPubA')));
    });

    it('quem trabalha no link vê, edita e exclui visita de outra pessoa, sem trocar o autor', async () => {
        const db = as('loose');
        await assertSucceeds(getDocs(query(collection(db, 'visits'), where('sharedListId', '==', 'terrA'), where('addressId', '==', 'addrA'))));
        await assertFails(updateDoc(doc(db, 'visits/vLink'), { userId: 'loose' }));
        await assertSucceeds(updateDoc(doc(db, 'visits/vLink'), { status: 'moved' }));
        await assertSucceeds(deleteDoc(doc(db, 'visits/vLink')));
    });
});

describe('4. campos de visita do endereço e histórico', () => {
    const report = { visitStatus: 'contacted', lastVisitedAt: 'agora', notes: 'ok' };

    it('logado fora do link não altera', async () => {
        for (const uid of ['pubA2', 'pubB', 'loose']) {
            await assertFails(updateDoc(at(uid, 'addresses/addrA'), { ...report, lastVisitedBy: uid }));
            await assertFails(updateDoc(at(uid, 'addresses/addrA'), { tagsSnapshot: ['x'] }));
            await assertFails(setDoc(at(uid, 'addresses/addrA/history/h2'), { notes: 'y' }));
        }
    });

    it('link vencido, endereço de fora do cartão ou prova antiga não valem', async () => {
        await assertFails(updateDoc(at('pubB', 'addresses/addrA'), { ...report, linkProof: proof('expired') }));
        await assertFails(updateDoc(at('pubB', 'addresses/addrOther'), { ...report, linkProof: proof('terrA') }));
        await seed('addresses/addrA', { congregationId: 'congA', territoryId: 'terrA', linkProof: { listId: 'terrA', at: PAST } });
        await assertFails(updateDoc(at('pubB', 'addresses/addrA'), report));
    });

    it('quem trabalha no link registra, inclusive "não visitar", e só em nome próprio', async () => {
        await assertFails(updateDoc(at('loose', 'addresses/addrA'), { lastVisitedBy: 'pubA', linkProof: proof('terrA') }));
        await assertSucceeds(updateDoc(at('loose', 'addresses/addrA'), {
            ...report, visitStatus: 'doNotVisit', lastVisitedBy: 'loose', linkProof: proof('terrA'),
        }));
    });

    it('quem cuida altera e grava histórico', async () => {
        await assertSucceeds(updateDoc(at('servantA', 'addresses/addrA'), report));
        await assertSucceeds(setDoc(at('servantA', 'addresses/addrA/history/h2'), { notes: 'y' }));
    });
});

describe('5. designação', () => {
    const takeSelf = (uid: string) => ({ status: 'Emprestado', assignedToUsers: [uid], assignedTo: null, activeLinkId: 'terrA' });
    const accept = (uid: string) => {
        const db = as(uid);
        const batch = writeBatch(db);
        batch.update(doc(db, 'shared_lists/terrA'), { assignedTo: uid, status: 'active' });
        batch.update(doc(db, 'territories/terrA'), takeSelf(uid));
        return batch.commit();
    };

    it('ninguém se coloca sozinho como designado', async () => {
        for (const uid of ['pubA', 'pubB', 'loose']) {
            await assertFails(updateDoc(at(uid, 'territories/terrA'), takeSelf(uid)));
        }
    });

    it('não aceita o cartão direto no banco sem vínculo', async () => {
        await assertFails(accept('loose'));
        await assertFails(updateDoc(at('loose', 'shared_lists/terrA'), { assignedTo: 'loose', status: 'active' }));
    });

    it('quem é de outra congregação aceita o cartão aberto ajudando, sem trocar de vínculo', async () => {
        await assertSucceeds(accept('pubB'));
        await assertSucceeds(updateDoc(at('pubB', 'territories/terrA'), { status: 'Disponível', assignedToUsers: [] }));
        await assertFails(updateDoc(at('pubB', 'users/pubB'), {
            congregationId: 'congA', circuitCode: 'C1',
            joinProof: { sharedListId: 'terrA', at: serverTimestamp() },
        }));
    });

    it('quem é da congregação aceita o cartão e depois se retira', async () => {
        await assertSucceeds(accept('pubA'));
        await assertSucceeds(updateDoc(at('pubA', 'territories/terrA'), { status: 'Disponível', assignedToUsers: [] }));
    });

    it('responsável não tira os outros; quem cuida designa', async () => {
        await seed('territories/terrA', { congregationId: 'congA', assignedToUsers: ['pubA', 'pubA2'] });
        await assertFails(updateDoc(at('pubA', 'territories/terrA'), { assignedToUsers: [] }));
        await assertSucceeds(updateDoc(at('servantA', 'territories/terrA'), { assignedToUsers: ['pubB'] }));
    });
});

describe('6. gerar link e escrever no cartão', () => {
    const create = (uid: string, id: string, congregationId = 'congA') =>
        setDoc(at(uid, `shared_lists/${id}`), card({ congregationId }));

    it('publicador comum não cria cartão, nem de outra congregação o servo', async () => {
        await assertFails(create('pubA', 'n1'));
        await assertFails(create('loose', 'n2'));
        await assertFails(create('servantB', 'n3'));
    });

    it('quem cuida ou tem a permissão de gerar link cria, com o snapshot', async () => {
        await assertSucceeds(create('servantA', 'n1'));
        const db = as('linksA');
        const batch = writeBatch(db);
        batch.set(doc(db, 'shared_lists/n2'), card());
        batch.set(doc(db, 'shared_list_snapshots/n2_addrA'), { congregationId: 'congA', sharedListId: 'n2', itemId: 'addrA', data: {} });
        await assertSucceeds(batch.commit());
    });

    it('snapshot: ninguém de fora cria; alterar exige link válido ou cuidar', async () => {
        const snap = { congregationId: 'congB', sharedListId: 'terrA', itemId: 'x', data: {} };
        await assertFails(setDoc(at('servantB', 'shared_list_snapshots/x'), snap));
        await assertFails(setDoc(at('pubA', 'shared_list_snapshots/y'), { ...snap, congregationId: 'congA' }));
        await assertSucceeds(updateDoc(at('loose', 'shared_list_snapshots/terrA_addrA'), { 'data.visitStatus': 'contacted' }));
        await assertFails(updateDoc(at('pubA', 'shared_list_snapshots/terrA_addrA'), { 'data.street': 'Outra' }));
        await seed('shared_lists/terrA', card({ expiresAt: PAST }));
        await assertFails(updateDoc(at('loose', 'shared_list_snapshots/terrA_addrA'), { 'data.visitStatus': 'moved' }));
    });
});

describe('7. logs e relatórios', () => {
    it('system_logs só o ADMIN lê', async () => {
        await assertFails(getDoc(at('servantA', 'system_logs/l1')));
        await assertSucceeds(getDoc(at('admin', 'system_logs/l1')));
    });

    it('reports/{id} não é público', async () => {
        await assertFails(getDoc(doc(anon(), 'reports/r1')));
        await assertFails(getDoc(at('pubA', 'reports/r1')));
        await assertSucceeds(getDoc(at('admin', 'reports/r1')));
    });
});

describe('8. testemunho público e link anônimo', () => {
    const other = () => getDoc(at('admin', 'witnessing_points/wpA')).then(s => s.data()!.activeUsers[0]);
    const me = { uid: 'pubA', name: 'Eu', timestamp: 1 };

    it('publicador faz check-in e check-out só de si', async () => {
        const stays = await other();
        await assertSucceeds(updateDoc(at('pubA', 'witnessing_points/wpA'), { activeUsers: [stays, { ...me, timestamp: Date.now() }], status: 'OCCUPIED' }));
        await assertSucceeds(updateDoc(at('pubA', 'witnessing_points/wpA'), { activeUsers: [stays], status: 'OCCUPIED' }));
    });

    it('publicador não remove nem inclui outra pessoa', async () => {
        const stays = await other();
        await assertFails(updateDoc(at('pubA', 'witnessing_points/wpA'), { activeUsers: [], status: 'AVAILABLE' }));
        await assertFails(updateDoc(at('pubA', 'witnessing_points/wpA'), { activeUsers: [stays, { uid: 'x', name: 'X' }] }));
        await assertFails(updateDoc(at('pubA', 'witnessing_points/wpA'), { activeUsers: [stays, stays] }));
    });

    it('check-in vencido sai da lista', async () => {
        await seed('witnessing_points/wpA', { congregationId: 'congA', activeUsers: [{ uid: 'pubA2', name: 'Outro', timestamp: 1 }] });
        await assertSucceeds(updateDoc(at('pubA', 'witnessing_points/wpA'), { activeUsers: [], status: 'AVAILABLE' }));
    });

    it('anônimo segue vendo o link, sem histórico nem registro', async () => {
        const db = anon();
        await assertSucceeds(getDoc(doc(db, 'shared_lists/terrA')));
        await assertSucceeds(getDoc(doc(db, 'congregations/congA')));
        await assertSucceeds(getDocs(query(collection(db, 'shared_list_snapshots'), where('sharedListId', '==', 'terrA'))));
        await assertFails(getDoc(doc(db, 'visits/vLink')));
        await assertFails(setDoc(doc(db, 'visits/n'), { congregationId: 'congA', sharedListId: 'terrA' }));
    });
});
