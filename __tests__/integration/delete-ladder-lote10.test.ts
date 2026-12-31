/**
 * Matriz de permissões, lote 10: apagar de baixo para cima.
 * Os serviços reais rodam contra o emulador, com as regras geradas.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration"
 */
import {
    assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
    arrayRemove, arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, setDoc, Timestamp, updateDoc,
} from 'firebase/firestore';
import { buildRules, claims, MASTER_EMAIL } from './helpers/rules';

const mockSession: { db: any; currentUser: any } = { db: null, currentUser: null };

jest.mock('../../lib/firebase', () => ({
    get db() { return mockSession.db; },
    auth: { get currentUser() { return mockSession.currentUser; } },
}));
jest.mock('../../lib/services/audit_logs', () => ({ logActivity: jest.fn(async () => {}) }));

import { bulkDeleteOrphans, deleteCircuit, deleteCongregation, migrateCongregation, saveCircuit, saveCongregation } from '../../lib/services/admin';
import { deleteAddress } from '../../lib/services/addresses';
import { deleteCity } from '../../lib/services/cities';
import { deleteTerritory } from '../../lib/services/territories';
import { deleteSharedList } from '../../lib/services/shared_lists';
import { markAllAddressesAsWorked, reportVisit } from '../../lib/services/visits';

jest.setTimeout(60000);

let env: RulesTestEnvironment;

beforeAll(async () => {
    process.env.NEXT_PUBLIC_MASTER_EMAIL = MASTER_EMAIL;
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-lote10',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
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
const member = (role: string, extra: object = {}) =>
    ({ role, roles: [role], congregationId: 'congA', circuitCode: 'C1', ...extra });
const address = (territoryId: string) =>
    ({ congregationId: 'congA', territoryId, cityId: 'cityA', street: 'Rua das Flores', number: '10', isActive: true });
const visit = (addressId: string, extra: object = {}) =>
    ({ congregationId: 'congA', territoryId: 'terrA', addressId, sharedListId: 'terrA', userId: 'x', status: 'contacted', ...extra });

/** Cadastro completo, como a tela envia */
const congForm = (id: string, circuitCode: string) =>
    ({ id, name: id, city: 'Cidade', category: 'TRADITIONAL', termType: 'city', circuitCode });

async function seed(docs: Record<string, object>) {
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        for (const [path, data] of Object.entries(docs)) await setDoc(doc(db, path), data);
    });
}

/** Lê sem regras; undefined quando o documento não existe */
async function read(path: string) {
    let data: any;
    await env.withSecurityRulesDisabled(async (ctx) => {
        data = (await getDoc(doc(ctx.firestore(), path))).data();
    });
    return data;
}

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore();

/** Passa a rodar os serviços como este usuário */
function login(uid: string) {
    const { email, email_verified } = claims(uid);
    mockSession.db = as(uid);
    mockSession.currentUser = { uid, email, emailVerified: email_verified };
}

beforeEach(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await env.clearFirestore();
    await seed({
        'circuits/C1': { code: 'C1', congregationsTracked: true, congregationIds: ['congA', 'vazia'] },
        'circuits/C2': { code: 'C2', congregationsTracked: true, congregationIds: ['outra'] },
        'circuits/LEGADO': { code: 'LEGADO' },
        'congregations/congA': { name: 'A', circuitCode: 'C1' },
        'congregations/vazia': { name: 'V', circuitCode: 'C1' },
        'congregations/outra': { name: 'O', circuitCode: 'C2' },
        'users/admin': { role: 'PUBLICADOR', congregationId: null },
        'users/sc': { role: 'SC', circuitId: 'C1', congregationId: null },
        'users/elder': member('ANCIAO'),
        'users/servant': member('SERVO'),
        'users/mapper': member('PUBLICADOR', { permissions: { maps: { edit: true, delete: true } } }),
        'users/deleter': member('PUBLICADOR', { permissions: { maps: { delete: true } } }),
        'users/pub': member('PUBLICADOR'),

        'cities/cityA': { congregationId: 'congA', name: 'Cidade A' },
        'territories/terrA': {
            congregationId: 'congA', cityId: 'cityA', name: 'T1', status: 'Emprestado',
            activeLinkIds: ['terrA'], activeLinkId: 'terrA', assignedToUsers: ['pub'],
        },
        'shared_lists/terrA': card(['terrA'], { assignedTo: 'pub' }),
        'shared_list_snapshots/terrA_addrA': {
            congregationId: 'congA', sharedListId: 'terrA', itemId: 'addrA', type: 'address',
            data: { ...address('terrA'), visitStatus: 'none' },
        },
        'addresses/addrA': address('terrA'),
        'addresses/addrA/history/h1': { notes: 'antiga' },
        'visits/v1': visit('addrA'),
    });
});

