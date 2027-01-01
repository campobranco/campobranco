/**
 * Lote 4 da matriz: publicador na tela e permissão de gerar link.
 * Sem renderizar React: testa os helpers, a ligação das telas com eles e o código do cliente
 * sobre um Firestore em memória. A fronteira das regras está em
 * __tests__/integration/firestore-rules-lote4.test.ts.
 */
import { readFileSync } from 'fs';
import { canDeleteCard, canRemoveResponsible, caresForCard, checkPermission } from '../lib/rbac';
import { createSharedList } from '../lib/services/shared_lists';
import { reportVisit } from '../lib/services/visits';

const mockDocs = new Map<string, any>();

jest.mock('firebase/firestore', () => {
    const apply = (path: string, data: any, base: any) => { mockDocs.set(path, { ...base, ...data }); };
    const snap = (path: string) => ({
        id: path.split('/').pop(),
        ref: { path, id: path.split('/').pop() },
        exists: () => mockDocs.has(path),
        data: () => mockDocs.get(path),
    });
    const matches = (data: any) => ([field, op, value]: any) =>
        op === '==' ? data[field] === value : op === 'in' ? value.includes(data[field]) : true;
    const getDoc = async (ref: any) => snap(ref.path);
    const getDocs = async (q: any) => {
        const docs = Array.from(mockDocs.keys())
            .filter(path => path.split('/').length === 2 && path.startsWith(`${q.path}/`))
            .filter(path => (q.filters || []).every(matches(mockDocs.get(path))))
            .map(snap);
        return { docs, empty: docs.length === 0 };
    };
    const set = (ref: any, data: any) => apply(ref.path, data, {});
    const update = (ref: any, data: any) => apply(ref.path, data, mockDocs.get(ref.path));
    const writer = { set, update, delete: (ref: any) => { mockDocs.delete(ref.path); } };
    return {
        doc: (_parent: any, ...parts: string[]) => ({ path: parts.join('/'), id: parts[parts.length - 1] }),
        collection: (_db: any, path: string) => ({ path }),
        query: (coll: any, ...filters: any[]) => ({ path: coll.path, filters: filters.filter(Array.isArray) }),
        where: (...args: any[]) => args,
        orderBy: () => null,
        limit: () => null,
        getDoc,
        getDocs,
        setDoc: async (ref: any, data: any) => set(ref, data),
        updateDoc: async (ref: any, data: any) => update(ref, data),
        deleteDoc: async (ref: any) => { mockDocs.delete(ref.path); },
        addDoc: async (coll: any, data: any) => {
            apply(`${coll.path}/novo`, data, {});
            return { id: 'novo' };
        },
        writeBatch: () => ({ ...writer, commit: async () => {} }),
        runTransaction: async (_db: any, fn: any) => fn({ ...writer, get: getDoc }),
        serverTimestamp: () => new Date(),
        deleteField: () => undefined,
        Timestamp: { fromDate: (date: Date) => date },
    };
});

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: { uid: 'pubA' } } }));

jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));

