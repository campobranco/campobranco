/**
 * Matriz de permissões, lote 6: excluir a própria conta sem quebrar os registros da
 * congregação. Roda o serviço real do app sob as regras.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/delete-account-lote6"
 */
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
    RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
    collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc,
    writeBatch,
} from 'firebase/firestore';
import { deleteOwnAccount, isAccountBeingDeleted } from '@/lib/services/account';
import { processSharedListAction } from '@/lib/services/shared_lists';
import { withoutReleasedOpenCards } from '@/lib/utils/releasedCards';
import { buildRules, claims, MASTER_EMAIL } from './helpers/rules';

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
        projectId: 'demo-rules-lote6',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const hours = (n: number) => Timestamp.fromMillis(Date.now() + n * 3_600_000);
const CREATED = hours(-48);
const card = (assignedTo: string, extra: object = {}) => ({
    congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'],
    status: 'active', assignedTo, assignedName: 'Ana Silva', createdAt: CREATED,
    expiresAt: hours(7 * 24), ...extra,
});

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'circuits/C1': { code: 'C1', overseerId: 'sc', overseerName: 'Saulo', overseerEmail: 'sc@teste.com' },
            'congregations/congA': { name: 'A', circuitCode: 'C1' },
            'congregations/congB': { name: 'B', circuitCode: 'C1' },
            'users/admin': { role: 'ADMIN', congregationId: null },
            'users/sc': { role: 'SC', congregationId: null, circuitId: 'C1', name: 'Saulo' },
            'users/elderA': { role: 'ANCIAO', congregationId: 'congA', name: 'Elias' },
            'users/servantA': { role: 'SERVO', congregationId: 'congA' },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA', name: 'Ana Silva' },
            'users/pubA2': { role: 'PUBLICADOR', congregationId: 'congA', name: 'Bia' },
            'users/pubB': { role: 'PUBLICADOR', congregationId: 'congB', name: 'Beto' },
            'users/loose': { role: 'PUBLICADOR', congregationId: null, name: 'Lia' },
            'territories/terrA': {
                congregationId: 'congA', status: 'Emprestado', activeLinkIds: ['active'],
                activeLinkId: 'active', assignedToUsers: ['pubA'],
            },
            'shared_lists/active': card('pubA'),
            'shared_lists/done': card('pubA', { status: 'completed', returnedAt: hours(-24), assignedName: '' }),
            'shared_lists/manual': card('pubA', { title: 'Registro Manual', assignedName: null }),
            'shared_lists/otherCong': card('pubA', {
                congregationId: 'congB', status: 'completed', assignedName: null,
            }),
            'shared_lists/bia': card('pubA2', { items: [], assignedName: 'Bia' }),
            'closed_service_years/congA_2025': {
                congregationId: 'congA', closedByName: 'Ana Silva',
                s13Snapshot: { rows: [{ territoryId: 'terrA', assignments: [{ publisherName: 'Ana Silva' }] }] },
            },
            'visits/named': { congregationId: 'congA', userId: 'pubA', sharedListId: 'done', publisherName: 'Aninha', status: 'contacted' },
            'visits/unnamed': { congregationId: 'congA', userId: 'pubA', sharedListId: 'done', status: 'absent' },
            'witnessing_points/p1': {
                congregationId: 'congA', status: 'OCCUPIED',
                activeUsers: [{ uid: 'pubA', name: 'Ana', timestamp: Date.now() }],
            },
        };
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();
const at = (uid: string, path: string) => doc(as(uid), path);

const read = async (path: string) => {
    let data: any;
    await env.withSecurityRulesDisabled(async (ctx) => {
        data = (await getDoc(doc(ctx.firestore(), path))).data();
    });
    return data;
};
const allLists = async () => {
    let lists: any[] = [];
    await env.withSecurityRulesDisabled(async (ctx) => {
        lists = (await getDocs(collection(ctx.firestore(), 'shared_lists'))).docs.map(d => ({ id: d.id, ...d.data() }));
    });
    return lists;
};

const deleteAs = async (uid: string, deleteLogin = jest.fn(async () => {})) => {
    mockDb = as(uid);
    await deleteOwnAccount({ uid, email: `${uid}@teste.com`, displayName: null }, deleteLogin);
    return deleteLogin;
};