afterEach(() => jest.restoreAllMocks());

describe('circuito', () => {
    it('ADMIN não apaga circuito em uso direto no banco', async () => {
        await assertFails(deleteDoc(doc(as('admin'), 'circuits/C1')));
    });

    it('sem a lista preenchida não há como saber: não apaga', async () => {
        await assertFails(deleteDoc(doc(as('admin'), 'circuits/LEGADO')));
    });

    it('circuito novo nasce com a lista, acompanha a congregação e só então é apagado', async () => {
        login('admin');
        expect(await saveCircuit({ code: 'SP-09' })).toMatchObject({ success: true });
        expect(await saveCongregation(congForm('nova', 'SP-09'))).toMatchObject({ success: true });
        expect((await read('circuits/SP-09')).congregationIds).toEqual(['nova']);
        await assertFails(deleteDoc(doc(as('admin'), 'circuits/SP-09')));

        expect(await deleteCongregation('nova')).toEqual({ success: true });
        expect(await deleteCircuit('SP-09')).toEqual({ success: true });
        expect(await read('circuits/SP-09')).toBeUndefined();
    });

    it('trocar o circuito leva a congregação de uma lista para a outra', async () => {
        login('admin');
        expect(await saveCongregation(congForm('vazia', 'C2'))).toMatchObject({ success: true });
        expect((await read('circuits/C1')).congregationIds).toEqual(['congA']);
        expect((await read('circuits/C2')).congregationIds).toEqual(['outra', 'vazia']);
    });

    it('migrar o ID da congregação troca o item da lista', async () => {
        // Sem visitas: a regra de visita não deixa trocar a congregação delas (anterior a este lote)
        await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'visits/v1')));
        login('admin');
        expect(await migrateCongregation('congA', 'congNova')).toEqual({ success: true });
        expect((await read('circuits/C1')).congregationIds).toEqual(['vazia', 'congNova']);
    });

    it('a congregação não entra nem sai sem a lista acompanhar', async () => {
        const data = { name: 'N', circuitCode: 'C1' };
        await assertFails(setDoc(doc(as('admin'), 'congregations/n'), data));
        await assertFails(deleteDoc(doc(as('admin'), 'congregations/vazia')));
        await assertFails(updateDoc(doc(as('admin'), 'congregations/vazia'), { circuitCode: 'C2' }));
    });

    it('SC não tira da lista uma congregação que continua existindo, nem mexe em outro circuito', async () => {
        await assertFails(updateDoc(doc(as('sc'), 'circuits/C1'), { congregationIds: arrayRemove('congA') }));
        await assertFails(updateDoc(doc(as('sc'), 'circuits/C2'), { congregationIds: arrayUnion('x') }));
    });
});

