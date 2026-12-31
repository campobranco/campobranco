/**
 * Estudante e revisita: marcação persistente, desativação fora das contagens, exclusividade,
 * transição a partir da revisita e links ativos. Firestore em memória: exercita o código do cliente.
 */
import { saveAddress } from '../lib/services/addresses';
import {
    reportVisit, deleteVisitByAddressAndShare, markAllAddressesAsWorked, markStudentFromRevisit, saveVisitMarks,
} from '../lib/services/visits';
import { createSharedList, resolveAddressStatusForLatestCycle } from '../lib/services/shared_lists';
import { removeStudentMutation, updateVisitHistoryMutation } from '../lib/contracts/mutations/visitMutations';
import { formMarks, marksFeedback, savesVisit, DO_NOT_VISIT_BLOCKS_STUDENT, studentSafeStatus, toggleMark } from '../lib/domain/addressMarks';
import { auth } from '../lib/firebase';

const mockDocs = new Map<string, any>();
let mockNextId = 0;

jest.mock('firebase/firestore', () => {
    const stamp = (date: Date) => ({ toDate: () => date });
    const apply = (path: string, data: any, base: any) => {
        const next = { ...base };
        for (const [key, value] of Object.entries<any>(data)) {
            const [field, sub] = key.split('.');
            if (sub) next[field] = { ...next[field], [sub]: value };
            else if (value?.__inc !== undefined) next[key] = (next[key] || 0) + value.__inc;
            else if (key === 'stats') next.stats = { totalAddresses: (next.stats?.totalAddresses || 0) + value.totalAddresses.__inc };
            else next[key] = value;
        }
        mockDocs.set(path, next);
    };
    const snap = (path: string) => ({
        id: path.split('/').pop(),
        ref: { path, id: path.split('/').pop() },
        exists: () => mockDocs.has(path),
        data: () => mockDocs.get(path),
    });
    const getDoc = async (ref: any) => snap(ref.path);
    const getDocs = async (q: any) => {
        const docs = Array.from(mockDocs.keys())
            .filter(path => path.split('/').length === 2 && path.startsWith(`${q.path}/`))
            .filter(path => (q.filters || []).every(([field, op, value]: any) =>
                op === '==' ? mockDocs.get(path)[field] === value
                    : op === 'in' ? value.includes(mockDocs.get(path)[field]) : true))
            .map(snap);
        return { docs, empty: docs.length === 0, metadata: { fromCache: false } };
    };
    const set = async (ref: any, data: any, options?: any) =>
        apply(ref.path, data, options?.merge ? mockDocs.get(ref.path) : {});
    const update = async (ref: any, data: any) => apply(ref.path, data, mockDocs.get(ref.path));
    const remove = async (ref: any) => { mockDocs.delete(ref.path); };
    const writer = { set, update, delete: remove };
    return {
        doc: (parent: any, ...parts: string[]) => {
            const path = parts.length ? parts.join('/') : `${parent.path}/auto${++mockNextId}`;
            return { path, id: path.split('/').pop() };
        },
        collection: (_db: any, path: string) => ({ path }),
        query: (coll: any, ...filters: any[]) => ({ path: coll.path, filters: filters.filter(Array.isArray) }),
        where: (...args: any[]) => args,
        limit: () => null,
        getDoc,
        getDocs,
        setDoc: set,
        updateDoc: update,
        deleteDoc: remove,
        addDoc: async (coll: any, data: any) => {
            const id = `auto${++mockNextId}`;
            apply(`${coll.path}/${id}`, data, {});
            return { id };
        },
        writeBatch: () => ({ ...writer, commit: async () => {} }),
        runTransaction: async (_db: any, fn: any) => fn({ ...writer, get: getDoc }),
        serverTimestamp: () => stamp(new Date()),
        increment: (value: number) => ({ __inc: value }),
        Timestamp: { fromDate: (date: Date) => stamp(date) },
    };
});

