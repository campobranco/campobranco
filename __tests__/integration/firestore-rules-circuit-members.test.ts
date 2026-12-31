/**
 * A lista de membros do SC precisa ser provada pelas regras, com congregações em vários lotes.
 *
 * Executar com:
 *   npx firebase emulators:exec --only firestore --project demo-rules "npx jest __tests__/integration/firestore-rules-circuit-members"
 */
import { assertFails, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { fetchCircuitMembers } from '../../lib/utils/circuitMembers';
import { fetchCircuitStats } from '../../lib/utils/circuitStats';
import { buildRules, claims } from './helpers/rules';

jest.setTimeout(60000);

let env: RulesTestEnvironment;
const congIds = Array.from({ length: 20 }, (_, i) => `cong${i}`);

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-rules-circuit-members',
        firestore: { rules: buildRules(), host: '127.0.0.1', port: 8080 },
    });
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
        const db = ctx.firestore();
        const docs: Record<string, object> = {
            'congregations/outra': { name: 'X', circuitCode: 'SP-56' },
            'users/sc': { role: 'SC', circuitId: 'LS-04' },
            'users/scComCong': { role: 'SC', circuitId: 'LS-04', congregationId: 'outra' },
            'users/outro': { role: 'PUBLICADOR', congregationId: 'outra', circuitCode: 'SP-56' },
        };
        for (const id of congIds) {
            docs[`congregations/${id}`] = { name: id, circuitCode: 'LS-04' };
            docs[`users/m-${id}`] = { role: 'PUBLICADOR', congregationId: id };
            docs[`cities/c-${id}`] = { congregationId: id };
            docs[`territories/t-${id}`] = { congregationId: id };
            docs[`addresses/a-${id}`] = { congregationId: id, isActive: true, gender: 'CASAL' };
            docs[`visits/v-${id}`] = { congregationId: id };
        }
        for (const [path, data] of Object.entries(docs)) {
            await setDoc(doc(db, path), data);
        }
    });
});

afterAll(async () => {
    await env?.cleanup();
});

const as = (uid: string) => env.authenticatedContext(uid, claims(uid)).firestore() as any;

describe('membros do circuito sob as regras atuais', () => {
    it.each(['sc', 'scComCong'])('%s lista os membros de todas as congregações do circuito', async (uid) => {
        const found = (await fetchCircuitMembers(as(uid), 'LS-04', uid)).map(u => u.id);
        expect(found.sort()).toEqual([uid, ...congIds.map(id => `m-${id}`)].sort());
    });

    it('a consulta antiga, só pelo carimbo, não achava ninguém', async () => {
        const snap = await getDocs(query(collection(as('sc'), 'users'), where('circuitCode', '==', 'LS-04')));
        expect(snap.size).toBe(0);
    });

    it('lote de 30 congregações não é aceito pelas regras', async () => {
        await assertFails(getDocs(query(collection(as('sc'), 'users'), where('congregationId', 'in', congIds))));
    });

    it('congregação de outro circuito continua negada', async () => {
        await assertFails(getDocs(query(collection(as('sc'), 'users'), where('congregationId', 'in', ['outra']))));
    });
});

describe('números do circuito sob as regras atuais', () => {
    it.each(['sc', 'scComCong'])('%s soma todas as congregações do circuito', async (uid) => {
        const stats = await fetchCircuitStats(as(uid), 'LS-04', {
            includeResidents: true,
            serviceYear: { start: new Date('2026-09-01'), end: new Date('2027-08-31') },
        });
        expect(stats).toMatchObject({ cities: 20, maps: 20, addresses: 20, visits: 20, residents: 40, coverage: 0 });
    });
});