describe('superintendente e a congregação', () => {
    it('apaga a vazia do próprio circuito', async () => {
        login('sc');
        expect(await deleteCongregation('vazia')).toEqual({ success: true });
        expect(await read('congregations/vazia')).toBeUndefined();
        expect((await read('circuits/C1')).congregationIds).toEqual(['congA']);
    });

    it('cria congregação no próprio circuito e a lista acompanha', async () => {
        login('sc');
        const res = await saveCongregation({ ...congForm('sc-nova', 'C1'), syncMembers: false });
        expect(res).toMatchObject({ success: true });
        expect((await read('circuits/C1')).congregationIds).toContain('sc-nova');
    });

    it('não apaga a de outro circuito', async () => {
        await assertFails(deleteDoc(doc(as('sc'), 'congregations/outra')));
        login('sc');
        expect((await deleteCongregation('outra')).success).toBe(false);
        expect(await read('congregations/outra')).toBeDefined();
    });

    it('pela tela, não apaga a que tem dados ou membros, nem forçando', async () => {
        login('sc');
        expect(await deleteCongregation('congA')).toMatchObject({ success: false, code: 'HAS_RELATIONS' });
        expect((await deleteCongregation('congA', true)).success).toBe(false);
        expect(await read('congregations/congA')).toBeDefined();
        expect(await read('visits/v1')).toBeDefined();
    });

    it.each(['sc', 'admin'])('vazia com histórico antigo: %s apaga sem forçar, e nada sobra', async (uid) => {
        const leftovers: Record<string, object> = {
            'closed_service_years/vazia_2025': { congregationId: 'vazia' },
            'shared_list_snapshots/velho_a': { congregationId: 'vazia', sharedListId: 'velho', data: {} },
            'reference_points/r9': { congregationId: 'vazia' },
            'reports/rep9': { congregationId: 'vazia' },
        };
        // Mais de 20 visitas de cartões distintos: o limite de leituras das regras
        for (let i = 0; i < 25; i++) {
            leftovers[`visits/old${i}`] = visit(`x${i}`, { congregationId: 'vazia', sharedListId: `gone${i}` });
        }
        await seed(leftovers);
        login(uid);
        expect(await deleteCongregation('vazia')).toEqual({ success: true });
        for (const path of Object.keys(leftovers)) expect([path, await read(path)]).toEqual([path, undefined]);
        // O histórico da outra congregação fica
        expect(await read('visits/v1')).toBeDefined();
    });

    it.each([
        ['cidade', 'cities/c9', {}],
        ['território', 'territories/t9', {}],
        ['cartão', 'shared_lists/l9', { status: 'archived' }],
        ['ponto de testemunho', 'witnessing_points/p9', {}],
        ['membro', 'users/m9', { role: 'PUBLICADOR', circuitCode: 'C1' }],
    ])('%s dentro bloqueia sem apagar o histórico', async (_label, path, extra) => {
        await seed({
            [path]: { congregationId: 'vazia', ...extra },
            'closed_service_years/vazia_2025': { congregationId: 'vazia' },
        });
        login('sc');
        expect(await deleteCongregation('vazia')).toMatchObject({ success: false, code: 'HAS_RELATIONS' });
        expect(await read('closed_service_years/vazia_2025')).toBeDefined();
    });
});

