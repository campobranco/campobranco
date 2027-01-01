/**
 * Quem pode gerar link gera de fato, sem erro de permissão: o SC nas congregações do
 * próprio circuito (mesmo sem congregação no perfil ou com outra do circuito), e na
 * congregação do cartão o ancião, o servo de territórios e o publicador com a
 * permissão granular links.create. Roda o serviço real do app (createSharedList) sob
 * as regras: cartão, arquivo do ciclo, retratos e território na mesma transação.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/sc-generate-link"
 */
import { initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, Timestamp } from 'firebase/firestore';
import { createSharedList } from '@/lib/services/shared_lists';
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
        projectId: 'demo-rules-sc-link',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const STARTED = Timestamp.fromMillis(Date.now() - 5 * 86_400_000);
const RETURNED = Timestamp.fromMillis(Date.now() - 86_400_000);

// congA e congB são do circuito LS-04; congFora, de outro. O cartão é de congA.
async function seed(card?: object, territory?: object) {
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
            'users/anciaoA': { role: 'ANCIAO', congregationId: 'congA' },
            'users/servoA': { role: 'SERVO', congregationId: 'congA' },
            'users/linksA': { role: 'PUBLICADOR', congregationId: 'congA', permissions: { links: { create: true } } },
            'users/pubA': { role: 'PUBLICADOR', congregationId: 'congA' },
            'users/linksB': { role: 'PUBLICADOR', congregationId: 'congB', permissions: { links: { create: true } } },
            'territories/terrA': {
                congregationId: 'congA', status: 'Disponível',
                assignedTo: null, assignedToUsers: [], activeLinkIds: [], activeLinkId: null,
                ...territory,
            },
            'addresses/addrA': { congregationId: 'congA', territoryId: 'terrA', street: 'Rua 1' },
        };
        if (card) {
            docs['shared_lists/terrA'] = {
                congregationId: 'congA', title: 'Cartão', type: 'territory', items: ['terrA'],
                shareToken: 'antigo', version: 1,
                createdAt: STARTED, assignedAt: STARTED, updatedAt: STARTED, expiresAt: null,
                ...card,
            };
            docs['shared_list_snapshots/terrA_addrA'] = {
                sharedListId: 'terrA', congregationId: 'congA', itemId: 'addrA', type: 'address',
                data: { street: 'Rua 1', visitStatus: 'none' },
            };
        }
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

// Como a tela Configurar Link: validade de 30 dias, nenhum membro selecionado por padrão
const generate = (uid: string, assignedTo = '', assignedName = '') => {
    mockDb = as(uid);
    return createSharedList({
        title: 'Cartão', type: 'territory', items: ['terrA'], congregationId: 'congA',
        assignedTo, assignedName, expiresInHours: 30 * 24,
        territories: [{ id: 'terrA', name: 'A', congregationId: 'congA' }],
    });
};

const heldTerritory = {
    status: 'Emprestado', assignedTo: 'pubA',
    assignedToUsers: ['pubA'], activeLinkIds: ['terrA'], activeLinkId: 'terrA',
};

// Todos os papéis que geram link no cartão de congA
const AUTHORIZED = ['scSemCong', 'scOutraCong', 'anciaoA', 'servoA', 'linksA'];

it.each(AUTHORIZED)('%s gera o primeiro link, sem membro selecionado', async (uid) => {
    await seed();
    const result = await generate(uid);

    expect(result).toMatchObject({ success: true });
    expect(await read('shared_lists/terrA')).toMatchObject({
        congregationId: 'congA', status: 'active', assignedTo: '', version: 1,
    });
    expect(await read('shared_list_snapshots/terrA_terrA')).toMatchObject({ congregationId: 'congA' });
    expect(await read('shared_list_snapshots/terrA_addrA')).toMatchObject({ congregationId: 'congA' });
    expect(await read('territories/terrA')).toMatchObject({ status: 'Emprestado', activeLinkId: 'terrA' });
});

it.each(AUTHORIZED)('%s gera de novo o link de um cartão ativo', async (uid) => {
    await seed(
        { status: 'active', assignedTo: null, assignedName: null },
        { status: 'Emprestado', assignedTo: null, assignedToUsers: [], activeLinkIds: ['terrA'], activeLinkId: 'terrA' },
    );
    const result = await generate(uid);

    expect(result).toMatchObject({ success: true });
    const current = await read('shared_lists/terrA');
    expect(current).toMatchObject({ status: 'active', version: 2 });
    expect(current.shareToken).not.toBe('antigo');
    // Retrato que já existia teve o prazo atualizado; o do território entrou agora
    expect((await read('shared_list_snapshots/terrA_addrA')).ttlExpiresAt).toBeTruthy();
    expect(await read('shared_list_snapshots/terrA_terrA')).toMatchObject({ congregationId: 'congA' });
});