describe('1. a própria pessoa exclui a conta, sozinha', () => {
    it.each(['pubA', 'pubA2', 'servantA', 'elderA', 'sc', 'loose'])('%s exclui a própria conta', async (uid) => {
        const deleteLogin = await deleteAs(uid);
        expect(await read(`users/${uid}`)).toBeUndefined();
        expect(deleteLogin).toHaveBeenCalledTimes(1);
    });

    it('quem perdeu o vínculo ainda tem cartão ativo e exclui mesmo assim', async () => {
        await env.withSecurityRulesDisabled(async (ctx) => {
            await updateDoc(doc(ctx.firestore(), 'users/pubA'), { congregationId: null });
        });
        await deleteAs('pubA');
        expect(await read('users/pubA')).toBeUndefined();
        expect(await read('shared_lists/active')).toMatchObject({ assignedTo: null, assignedName: null });
    });

    it('a marca impede recriar o perfil; falha no login desfaz a marca', async () => {
        await deleteAs('loose');
        expect(isAccountBeingDeleted('loose')).toBe(true);

        const failing = jest.fn(async () => { throw new Error('auth/requires-recent-login'); });
        await expect(deleteAs('servantA', failing)).rejects.toThrow('requires-recent-login');
        expect(isAccountBeingDeleted('servantA')).toBe(false);
    });
});

describe('o ADMIN master não exclui a própria conta', () => {
    it('as regras recusam', async () => {
        await assertFails(deleteDoc(at('admin', 'users/admin')));
        expect(await read('users/admin')).toBeDefined();
    });

    it('o serviço recusa antes de mexer em qualquer registro', async () => {
        process.env.NEXT_PUBLIC_MASTER_EMAIL = MASTER_EMAIL;
        await env.withSecurityRulesDisabled(async (ctx) => {
            await setDoc(doc(ctx.firestore(), 'shared_lists/ofMaster'), card('admin'));
        });
        const deleteLogin = jest.fn(async () => {});
        mockDb = as('admin');
        try {
            await expect(deleteOwnAccount({ uid: 'admin', email: MASTER_EMAIL }, deleteLogin))
                .rejects.toThrow('administrador master');
        } finally {
            delete process.env.NEXT_PUBLIC_MASTER_EMAIL;
        }
        expect(deleteLogin).not.toHaveBeenCalled();
        expect(await read('shared_lists/ofMaster')).toMatchObject({ assignedTo: 'admin' });
    });
});

describe('2. os registros continuam com o nome', () => {
    beforeEach(() => deleteAs('pubA'));

    it('designações encerradas, manuais e de outra congregação ficam com nome', async () => {
        expect(await read('shared_lists/done')).toMatchObject({ assignedName: 'Ana Silva', status: 'completed' });
        expect(await read('shared_lists/manual')).toMatchObject({ assignedName: 'Ana Silva', status: 'active' });
        expect(await read('shared_lists/otherCong')).toMatchObject({ assignedName: 'Ana Silva' });
    });

    it('a designação do cartão liberado fica registrada, sem conclusão e sem valer como link', async () => {
        const records = (await allLists()).filter(l => l.releasedFrom === 'active');
        expect(records).toHaveLength(1);
        expect(records[0]).toMatchObject({
            assignedName: 'Ana Silva', assignedTo: null, status: 'expired',
            congregationId: 'congA', items: ['terrA'],
        });
        expect(records[0].createdAt.isEqual(CREATED)).toBe(true);
        expect(records[0].returnedAt).toBeUndefined();
        expect(records[0].expiresAt.toMillis()).toBeLessThanOrEqual(Date.now());
    });

    it('na S-13 nenhuma linha do território fica sem nome', async () => {
        const rows = withoutReleasedOpenCards(await allLists()).filter(l => l.items.includes('terrA'));
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.filter(l => !l.assignedName)).toEqual([]);
    });

    it('ano de serviço fechado intacto e visitas com nome', async () => {
        const closed = await read('closed_service_years/congA_2025');
        expect(closed.closedByName).toBe('Ana Silva');
        expect(closed.s13Snapshot.rows[0].assignments[0].publisherName).toBe('Ana Silva');
        expect(await read('visits/named')).toMatchObject({ publisherName: 'Aninha', userId: 'pubA' });
        expect(await read('visits/unnamed')).toMatchObject({ publisherName: 'Ana Silva', userName: 'Ana Silva' });
    });

    it('sai do check-in do testemunho público', async () => {
        expect(await read('witnessing_points/p1')).toMatchObject({ activeUsers: [], status: 'AVAILABLE' });
    });
});

it('2. o SC sai do circuito sem deixar ponteiro para o perfil apagado', async () => {
    await deleteAs('sc');
    expect(await read('circuits/C1')).toMatchObject({ overseerId: null, overseerName: null, overseerEmail: null });
});

describe('3. cartão ativo liberado', () => {
    beforeEach(() => deleteAs('pubA'));

    it('fica sem responsável, no mesmo link, e o território sai da lista da pessoa', async () => {
        expect(await read('shared_lists/active')).toMatchObject({ status: 'active', assignedTo: null, assignedName: null });
        expect(await read('territories/terrA')).toMatchObject({ assignedToUsers: [], activeLinkIds: ['active'] });
        expect(await read('shared_lists/bia')).toMatchObject({ assignedTo: 'pubA2' });
    });

    it('outra pessoa pega, e as visitas já registradas continuam', async () => {
        mockDb = as('pubA2');
        const result = await processSharedListAction('active', 'acceptResponsibility', {
            userId: 'pubA2', userName: 'Bia', userCongregationId: 'congA',
        });
        expect(result).toMatchObject({ success: true });
        expect(await read('shared_lists/active')).toMatchObject({ assignedTo: 'pubA2', assignedName: 'Bia' });
        expect(await read('visits/named')).toBeDefined();
        expect(await read('visits/unnamed')).toBeDefined();
    });
});