describe('cascata do ADMIN', () => {
    it('leva as visitas de cartão e território devolvidos, que ninguém exclui com o cartão de pé', async () => {
        const many: Record<string, object> = {};
        for (let i = 0; i < 25; i++) {
            many[`shared_lists/r${i}`] = card([`t${i}`], { status: i % 2 ? 'completed' : 'active' });
            many[`shared_list_snapshots/r${i}_t${i}`] = {
                congregationId: 'congA', sharedListId: `r${i}`, itemId: `t${i}`, data: { visitStatus: 'completed' },
            };
            many[`visits/r${i}`] = visit(`a${i}`, { sharedListId: `r${i}`, territoryId: `t${i}` });
        }
        await seed(many);
        await assertFails(deleteDoc(doc(as('admin'), 'visits/r0')));
        await assertFails(deleteDoc(doc(as('admin'), 'visits/r1')));

        login('admin');
        expect(await deleteCongregation('congA', true)).toEqual({ success: true });
        for (const path of Object.keys(many)) expect([path, await read(path)]).toEqual([path, undefined]);
    });

    it('órfãos: exclui em lote visitas de muitos cartões, existentes ou não', async () => {
        const many: Record<string, object> = {};
        for (let i = 0; i < 25; i++) {
            if (i % 2) many[`shared_lists/o${i}`] = card([`t${i}`]);
            many[`visits/o${i}`] = visit(`a${i}`, { sharedListId: `o${i}`, territoryId: `t${i}` });
        }
        await seed(many);
        login('admin');
        const ids = Array.from({ length: 25 }, (_, i) => `o${i}`);
        expect(await bulkDeleteOrphans(ids, 'visits')).toEqual({ success: true, count: 25 });
    });

    it('apaga tudo, com visitas e S-13, e os membros viram publicadores sem vínculo', async () => {
        // Mais de 20 cartões, territórios e endereços distintos: o limite de leituras das regras
        const many: Record<string, object> = {};
        for (let i = 0; i < 25; i++) {
            many[`shared_lists/l${i}`] = card([`t${i}`], { status: 'archived' });
            many[`territories/t${i}`] = { congregationId: 'congA', cityId: 'cityA', activeLinkIds: [`l${i}`] };
            many[`addresses/a${i}`] = address(`t${i}`);
            many[`visits/w${i}`] = visit(`a${i}`, { sharedListId: `l${i}` });
        }
        await seed({
            ...many,
            'closed_service_years/congA_2025': { congregationId: 'congA' },
            'witnessing_points/p1': { congregationId: 'congA', cityId: 'cityA' },
            'reference_points/r1': { congregationId: 'congA', cityId: 'cityA' },
            'invites/tok': { congregationId: 'congA' },
        });

        login('admin');
        expect(await deleteCongregation('congA', true)).toEqual({ success: true });

        for (const path of [
            'congregations/congA', 'cities/cityA', 'territories/terrA', 'territories/t24', 'addresses/addrA',
            'addresses/addrA/history/h1', 'visits/v1', 'visits/w24', 'shared_lists/terrA', 'shared_lists/l24',
            'shared_list_snapshots/terrA_addrA', 'closed_service_years/congA_2025', 'witnessing_points/p1',
            'reference_points/r1', 'invites/tok',
        ]) {
            expect([path, await read(path)]).toEqual([path, undefined]);
        }
        for (const uid of ['elder', 'servant', 'mapper', 'pub']) {
            expect(await read(`users/${uid}`)).toMatchObject({
                role: 'PUBLICADOR', congregationId: null, circuitCode: null, permissions: {},
            });
        }
        expect((await read('circuits/C1')).congregationIds).toEqual(['vazia']);
    });
});

