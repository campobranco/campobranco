/**
 * Quem cuida dos territórios cuida de fato, sem erro de permissão: o SC nas
 * congregações do próprio circuito (mesmo sem congregação no perfil ou com outra
 * do circuito), e na congregação dona o ancião, o servo de territórios e o
 * publicador com a permissão granular de mapas. Excluir cartão era o caso
 * relatado; as ações irmãs (editar/arquivar cartão, registro manual, cidades,
 * territórios, endereços, testemunho público, pontos de referência, fechar ano
 * de serviço, visita sem link) tinham o mesmo desencontro perfil x circuito.
 * SC de outro circuito, publicador sem permissão e granular de outra
 * congregação continuam negados.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/sc-territory-care"
 */
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { deleteSharedList } from '@/lib/services/shared_lists';
import { buildRules, claims } from './helpers/rules';

let mockDb: any;
jest.mock('@/lib/firebase', () => ({
    get db() { return mockDb; },
    auth: {},
}));
jest.mock('@/lib/services/audit_logs', () => ({ logActivity: jest.fn() }));
jest.setTimeout(30000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-sc-care',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

// congA e congB são do circuito LS-04; congFora, de outro. Tudo que se mexe é de congA.
async function seed() {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/congA': { name: 'A', circuitCode: 'LS-04' },
            'congregations/congB': { name: 'B', circuitCode: 'LS-04' },
            'congregations/congFora': { name: 'Fora', circuitCode: 'SP-56' },
            'users/scSemCong': { role: 'SC', circuitId: 'LS-04' },
            'users/scOutraCong': { role: 'SC', circuitId: 'LS-04', congregationId: 'congB' },
            'users/scOutroCircuito': { role: 'SC', circuitId: 'SP-56', congregationId: 'congFora' },
            // SC com a congregação do perfil (congA) fora do circuito dele, e SC sem circuito
            'users/scCongFora': { role: 'SC', circuitId: 'SP-56', congregationId: 'congA' },
            'users/scSemCircuito': { role: 'SC', congregationId: 'congA' },
            'users/anciaoA': { role: 'ANCIAO', congregationId: 'congA' },
            'users/servoA': { role: 'SERVO', congregationId: 'congA' },
            'users/mapsA': {
                role: 'PUBLICADOR', congregationId: 'congA',
                permissions: { maps: { view: true, create: true, edit: true, delete: true } },
            },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/mapsB': {
                role: 'PUBLICADOR', congregationId: 'congB',
                permissions: { maps: { view: true, create: true, edit: true, delete: true } },
            },
            'cities/cityA': { congregationId: 'congA', name: 'Cidade', stats: {} },
            'territories/terrA': {
                congregationId: 'congA', cityId: 'cityA', name: '1', status: 'Emprestado',
                assignedTo: 'pubA', assignedToUsers: ['pubA'], activeLinkIds: ['cardA'], activeLinkId: 'cardA',
            },
            'territories/terrLivre': {
                congregationId: 'congA', cityId: 'cityA', name: '2', status: 'Disponível',
                assignedTo: null, assignedToUsers: [], activeLinkIds: [], activeLinkId: null,
            },
            'addresses/addrA': { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' },
            'shared_lists/cardA': {
                congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'],
                status: 'active', assignedTo: 'pubA', assignedName: 'Ana', version: 1,
                createdAt: Timestamp.fromMillis(Date.now() - 86_400_000), expiresAt: null,
            },
            'shared_lists/manualA': {
                congregationId: 'congA', title: 'Registro Manual', type: 'territory', items: ['terrLivre'],
                status: 'completed', assignedTo: 'pubA', assignedName: 'Ana',
                createdAt: Timestamp.fromMillis(Date.now() - 86_400_000), expiresAt: null,
            },
            'shared_lists/arquivadoA': {
                congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrLivre'],
                status: 'archived', assignedTo: 'pubA', assignedName: 'Ana',
                createdAt: Timestamp.fromMillis(Date.now() - 86_400_000), expiresAt: null,
            },
            'shared_list_snapshots/cardA_addrA': {
                sharedListId: 'cardA', congregationId: 'congA', itemId: 'addrA', type: 'address',
                data: { street: 'Rua 1', visitStatus: 'none' },
            },
            'witnessing_points/pointA': { congregationId: 'congA', name: 'Praça', activeUsers: [], status: 'active' },
            'reference_points/refA': { congregationId: 'congA', cityId: 'cityA', name: 'Ref' },
            'visits/visitA': {
                congregationId: 'congA', territoryId: 'terrA', addressId: 'addrA',
                userId: 'pubA', status: 'contacted', createdAt: Timestamp.now(),
            },
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
}

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const read = async (path: string) => {
    let data: any;
    await env.withSecurityRulesDisabled(async (ctx) => {
        data = (await getDoc(doc(ctx.firestore(), path))).data();
    });
    return data;
};

// Cuidam dos territórios de congA por privilégio; o granular de mapas, pela permissão
const CARETAKERS = ['scSemCong', 'scOutraCong', 'anciaoA', 'servoA'];
const DENIED = ['scOutroCircuito', 'pubA', 'mapsB'];

describe('excluir cartão (serviço real do app)', () => {
    it.each([...CARETAKERS, 'mapsA'])('%s exclui o cartão de congA e desfaz a designação', async (uid) => {
        await seed();
        mockDb = as(uid);
        expect(await deleteSharedList('cardA')).toMatchObject({ success: true });
        expect(await read('shared_lists/cardA')).toBeUndefined();
        expect(await read('territories/terrA')).toMatchObject({
            status: 'Disponível', activeLinkIds: [], activeLinkId: null, assignedTo: null,
        });
    });

    it.each(DENIED)('%s não exclui e o cartão fica', async (uid) => {
        await seed();
        mockDb = as(uid);
        expect((await deleteSharedList('cardA')).success).toBe(false);
        await assertFails(deleteDoc(doc(as(uid), 'shared_lists/cardA')));
        expect(await read('shared_lists/cardA')).toMatchObject({ status: 'active' });
    });

    it.each([...CARETAKERS, 'mapsA'])('%s exclui registro manual', async (uid) => {
        await seed();
        await assertSucceeds(deleteDoc(doc(as(uid), 'shared_lists/manualA')));
    });

    it.each(DENIED)('%s não exclui registro manual', async (uid) => {
        await seed();
        await assertFails(deleteDoc(doc(as(uid), 'shared_lists/manualA')));
    });

    it.each([...CARETAKERS, 'mapsA', ...DENIED])('%s não exclui cartão arquivado (S-13)', async (uid) => {
        await seed();
        await assertFails(deleteDoc(doc(as(uid), 'shared_lists/arquivadoA')));
    });
});

describe('SC fora do escopo não cuida', () => {
    it.each(['scCongFora', 'scSemCircuito'])('%s não exclui cartão nem cria cidade em congA', async (uid) => {
        await seed();
        await assertFails(deleteDoc(doc(as(uid), 'shared_lists/cardA')));
        await assertFails(setDoc(doc(as(uid), 'cities/cityNova'), { congregationId: 'congA', name: 'Nova', stats: {} }));
        await assertFails(updateDoc(doc(as(uid), 'shared_lists/cardA'), {
            assignedTo: null, assignedName: null, updatedAt: serverTimestamp(),
        }));
    });
});

describe('editar cartão e registro manual', () => {
    it.each(CARETAKERS)('%s remove o responsável do cartão ativo', async (uid) => {
        await seed();
        await assertSucceeds(updateDoc(doc(as(uid), 'shared_lists/cardA'), {
            assignedTo: null, assignedName: null, updatedAt: serverTimestamp(),
        }));
    });

    // pubA é o responsável: ele mesmo se remove, como já era
    it.each(['scOutroCircuito', 'mapsB', 'mapsA'])('%s não remove o responsável', async (uid) => {
        await seed();
        await assertFails(updateDoc(doc(as(uid), 'shared_lists/cardA'), {
            assignedTo: null, assignedName: null, updatedAt: serverTimestamp(),
        }));
    });

    it('o próprio responsável continua se removendo', async () => {
        await seed();
        await assertSucceeds(updateDoc(doc(as('pubA'), 'shared_lists/cardA'), {
            assignedTo: null, assignedName: null, updatedAt: serverTimestamp(),
        }));
    });

    it.each(CARETAKERS)('%s devolve/arquiva o cartão (status)', async (uid) => {
        await seed();
        await assertSucceeds(updateDoc(doc(as(uid), 'shared_lists/cardA'), {
            status: 'completed', returnedAt: serverTimestamp(), updatedAt: serverTimestamp(),
        }));
    });

    it.each(DENIED)('%s não devolve/arquiva o cartão', async (uid) => {
        await seed();
        await assertFails(updateDoc(doc(as(uid), 'shared_lists/cardA'), {
            status: 'completed', returnedAt: serverTimestamp(), updatedAt: serverTimestamp(),
        }));
    });

    it.each(CARETAKERS)('%s cria registro manual', async (uid) => {
        await seed();
        await assertSucceeds(setDoc(doc(as(uid), 'shared_lists/manualNovo'), {
            congregationId: 'congA', title: 'Registro Manual', type: 'territory', items: ['terrLivre'],
            status: 'completed', assignedTo: 'pubA', assignedName: 'Ana', createdAt: serverTimestamp(),
        }));
    });

    it.each([...DENIED, 'mapsA'])('%s não cria registro manual', async (uid) => {
        await seed();
        await assertFails(setDoc(doc(as(uid), 'shared_lists/manualNovo'), {
            congregationId: 'congA', title: 'Registro Manual', type: 'territory', items: ['terrLivre'],
            status: 'completed', assignedTo: 'pubA', assignedName: 'Ana', createdAt: serverTimestamp(),
        }));
    });
});

describe('cidades, territórios e endereços', () => {
    it.each([...CARETAKERS, 'mapsA'])('%s cria, edita e exclui cidade', async (uid) => {
        await seed();
        const db = as(uid);
        await assertSucceeds(setDoc(doc(db, 'cities/cityNova'), { congregationId: 'congA', name: 'Nova', stats: {} }));
        await assertSucceeds(updateDoc(doc(db, 'cities/cityA'), { name: 'Cidade 2' }));
        await assertSucceeds(deleteDoc(doc(db, 'cities/cityNova')));
    });

    it.each(DENIED)('%s não cria, edita nem exclui cidade', async (uid) => {
        await seed();
        const db = as(uid);
        await assertFails(setDoc(doc(db, 'cities/cityNova'), { congregationId: 'congA', name: 'Nova', stats: {} }));
        await assertFails(updateDoc(doc(db, 'cities/cityA'), { name: 'Cidade 2' }));
        await assertFails(deleteDoc(doc(db, 'cities/cityA')));
    });

    it.each([...CARETAKERS, 'mapsA'])('%s cria, edita e exclui território', async (uid) => {
        await seed();
        const db = as(uid);
        await assertSucceeds(setDoc(doc(db, 'territories/terrNovo'), {
            congregationId: 'congA', cityId: 'cityA', name: '3', status: 'Disponível',
            assignedToUsers: [], activeLinkIds: [],
        }));
        await assertSucceeds(updateDoc(doc(db, 'territories/terrA'), { name: '1A' }));
        await assertSucceeds(deleteDoc(doc(db, 'territories/terrLivre')));
    });

    it.each(DENIED)('%s não cria nem exclui território', async (uid) => {
        await seed();
        const db = as(uid);
        await assertFails(setDoc(doc(db, 'territories/terrNovo'), {
            congregationId: 'congA', cityId: 'cityA', name: '3', status: 'Disponível',
            assignedToUsers: [], activeLinkIds: [],
        }));
        await assertFails(deleteDoc(doc(db, 'territories/terrLivre')));
    });

    it.each([...CARETAKERS, 'mapsA'])('%s cria, edita e exclui endereço', async (uid) => {
        await seed();
        const db = as(uid);
        await assertSucceeds(setDoc(doc(db, 'addresses/addrNovo'), {
            congregationId: 'congA', territoryId: 'terrA', street: 'Rua 2',
        }));
        await assertSucceeds(updateDoc(doc(db, 'addresses/addrA'), { street: 'Rua 1A' }));
        await assertSucceeds(deleteDoc(doc(db, 'addresses/addrNovo')));
    });

    it.each(DENIED)('%s não cria nem exclui endereço', async (uid) => {
        await seed();
        const db = as(uid);
        await assertFails(setDoc(doc(db, 'addresses/addrNovo'), {
            congregationId: 'congA', territoryId: 'terrA', street: 'Rua 2',
        }));
        await assertFails(deleteDoc(doc(db, 'addresses/addrA')));
    });
});

describe('testemunho público, referência e ano de serviço', () => {
    it.each(CARETAKERS)('%s cria, edita e exclui ponto de testemunho', async (uid) => {
        await seed();
        const db = as(uid);
        await assertSucceeds(setDoc(doc(db, 'witnessing_points/pointNovo'), {
            congregationId: 'congA', name: 'Novo', activeUsers: [], status: 'active',
        }));
        await assertSucceeds(updateDoc(doc(db, 'witnessing_points/pointA'), { name: 'Praça 2' }));
        await assertSucceeds(deleteDoc(doc(db, 'witnessing_points/pointNovo')));
    });

    it.each(['scOutroCircuito', 'mapsB'])('%s não gerencia ponto de testemunho', async (uid) => {
        await seed();
        const db = as(uid);
        await assertFails(setDoc(doc(db, 'witnessing_points/pointNovo'), {
            congregationId: 'congA', name: 'Novo', activeUsers: [], status: 'active',
        }));
        await assertFails(updateDoc(doc(db, 'witnessing_points/pointA'), { name: 'Praça 2' }));
        await assertFails(deleteDoc(doc(db, 'witnessing_points/pointA')));
    });

    it('publicador continua fazendo check-in no ponto da própria congregação', async () => {
        await seed();
        await assertSucceeds(updateDoc(doc(as('pubA'), 'witnessing_points/pointA'), {
            activeUsers: [{ uid: 'pubA', timestamp: Date.now() }],
            status: 'active', updatedAt: serverTimestamp(),
        }));
    });

    it.each([...CARETAKERS, 'mapsA'])('%s cria, edita e exclui ponto de referência', async (uid) => {
        await seed();
        const db = as(uid);
        await assertSucceeds(setDoc(doc(db, 'reference_points/refNovo'), {
            congregationId: 'congA', cityId: 'cityA', name: 'Novo',
        }));
        await assertSucceeds(updateDoc(doc(db, 'reference_points/refA'), { name: 'Ref 2' }));
        await assertSucceeds(deleteDoc(doc(db, 'reference_points/refNovo')));
    });

    it.each(DENIED)('%s não cria nem edita ponto de referência', async (uid) => {
        await seed();
        const db = as(uid);
        await assertFails(setDoc(doc(db, 'reference_points/refNovo'), {
            congregationId: 'congA', cityId: 'cityA', name: 'Novo',
        }));
        await assertFails(updateDoc(doc(db, 'reference_points/refA'), { name: 'Ref 2' }));
    });

    it.each(CARETAKERS)('%s fecha e reabre o ano de serviço', async (uid) => {
        await seed();
        const db = as(uid);
        await assertSucceeds(setDoc(doc(db, 'closed_service_years/congA_2026'), {
            congregationId: 'congA', serviceYear: 2026, closedAt: serverTimestamp(),
        }));
        await assertSucceeds(updateDoc(doc(db, 'closed_service_years/congA_2026'), { note: 'ok' }));
    });

    it.each([...DENIED, 'mapsA'])('%s não fecha o ano de serviço', async (uid) => {
        await seed();
        await assertFails(setDoc(doc(as(uid), 'closed_service_years/congA_2026'), {
            congregationId: 'congA', serviceYear: 2026, closedAt: serverTimestamp(),
        }));
    });
});

describe('visitas', () => {
    it.each([...CARETAKERS, 'pubA'])('%s registra visita sem link na congregação', async (uid) => {
        await seed();
        await assertSucceeds(setDoc(doc(as(uid), 'visits/visitNova'), {
            congregationId: 'congA', territoryId: 'terrA', addressId: 'addrA',
            userId: uid, status: 'contacted', createdAt: serverTimestamp(),
        }));
    });

    it.each(['scOutroCircuito', 'mapsB'])('%s não registra visita sem link', async (uid) => {
        await seed();
        await assertFails(setDoc(doc(as(uid), 'visits/visitNova'), {
            congregationId: 'congA', territoryId: 'terrA', addressId: 'addrA',
            userId: uid, status: 'contacted', createdAt: serverTimestamp(),
        }));
    });

    // Antes de excluir o endereço, quem o exclui grava o texto nas visitas
    it.each([...CARETAKERS, 'mapsA'])('%s grava o endereço que falta na visita', async (uid) => {
        await seed();
        await assertSucceeds(updateDoc(doc(as(uid), 'visits/visitA'), { addressText: 'Rua 1' }));
    });

    // pubA é o autor da visita e já podia editá-la; negado é quem é de fora
    it.each(['scOutroCircuito', 'mapsB'])('%s não grava o endereço na visita', async (uid) => {
        await seed();
        await assertFails(updateDoc(doc(as(uid), 'visits/visitA'), { addressText: 'Rua 1' }));
    });
});