jest.mock('../lib/firebase', () => ({ db: {}, auth: { currentUser: null } }));
jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));

const address = () => mockDocs.get('addresses/addr1');
const card = (listId = 'cardA') => mockDocs.get(`shared_list_snapshots/${listId}_addr1`).data;
const counter = () => mockDocs.get('cities/city1').stats.totalAddresses;
const report = (status: string) =>
    reportVisit('cardA', { addressId: 'addr1', territoryId: 'terrA', status, userName: 'Ana' });
const revisit = () => saveVisitMarks({
    addressId: 'addr1', shareId: 'cardA', congregationId: 'congA', isRevisiting: true, publisherName: 'Maria',
});
const becomeStudent = () => markStudentFromRevisit({ addressId: 'addr1', congregationId: 'congA' });

beforeEach(() => {
    mockDocs.clear();
    (auth as any).currentUser = { uid: 'pubA' };
    mockDocs.set('users/pubA', { role: 'PUBLICADOR', congregationId: 'congA' });
    mockDocs.set('cities/city1', { congregationId: 'congA', stats: { totalAddresses: 1 } });
    mockDocs.set('addresses/addr1', {
        congregationId: 'congA', cityId: 'city1', territoryId: 'terrA', street: 'Rua 1', isActive: true,
    });
    for (const id of ['cardA', 'cardB']) {
        mockDocs.set(`shared_lists/${id}`, { congregationId: 'congA', status: 'active', items: ['terrA'] });
        mockDocs.set(`shared_list_snapshots/${id}_addr1`, {
            sharedListId: id, itemId: 'addr1', type: 'address', congregationId: 'congA',
            data: { street: 'Rua 1', territoryId: 'terrA', visitStatus: 'none', isActive: true },
        });
    }
});

describe('estudante pelo cadastro', () => {
    it('desativa, limpa revisita e reflete em todos os links, sem criar visita', async () => {
        Object.assign(address(), { isRevisiting: true, revisitingBy: 'Maria' });

        await saveAddress('addr1', { isStudent: true });

        expect(address()).toMatchObject({ isStudent: true, isActive: false, isRevisiting: false, revisitingBy: null });
        expect(address().inactivatedAt).toEqual(expect.any(String));
        for (const id of ['cardA', 'cardB']) {
            expect(card(id)).toMatchObject({ isStudent: true, isActive: false, isRevisiting: false });
            expect(card(id)).not.toHaveProperty('revisitingBy');
        }
        expect(Array.from(mockDocs.keys()).filter(k => k.startsWith('visits/'))).toEqual([]);
    });

    it('limpa o "não visitar", também nos links', async () => {
        Object.assign(address(), { visitStatus: 'doNotVisit', doNotVisitVisitId: null });
        card().visitStatus = 'doNotVisit';

        await saveAddress('addr1', { isStudent: true });

        expect(address()).toMatchObject({ isStudent: true, visitStatus: 'none' });
        expect(card().visitStatus).toBe('none');
    });

    it('"não visitar" e revisita no cadastro tiram o estudante e reativam', async () => {
        await saveAddress('addr1', { isStudent: true });
        await saveAddress('addr1', { visitStatus: 'doNotVisit' });
        expect(address()).toMatchObject({ isStudent: false, isActive: true, visitStatus: 'doNotVisit' });
        expect(card()).toMatchObject({ isStudent: false, isActive: true, visitStatus: 'doNotVisit' });

        await saveAddress('addr1', { isRevisiting: true, revisitingBy: 'Maria' });
        expect(address()).toMatchObject({ isRevisiting: true, visitStatus: 'none', isActive: true });
        expect(card()).toMatchObject({ isRevisiting: true, visitStatus: 'none' });
    });

    it('remover reativa, tira dos links e mantém o histórico', async () => {
        await report('contacted');
        await saveAddress('addr1', { isStudent: true });

        const result = await removeStudentMutation({ addressId: 'addr1' });

        expect(result.success).toBe(true);
        expect(address()).toMatchObject({ isStudent: false, isActive: true, inactivatedAt: null });
        expect(card('cardB')).toMatchObject({ isStudent: false, isActive: true });
        expect(Array.from(mockDocs.keys()).filter(k => k.startsWith('visits/'))).toHaveLength(1);
    });

    it('o contador do bairro não desalinha em nenhum caminho', async () => {
        await revisit();
        await becomeStudent();
        await removeStudentMutation({ addressId: 'addr1' });
        expect(counter()).toBe(1);

        await saveAddress('addr1', { isActive: false });
        expect(counter()).toBe(0);
        await saveAddress('addr1', { isStudent: true });
        await removeStudentMutation({ addressId: 'addr1' });
        expect(counter()).toBe(1);
    });
});