describe('cidade, território, endereço', () => {
    it('cidade com território não é apagada', async () => {
        login('servant');
        expect(await deleteCity('cityA')).toMatchObject({ success: false, code: 'HAS_DEPENDENCIES' });
        expect(await read('territories/terrA')).toBeDefined();
        expect(await read('visits/v1')).toBeDefined();
    });

    it.each(['witnessing_points', 'reference_points'])('cidade com %s não é apagada e nada sai junto', async (col) => {
        await seed({ 'cities/livre': { congregationId: 'congA', name: 'Livre' }, [`${col}/p1`]: { congregationId: 'congA', cityId: 'livre' } });
        login('servant');
        expect(await deleteCity('livre')).toMatchObject({ success: false, code: 'HAS_DEPENDENCIES' });
        expect(await read('cities/livre')).toBeDefined();
        expect(await read(`${col}/p1`)).toBeDefined();
    });

    it('cidade vazia é apagada', async () => {
        await seed({ 'cities/livre': { congregationId: 'congA', name: 'Livre' } });
        login('servant');
        expect(await deleteCity('livre')).toEqual({ success: true });
    });

    it('território com endereço ou cartão ativo não é apagado', async () => {
        login('servant');
        expect(await deleteTerritory('terrA')).toMatchObject({ success: false, code: 'HAS_DEPENDENCIES' });
        await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'addresses/addrA')));
        expect(await deleteTerritory('terrA')).toMatchObject({ success: false, code: 'HAS_ACTIVE_CARD' });
        await assertFails(deleteDoc(doc(as('servant'), 'territories/terrA')));
        await assertFails(deleteDoc(doc(as('admin'), 'territories/terrA')));
    });

    it.each(['completed', 'archived'])('cartão %s não segura o território', async (status) => {
        await seed({ 'shared_lists/terrA': card(['terrA'], { status }) });
        await assertSucceeds(deleteDoc(doc(as('servant'), 'territories/terrA')));
    });

    it.each(['servant', 'mapper', 'deleter'])('%s apaga endereço: sai o histórico de anotações, ficam as visitas', async (uid) => {
        login(uid);
        expect(await deleteAddress('addrA')).toEqual({ success: true });
        expect(await read('addresses/addrA')).toBeUndefined();
        expect(await read('addresses/addrA/history/h1')).toBeUndefined();
        expect(await read('visits/v1')).toMatchObject({ addressText: 'Rua das Flores, 10' });
    });
});

describe('visita guarda o endereço escrito', () => {
    it('na visita nova pelo link, sem trocar o texto em edição posterior', async () => {
        await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'visits/v1')));
        login('pub');
        const input = { addressId: 'addrA', territoryId: 'terrA', status: 'contacted', addressText: 'forjado' };
        const res = await reportVisit('terrA', input);
        expect(res.success).toBe(true);
        expect(await read(`visits/${res.id}`)).toMatchObject({ addressText: 'Rua das Flores, 10' });

        await seed({ 'addresses/addrA': { ...address('terrA'), street: 'Rua Nova' } });
        await reportVisit('terrA', { ...input, status: 'partial' });
        expect(await read(`visits/${res.id}`)).toMatchObject({ addressText: 'Rua das Flores, 10', status: 'partial' });
    });

    it('na marcação em lote da devolução', async () => {
        await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'visits/v1')));
        login('pub');
        const res = await markAllAddressesAsWorked({ shareId: 'terrA', userId: 'pub', userName: 'Ana' });
        expect(res).toMatchObject({ success: true, count: 1 });
        let texts: string[] = [];
        await env.withSecurityRulesDisabled(async (ctx) => {
            texts = (await getDocs(collection(ctx.firestore(), 'visits'))).docs.map(d => d.data().addressText);
        });
        expect(texts).toEqual(['Rua das Flores, 10']);
    });
});