describe('o registro de saída não é porta para escrever o que quiser', () => {
    const record = (extra: object = {}) => ({
        congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'], createdAt: CREATED,
        releasedFrom: 'active', assignedTo: null, assignedName: 'Ana Silva', status: 'expired',
        expiresAt: serverTimestamp(), updatedAt: serverTimestamp(), ...extra,
    });
    const release = (uid: string, data: object, id = 'active__left_x', releases = true) => {
        const db = as(uid);
        const batch = writeBatch(db);
        batch.set(doc(db, `shared_lists/${id}`), data);
        if (releases) {
            batch.update(doc(db, 'shared_lists/active'), {
                assignedTo: null, assignedName: null, updatedAt: serverTimestamp(),
            });
        }
        return batch.commit();
    };

    it('o responsável grava a cópia fiel ao liberar', async () => {
        await assertSucceeds(release('pubA', record()));
    });

    it('recusa cópia sem liberar, de cartão alheio ou adulterada', async () => {
        await assertFails(release('pubA', record(), 'active__left_x', false));
        await assertFails(release('pubA2', record()));
        await assertFails(release('pubA', record(), 'qualquer'));
        for (const forged of [
            { assignedName: 'Outra pessoa' },
            { congregationId: 'congB' },
            { items: ['outro'] },
            { status: 'completed' },
            { expiresAt: hours(24) },
            { returnedAt: serverTimestamp() },
            { createdAt: hours(-1000) },
        ]) {
            await assertFails(release('pubA', record(forged)));
        }
    });

    it('o nome só é gravado em registro próprio e que ainda não tem', async () => {
        await assertFails(updateDoc(at('pubA2', 'shared_lists/done'), { assignedName: 'Bia' }));
        await assertFails(updateDoc(at('pubA2', 'shared_lists/bia'), { assignedName: 'Outro' }));
        await assertSucceeds(updateDoc(at('pubA', 'shared_lists/done'), { assignedName: 'Ana Silva' }));
        await assertFails(updateDoc(at('pubA', 'shared_lists/done'), { assignedName: 'Outro' }));
        await assertSucceeds(updateDoc(at('pubA', 'shared_lists/manual'), { assignedName: 'Ana Silva' }));
        await assertFails(updateDoc(at('pubA', 'shared_lists/manual'), { assignedName: 'Outro' }));
    });

    it('só o próprio SC se retira do circuito, sem pôr outro no lugar', async () => {
        const empty = { overseerId: null, overseerName: null, overseerEmail: null };
        await assertFails(updateDoc(at('elderA', 'circuits/C1'), empty));
        await assertFails(updateDoc(at('sc', 'circuits/C1'), { ...empty, overseerId: 'elderA' }));
        await assertFails(updateDoc(at('sc', 'circuits/C1'), { ...empty, code: 'C9' }));
        await assertSucceeds(updateDoc(at('sc', 'circuits/C1'), empty));
    });
});

describe('5. excluir outra pessoa continua sendo de quem a matriz manda', () => {
    it('publicador e servo não excluem ninguém além de si', async () => {
        for (const uid of ['pubA2', 'servantA', 'pubB', 'loose']) {
            await assertFails(deleteDoc(at(uid, 'users/pubA')));
        }
    });

    it('o serviço, com o uid de outra pessoa, não passa pelas regras', async () => {
        mockDb = as('pubA2');
        const deleteLogin = jest.fn(async () => {});
        await expect(deleteOwnAccount({ uid: 'pubA' }, deleteLogin)).rejects.toThrow();
        expect(deleteLogin).not.toHaveBeenCalled();
        expect(await read('users/pubA')).toBeDefined();
    });

    it('ancião exclui publicador e servo só da própria congregação', async () => {
        await assertFails(deleteDoc(at('elderA', 'users/pubB')));
        await assertFails(deleteDoc(at('elderA', 'users/sc')));
        await assertSucceeds(deleteDoc(at('elderA', 'users/pubA')));
        await assertSucceeds(deleteDoc(at('elderA', 'users/servantA')));
    });

    it('ADMIN exclui qualquer pessoa', async () => {
        for (const uid of ['elderA', 'sc', 'pubB']) {
            await assertSucceeds(deleteDoc(at('admin', `users/${uid}`)));
        }
    });
});