describe('revisita para estudante (publicador)', () => {
    it('exige revisita marcada', async () => {
        await expect(becomeStudent()).rejects.toThrow(/revisita/i);
        expect(address().isStudent).toBeUndefined();
    });

    it('marca e grava revisita e estudante em sequência, sem nome no snapshot', async () => {
        await saveVisitMarks({
            addressId: 'addr1', shareId: 'cardA', congregationId: 'congA',
            isRevisiting: true, publisherName: 'Maria', markStudent: true,
        });

        expect(address()).toMatchObject({ isStudent: true, isActive: false, isRevisiting: false, revisitingBy: null });
        expect(card('cardB')).toMatchObject({ isStudent: true, isActive: false, isRevisiting: false });
        expect(JSON.stringify(card())).not.toContain('Maria');
    });
});

describe('visitas num estudante', () => {
    beforeEach(async () => {
        await revisit();
        await becomeStudent();
    });

    it('registrar e excluir visita não reativa nem remove a marcação', async () => {
        for (const status of ['contacted', 'notContacted', 'moved']) {
            expect((await report(status)).success).toBe(true);
            expect(address()).toMatchObject({ isStudent: true, isActive: false, visitStatus: status });
        }
        await deleteVisitByAddressAndShare('addr1', 'cardA');
        expect(address()).toMatchObject({ isStudent: true, isActive: false });
        expect(card()).toMatchObject({ isStudent: true, isActive: false });
    });

    it('"não visitar" fica só no histórico, pelo link e pela edição do histórico', async () => {
        const result = await report('doNotVisit') as { id: string; studentHeld: boolean };
        expect(result.studentHeld).toBe(true);
        expect(mockDocs.get(`visits/${result.id}`).status).toBe('doNotVisit');
        expect(address()).toMatchObject({ isStudent: true });
        expect(address().visitStatus).toBeUndefined();
        expect(card().visitStatus).toBe('none');

        mockDocs.get(`visits/${result.id}`).status = 'contacted';
        await updateVisitHistoryMutation({ visitId: result.id, status: 'doNotVisit', notes: '' });
        expect(address().visitStatus).toBeUndefined();
    });

    it('"marcar todos como trabalhados" pula o estudante', async () => {
        const result = await markAllAddressesAsWorked({ shareId: 'cardA', userId: 'pubA', userName: 'Ana' });
        expect(result).toMatchObject({ success: true, count: 0 });
    });

    it('link novo nasce com o estudante desativado, sem nome de revisita', async () => {
        mockDocs.set('territories/terrB', { congregationId: 'congA' });
        mockDocs.set('addresses/addr2', {
            congregationId: 'congA', territoryId: 'terrB', street: 'Rua 2', isStudent: true, isActive: false,
        });
        mockDocs.set('addresses/addr3', {
            congregationId: 'congA', territoryId: 'terrB', street: 'Rua 3', isRevisiting: true, revisitingBy: 'Maria',
        });

        await createSharedList({
            title: 'T', type: 'territory', items: ['terrB'], congregationId: 'congA',
            assignedTo: 'pubA', assignedName: 'Ana', territories: [{ id: 'terrB' }],
        });

        expect(mockDocs.get('shared_list_snapshots/terrB_addr2').data).toMatchObject({ isStudent: true, isActive: false });
        const revisited = mockDocs.get('shared_list_snapshots/terrB_addr3').data;
        expect(revisited.isRevisiting).toBe(true);
        expect(revisited).not.toHaveProperty('revisitingBy');
    });
});