beforeEach(() => {
    mockDocs.clear();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

const source = (path: string) => readFileSync(path, 'utf8');
const viewer = (role: string, uid = 'u1', congregationId: string | null = 'congA') =>
    ({ uid, role, congregationId, circuitCongregationIds: role === 'SC' ? ['congA'] : [] });
const card = { congregationId: 'congA', assignedTo: 'u1', status: 'active', title: 'Cartão' };

describe('1. excluir cartão', () => {
    it('publicador não exclui, nem sendo o responsável', () => {
        expect(caresForCard(viewer('PUBLICADOR'), card)).toBe(false);
    });

    it.each(['SERVO', 'ANCIAO'])('%s exclui na própria congregação, não em outra', (role) => {
        expect(caresForCard(viewer(role), card)).toBe(true);
        expect(caresForCard(viewer(role, 'u1', 'congB'), card)).toBe(false);
        expect(caresForCard(viewer(role, 'u1', null), card)).toBe(false);
    });

    // O escopo do SC é o circuito: cuida mesmo sem congregação no perfil ou com outra dele
    it('SC exclui nas congregações do circuito', () => {
        expect(caresForCard(viewer('SC'), card)).toBe(true);
        expect(caresForCard(viewer('SC', 'u1', 'congB'), card)).toBe(true);
        expect(caresForCard(viewer('SC', 'u1', null), card)).toBe(true);
    });

    it('ADMIN exclui qualquer um', () => {
        expect(caresForCard(viewer('ADMIN', 'u1', null), card)).toBe(true);
    });

    // A permissão de mapas é a funcionalidade inteira (Paulo, 2026-12-30)
    it('a permissão de mapas também exclui, só na própria congregação', () => {
        expect(canDeleteCard({ ...viewer('PUBLICADOR'), canEditMaps: true }, card)).toBe(true);
        expect(canDeleteCard({ ...viewer('PUBLICADOR', 'u1', 'congB'), canEditMaps: true }, card)).toBe(false);
        expect(canDeleteCard(viewer('PUBLICADOR'), card)).toBe(false);
        expect(canDeleteCard({ ...viewer('PUBLICADOR'), canDeleteMaps: true }, card)).toBe(true);
        expect(canDeleteCard({ ...viewer('PUBLICADOR', 'u1', 'congB'), canDeleteMaps: true }, card)).toBe(false);
    });

    it.each(['PUBLICADOR', 'SERVO', 'ANCIAO', 'SC', 'ADMIN'])('arquivado (S-13) ninguém exclui pela tela: %s', (role) => {
        const who = { ...viewer(role), canEditMaps: true, canDeleteMaps: true };
        expect(canDeleteCard(who, { ...card, status: 'archived' })).toBe(false);
    });

    it('Registro Manual não passa a sair com maps.delete', () => {
        const manual = { ...card, title: 'Registro Manual' };
        expect(canDeleteCard({ ...viewer('PUBLICADOR'), canDeleteMaps: true }, manual)).toBe(false);
        expect(canDeleteCard(viewer('SERVO'), manual)).toBe(true);
    });

    it.each(['app/dashboard/page.tsx', 'app/dashboard/cards/page.tsx'])('%s esconde o Excluir de quem não cuida', (path) => {
        expect(source(path)).toMatch(/\{canDeleteCard\(\{ role, congregationId, circuitCongregationIds, canEditMaps[^}]*\}, list\) && \(\s*<DropDownItem\s+size="lg"\s+icon=\{Trash2\}/);
    });

    it('seleção em massa só para quem cuida', () => {
        expect(source('app/dashboard/cards/page.tsx')).toContain("scope === 'managed' && (isElder || isServant || isAdminRoleGlobal || canEditMaps || canDeleteMaps) &&");
    });
});

describe('2. remover responsável', () => {
    it('o próprio publicador responsável se remove do cartão ativo', () => {
        expect(canRemoveResponsible(viewer('PUBLICADOR'), card)).toBe(true);
        // mesmo ajudando outra congregação
        expect(canRemoveResponsible(viewer('PUBLICADOR', 'u1', 'congB'), card)).toBe(true);
    });

    it('publicador não remove outra pessoa nem apaga o nome de cartão encerrado', () => {
        expect(canRemoveResponsible(viewer('PUBLICADOR', 'u2'), card)).toBe(false);
        expect(canRemoveResponsible(viewer('PUBLICADOR'), { ...card, status: 'completed' })).toBe(false);
    });

    it('servo e acima removem', () => {
        expect(canRemoveResponsible(viewer('SERVO', 'u2'), card)).toBe(true);
        expect(canRemoveResponsible(viewer('SERVO', 'u2'), { ...card, status: 'archived' })).toBe(false);
    });

    it.each(['app/dashboard/page.tsx', 'app/dashboard/cards/page.tsx'])('%s usa a mesma condição', (path) => {
        expect(source(path)).toContain('{canRemoveResponsible({ uid: user?.uid, role, congregationId, circuitCongregationIds }, list) && (');
    });
});

describe('3. gerar link', () => {
    const can = (role: string, permissions: object = {}) => checkPermission({ role, permissions }, 'links.create');

    it('por padrão só quem cuida dos territórios', () => {
        for (const role of ['SERVO', 'ANCIAO', 'SC', 'ADMIN']) expect(can(role)).toBe(true);
        expect(can('PUBLICADOR')).toBe(false);
    });

    it('publicador com a permissão gera; só com mapas, não', () => {
        expect(can('PUBLICADOR', { links: { create: true } })).toBe(true);
        expect(can('PUBLICADOR', { maps: { view: true, create: true, edit: true, delete: true } })).toBe(false);
    });

    it('o ancião concede e retira no modal de permissões', () => {
        const settings = source('app/settings/page.tsx');
        expect(settings).toContain("togglePermissionField('linksCreate')");
        expect(settings).toContain('create: !!flat.linksCreate');
        expect(settings).toContain('flat.linksCreate = !!raw.links.create');
    });

    it.each(['pt-BR', 'en', 'es'])('texto em %s', (lang) => {
        const modal = JSON.parse(source(`locales/${lang}.json`)).settings.permissionsModal;
        expect(modal.links).toBeTruthy();
        expect(modal.generateLink).toBeTruthy();
    });

    it('as telas de geração seguem a permissão própria', () => {
        expect(source('app/share-setup/page.tsx')).toContain('!canGenerateLinks');
        expect(source('app/my-maps/territory/page.tsx')).toContain('{canGenerateLinks && selectedIds.size > 0 && (');
        expect(source('app/components/AddressActionsMenu.tsx')).toContain('{canGenerateLinks && (');
        expect(source('app/context/AuthContext.tsx')).toContain("can('links.create')");
    });

    it('gerar um link não encerra os outros cartões ativos da congregação', async () => {
        mockDocs.set('territories/terrA', { congregationId: 'congA', status: 'Disponível' });
        mockDocs.set('shared_lists/terrB', { congregationId: 'congA', status: 'active', items: ['terrB'], assignedTo: 'outro' });

        const result = await createSharedList({
            title: 'A', type: 'territory', items: ['terrA'], congregationId: 'congA',
            assignedTo: '', assignedName: '', territories: [{ id: 'terrA' }],
        });

        expect(result.success).toBe(true);
        expect(mockDocs.get('shared_lists/terrA')).toMatchObject({ status: 'active' });
        expect(mockDocs.get('shared_lists/terrB')).toMatchObject({ status: 'active', assignedTo: 'outro' });
    });
});

describe('5. "não visitar" no registro da visita', () => {
    it('marca o endereço direto', async () => {
        mockDocs.set('users/pubA', { role: 'PUBLICADOR', congregationId: 'congA' });
        mockDocs.set('shared_lists/card', { congregationId: 'congA', status: 'active', items: ['terrA'], assignedTo: 'outro' });
        mockDocs.set('addresses/addr1', { congregationId: 'congA', territoryId: 'terrA' });

        const result = await reportVisit('card', { addressId: 'addr1', territoryId: 'terrA', status: 'doNotVisit', userName: 'Ana' });

        expect(result.success).toBe(true);
        expect(mockDocs.get('addresses/addr1').visitStatus).toBe('doNotVisit');
    });
});
