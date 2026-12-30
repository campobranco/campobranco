const mockUpdateDoc = jest.fn();
const mockGetDocs = jest.fn();

jest.mock('firebase/firestore', () => ({
    collection: jest.fn(),
    query: jest.fn(),
    where: jest.fn(),
    doc: jest.fn(),
    getDoc: jest.fn(),
    setDoc: jest.fn(),
    deleteDoc: jest.fn(),
    writeBatch: jest.fn(),
    getDocs: (...args: unknown[]) => mockGetDocs(...args),
    updateDoc: (...args: unknown[]) => mockUpdateDoc(...args),
}));
jest.mock('../lib/firebase', () => ({ db: {} }));
jest.mock('../lib/services/audit_logs', () => ({ logActivity: jest.fn() }));

import { syncMembersCircuitCode } from '@/lib/services/admin';

const member = (ref: string, data: object) => ({ ref, data: () => data });

describe('syncMembersCircuitCode', () => {
    beforeEach(() => jest.clearAllMocks());

    it('grava só os membros divergentes e ignora SC e o master', async () => {
        process.env.NEXT_PUBLIC_MASTER_EMAIL = 'master@example.com';
        mockGetDocs.mockResolvedValue({
            docs: [
                member('semCampo', { role: 'PUBLICADOR' }),
                member('antigo', { role: 'ANCIAO', circuitCode: 'C1' }),
                member('emDia', { role: 'SERVO', circuitCode: 'C2' }),
                member('sc', { role: 'SC' }),
                member('master', { role: 'PUBLICADOR', email: 'master@example.com' }),
                // 'ADMIN' gravado em outra conta vale publicador
                member('adminAntigo', { role: 'ADMIN', email: 'outra@example.com' }),
            ],
        });

        await syncMembersCircuitCode('congA', 'C2');

        expect(mockUpdateDoc.mock.calls.map(c => c[0])).toEqual(['semCampo', 'antigo', 'adminAntigo']);
        delete process.env.NEXT_PUBLIC_MASTER_EMAIL;
        expect(mockUpdateDoc.mock.calls[0][1]).toMatchObject({ circuitCode: 'C2' });
    });

    it('limpa o campo quando a congregação sai do circuito', async () => {
        mockGetDocs.mockResolvedValue({ docs: [member('a', { role: 'PUBLICADOR', circuitCode: 'C1' })] });

        await syncMembersCircuitCode('congA', null);

        expect(mockUpdateDoc).toHaveBeenCalledWith('a', expect.objectContaining({ circuitCode: null }));
    });
});