describe('"não visitar" registrado encerra a revisita', () => {
    it('no endereço e no link', async () => {
        await revisit();
        card().isRevisiting = true;

        await report('doNotVisit');

        expect(address()).toMatchObject({ visitStatus: 'doNotVisit', isRevisiting: false, revisitingBy: null });
        expect(card()).toMatchObject({ visitStatus: 'doNotVisit', isRevisiting: false });
    });
});

describe('domínio das marcações', () => {
    const none = { student: false, revisiting: false, doNotVisit: false };
    const now = '2026-12-31T12:00:00.000Z';

    it('marcar uma limpa as outras', () => {
        const student = toggleMark({ ...none, doNotVisit: true }, 'student', true);
        expect(student).toEqual({ ...none, student: true });
        expect(toggleMark(student, 'revisiting', true)).toEqual({ ...none, revisiting: true });
        expect(toggleMark(student, 'doNotVisit', true)).toEqual({ ...none, doNotVisit: true });
        expect(toggleMark(student, 'student', false)).toEqual(none);
    });

    const form = (over: Partial<Parameters<typeof formMarks>[0]>) => formMarks({
        student: false, revisiting: false, revisitingName: '', isActive: true, canCare: true, now, ...over,
    });

    it('formulário: revisita exige nome, segue ativa e desmarcar limpa o nome', () => {
        expect(() => form({ revisiting: true, revisitingName: ' ' })).toThrow();
        expect(form({ revisiting: true, revisitingName: ' Maria ' }))
            .toEqual({ isActive: true, isRevisiting: true, revisitingBy: 'Maria' });
        expect(form({ previous: { isRevisiting: true }, revisitingName: 'Maria' }))
            .toEqual({ isActive: true, isRevisiting: false, revisitingBy: null });
        expect(form({})).toEqual({ isActive: true });
    });

    it('formulário: só quem cuida marca e desmarca estudante', () => {
        expect(form({ student: true })).toMatchObject({ isStudent: true, isActive: false, inactivatedAt: now });
        expect(form({ previous: { isStudent: true } })).toEqual({ isStudent: false, isActive: true, inactivatedAt: null });
        expect(form({ student: true, canCare: false })).toEqual({ isActive: true });
        expect(form({ previous: { isStudent: true }, canCare: false })).toEqual({ isActive: false });
    });

    it('tela de visita: estudante sem resultado escolhido não cria visita', () => {
        const base = { markStudent: true, status: '', initialStatus: '', observations: '', initialObservations: '' };
        expect(savesVisit(base)).toBe(false);
        expect(savesVisit({ ...base, status: 'contacted', initialStatus: 'contacted' })).toBe(false);
        expect(savesVisit({ ...base, status: 'notContacted' })).toBe(true);
        expect(savesVisit({ ...base, markStudent: false })).toBe(true);
    });

    it('"não visitar" do histórico não aparece sobre o estudante', () => {
        expect(studentSafeStatus({ isStudent: true }, 'doNotVisit')).toBe('none');
        expect(studentSafeStatus({ isStudent: true }, 'contacted')).toBe('contacted');
        const latest = new Map([['a', { addressId: 'a', status: 'doNotVisit' }]]);
        expect(resolveAddressStatusForLatestCycle({ id: 'a', isStudent: true }, latest).visitStatus).toBe('none');
    });
});