describe('cartão', () => {
    it.each(['servant', 'mapper', 'deleter'])('%s apaga o ativo: desfaz a designação e preserva as visitas', async (uid) => {
        login(uid);
        expect(await deleteSharedList('terrA')).toEqual({ success: true });
        expect(await read('shared_lists/terrA')).toBeUndefined();
        expect(await read('shared_list_snapshots/terrA_addrA')).toBeUndefined();
        expect(await read('territories/terrA')).toMatchObject({
            status: 'Disponível', activeLinkIds: [], activeLinkId: null, assignedToUsers: [],
        });
        expect(await read('visits/v1')).toBeDefined();
    });

    it.each(['servant', 'deleter'])('%s apaga um de dois cartões: o território segue emprestado com o outro', async (uid) => {
        await seed({
            'territories/terrA': {
                congregationId: 'congA', cityId: 'cityA', name: 'T1', status: 'Emprestado',
                activeLinkIds: ['terrA', 'second'], activeLinkId: 'second', assignedTo: 'deleter',
                assignedToUsers: ['pub', 'deleter'],
            },
            'shared_lists/second': card(['terrA'], { assignedTo: 'mapper' }),
        });
        login(uid);
        expect(await deleteSharedList('second')).toEqual({ success: true });
        expect(await read('territories/terrA')).toMatchObject({
            status: 'Emprestado', activeLinkIds: ['terrA'], activeLinkId: 'terrA', assignedTo: 'pub',
        });
    });

    it('o responsável só sai se nenhum cartão restante o tiver', async () => {
        await seed({
            'territories/terrA': {
                congregationId: 'congA', cityId: 'cityA', name: 'T1', status: 'Emprestado',
                activeLinkIds: ['terrA', 'second', 'third'], activeLinkId: 'third', assignedToUsers: ['pub', 'mapper'],
            },
            'shared_lists/second': card(['terrA'], { assignedTo: 'pub' }),
            'shared_lists/third': card(['terrA'], { assignedTo: 'mapper' }),
        });
        login('servant');
        expect(await deleteSharedList('terrA')).toEqual({ success: true });
        expect(await read('territories/terrA')).toMatchObject({
            activeLinkIds: ['second', 'third'], activeLinkId: 'third', assignedTo: 'mapper', assignedToUsers: ['pub', 'mapper'],
        });
        expect(await deleteSharedList('third')).toEqual({ success: true });
        expect(await read('territories/terrA')).toMatchObject({
            activeLinkIds: ['second'], activeLinkId: 'second', assignedTo: 'pub', assignedToUsers: ['pub'],
        });
    });

    it('quem só exclui não acrescenta responsável nem edita o território', async () => {
        const territory = doc(as('deleter'), 'territories/terrA');
        await assertFails(updateDoc(territory, { assignedToUsers: ['pub', 'deleter', 'x'] }));
        await assertFails(updateDoc(territory, { name: 'T2' }));
    });

    it.each(['elder', 'servant', 'mapper', 'deleter', 'sc', 'admin'])('arquivado (S-13): %s não apaga pelo serviço', async (uid) => {
        await seed({ 'shared_lists/terrA': card(['terrA'], { status: 'archived' }) });
        login(uid);
        expect((await deleteSharedList('terrA')).success).toBe(false);
        expect(await read('shared_lists/terrA')).toBeDefined();
        expect(await read('shared_list_snapshots/terrA_addrA')).toBeDefined();
    });

    it.each(['elder', 'servant', 'mapper', 'deleter', 'sc'])('arquivado (S-13): %s não apaga nem regrava o status direto', async (uid) => {
        await seed({ 'shared_lists/terrA': card(['terrA'], { status: 'archived' }), 'users/sc': member('SC', { circuitId: 'C1' }) });
        await assertFails(deleteDoc(doc(as(uid), 'shared_lists/terrA')));
        await assertFails(updateDoc(doc(as(uid), 'shared_lists/terrA'), { status: 'completed' }));
    });

    it('arquivado sai na cascata do ADMIN', async () => {
        await seed({ 'shared_lists/terrA': card(['terrA'], { status: 'archived' }) });
        login('admin');
        expect(await deleteCongregation('congA', true)).toEqual({ success: true });
        expect(await read('shared_lists/terrA')).toBeUndefined();
    });

    it('Registro Manual segue a regra própria: s13.delete sim, maps.delete não', async () => {
        await seed({
            'shared_lists/manual': card(['terrA'], { title: 'Registro Manual', status: 'completed' }),
            'users/s13': member('PUBLICADOR', { permissions: { s13: { delete: true } } }),
        });
        await assertFails(deleteDoc(doc(as('deleter'), 'shared_lists/manual')));
        await assertSucceeds(deleteDoc(doc(as('s13'), 'shared_lists/manual')));
    });

    it('publicador sem permissão não apaga', async () => {
        await assertFails(deleteDoc(doc(as('pub'), 'shared_lists/terrA')));
        login('pub');
        expect((await deleteSharedList('terrA')).success).toBe(false);
        expect(await read('shared_list_snapshots/terrA_addrA')).toBeDefined();
    });
});