it.each(AUTHORIZED)('%s abre ciclo novo num cartão devolvido, arquivando o anterior', async (uid) => {
    await seed(
        { status: 'completed', assignedTo: 'pubA', assignedName: 'Ana', returnedAt: RETURNED },
        { status: 'Disponível', assignedTo: null, assignedToUsers: [], activeLinkIds: [], activeLinkId: null },
    );
    const result = await generate(uid);

    expect(result).toMatchObject({ success: true });
    expect(await read('shared_lists/terrA__h_v1')).toMatchObject({
        congregationId: 'congA', status: 'archived', assignedTo: 'pubA', assignedName: 'Ana',
    });
    expect(await read('shared_lists/terrA')).toMatchObject({ status: 'active', version: 2 });
    expect(await read('territories/terrA')).toMatchObject({ status: 'Emprestado', activeLinkId: 'terrA' });
});

it.each(AUTHORIZED)('%s gera para outra pessoa, encerrando o ciclo atual', async (uid) => {
    await seed({ status: 'active', assignedTo: 'pubA', assignedName: 'Ana' }, heldTerritory);
    const result = await generate(uid, 'linksB', 'Lia');

    expect(result).toMatchObject({ success: true });
    expect(await read('shared_lists/terrA__h_v1')).toMatchObject({
        congregationId: 'congA', status: 'archived', assignedTo: 'pubA', assignedName: 'Ana',
    });
    expect(await read('shared_lists/terrA')).toMatchObject({
        status: 'active', assignedTo: 'linksB', assignedName: 'Lia', version: 2,
    });
    expect(await read('territories/terrA')).toMatchObject({ assignedTo: 'linksB', assignedToUsers: ['linksB'] });
});

it.each(AUTHORIZED)('%s gera o primeiro link com membro selecionado', async (uid) => {
    await seed();
    const result = await generate(uid, 'pubA', 'Ana');

    expect(result).toMatchObject({ success: true });
    expect(await read('shared_lists/terrA')).toMatchObject({
        congregationId: 'congA', status: 'active', assignedTo: 'pubA', assignedName: 'Ana', version: 1,
    });
    expect(await read('territories/terrA')).toMatchObject({
        status: 'Emprestado', assignedTo: 'pubA', assignedToUsers: ['pubA'], activeLinkId: 'terrA',
    });
});

it.each(AUTHORIZED)('%s gera de novo designando membro em cartão ativo sem responsável', async (uid) => {
    await seed(
        { status: 'active', assignedTo: null, assignedName: null },
        { status: 'Emprestado', assignedTo: null, assignedToUsers: [], activeLinkIds: ['terrA'], activeLinkId: 'terrA' },
    );
    const result = await generate(uid, 'pubA', 'Ana');

    expect(result).toMatchObject({ success: true });
    const current = await read('shared_lists/terrA');
    expect(current).toMatchObject({ status: 'active', assignedTo: 'pubA', assignedName: 'Ana', version: 2 });
    expect(current.shareToken).not.toBe('antigo');
    expect(await read('territories/terrA')).toMatchObject({ assignedTo: 'pubA', assignedToUsers: ['pubA'] });
});

it.each([
    ['scOutroCircuito', 'SC de outro circuito'],
    ['pubA', 'publicador da própria congregação'],
    ['linksB', 'links.create de outra congregação'],
])('%s (%s) continua sem gerar', async (uid) => {
    await seed();
    const result = await generate(uid);

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/permission|insufficient/i);
    expect(await read('shared_lists/terrA')).toBeUndefined();
    expect(await read('territories/terrA')).toMatchObject({ status: 'Disponível', activeLinkId: null });
});

it.each([
    ['scOutroCircuito', 'SC de outro circuito'],
    ['pubA', 'publicador da própria congregação'],
    ['linksB', 'links.create de outra congregação'],
])('%s (%s) também não gera de novo um cartão ativo', async (uid) => {
    await seed({ status: 'active', assignedTo: null, assignedName: null }, heldTerritory);
    const result = await generate(uid);

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/permission|insufficient/i);
    expect(await read('shared_lists/terrA')).toMatchObject({ shareToken: 'antigo', version: 1 });
});