describe('entrada contraditória sai exclusiva pelo serviço', () => {
    const both = { isRevisiting: true, revisitingBy: 'Maria', visitStatus: 'doNotVisit' };

    it('estudante vence "não visitar" e revisita', async () => {
        await saveAddress('addr1', { isStudent: true, ...both });

        expect(address()).toMatchObject({ isStudent: true, isActive: false, isRevisiting: false, revisitingBy: null });
        expect(address().visitStatus).not.toBe('doNotVisit');
        expect(card()).toMatchObject({ isStudent: true, isRevisiting: false });
        expect(card().visitStatus).toBe('none');
    });

    it('sobre "não visitar" gravado, a revisita é a marcação nova e vence', async () => {
        Object.assign(address(), { visitStatus: 'doNotVisit', doNotVisitVisitId: 'v1' });
        card().visitStatus = 'doNotVisit';

        await saveAddress('addr1', both);

        expect(address()).toMatchObject({ isRevisiting: true, revisitingBy: 'Maria', visitStatus: 'none', doNotVisitVisitId: null });
        expect(card()).toMatchObject({ isRevisiting: true, visitStatus: 'none' });
    });

    it('sobre revisita gravada, "não visitar" é a marcação nova e vence', async () => {
        Object.assign(address(), { isRevisiting: true, revisitingBy: 'Maria' });
        card().isRevisiting = true;

        await saveAddress('addr1', both);

        expect(address()).toMatchObject({ visitStatus: 'doNotVisit', isRevisiting: false, revisitingBy: null });
        expect(card()).toMatchObject({ visitStatus: 'doNotVisit', isRevisiting: false });
    });

    it('as duas novas juntas: vale "não visitar", o pedido do morador', async () => {
        await saveAddress('addr1', both);

        expect(address()).toMatchObject({ visitStatus: 'doNotVisit', isRevisiting: false, revisitingBy: null });
    });

    it('vale também no endereço novo', async () => {
        const created = async (data: any) => {
            const result = await saveAddress(null, { street: 'Rua 9', congregationId: 'congA', ...data });
            return mockDocs.get(`addresses/${(result as { id: string }).id}`);
        };

        const student = await created({ isStudent: true, ...both });
        expect(student).toMatchObject({ isStudent: true, isActive: false, isRevisiting: false, revisitingBy: null });
        expect(student.visitStatus).not.toBe('doNotVisit');
        expect(await created(both)).toMatchObject({ visitStatus: 'doNotVisit', isRevisiting: false, revisitingBy: null });
    });
});

describe('dado legado com revisita e "não visitar"', () => {
    it('a transição para estudante é recusada e nada é gravado', async () => {
        Object.assign(address(), { isRevisiting: true, revisitingBy: 'Maria', visitStatus: 'doNotVisit' });
        const before = JSON.stringify([address(), card('cardA'), card('cardB')]);

        await expect(becomeStudent()).rejects.toThrow(/não visitar/i);

        expect(JSON.stringify([address(), card('cardA'), card('cardB')])).toBe(before);
    });
});

describe('aviso depois de gravar as marcações', () => {
    const feedback = (visitSaved: boolean, markStudent: boolean, failure: string | null) =>
        marksFeedback({ visitSaved, markStudent, failure });

    it('falha na marcação nunca afirma que virou estudante', () => {
        expect(feedback(false, true, 'permission-denied')).toEqual({ success: null, error: 'student.markError' });
        expect(feedback(true, true, '')).toEqual({ success: 'visit', error: 'student.markError' });
        expect(feedback(true, false, 'x')).toEqual({ success: 'visit', error: 'visitReport.revisitingSaveError' });
    });

    it('sucesso', () => {
        expect(feedback(false, true, null)).toEqual({ success: 'student', error: null });
        expect(feedback(true, false, null)).toEqual({ success: 'visit', error: null });
    });

    it('recusa por "não visitar" diz o motivo', () => {
        expect(feedback(false, true, DO_NOT_VISIT_BLOCKS_STUDENT))
            .toEqual({ success: null, error: 'student.blockedByDoNotVisit' });
    });
});
