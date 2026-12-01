import {
    getSharedListWithData,
    getLatestTerritoryCycleVisits,
    purgeExpiredSharedListSnapshots,
    isClosedSharedListStatus,
} from '../lib/services/shared_lists';
import { getDoc, getDocs, updateDoc, writeBatch } from 'firebase/firestore';

const mockBatchDelete = jest.fn();
const mockBatchCommit = jest.fn().mockResolvedValue(undefined);

jest.mock('firebase/firestore', () => ({
    doc: jest.fn((_db, coll, id) => ({ path: `${coll}/${id}`, id })),
    collection: jest.fn((_db, coll) => ({ path: coll })),
    query: jest.fn((...args) => ({ args })),
    where: jest.fn((field, op, val) => ({ field, op, val })),
    limit: jest.fn((n) => ({ limit: n })),
    getDoc: jest.fn(),
    getDocs: jest.fn(),
    updateDoc: jest.fn().mockResolvedValue(undefined),
    writeBatch: jest.fn(() => ({
        delete: mockBatchDelete,
        commit: mockBatchCommit,
        update: jest.fn(),
        set: jest.fn(),
    })),
    serverTimestamp: jest.fn(() => 'MOCK_SERVER_TS'),
    Timestamp: {
        fromDate: jest.fn((d: Date) => ({ toDate: () => d, seconds: Math.floor(d.getTime() / 1000) })),
    },
}));

jest.mock('../lib/firebase', () => ({
    db: {},
    auth: { currentUser: { uid: 'test-servant' } },
}));

jest.mock('../lib/services/audit_logs', () => ({
    logActivity: jest.fn().mockResolvedValue(undefined),
}));

describe('Unit: Shared List Hygiene, Token & Cycle Resolution', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('isClosedSharedListStatus deve reconhecer completed e archived', () => {
        expect(isClosedSharedListStatus('completed')).toBe(true);
        expect(isClosedSharedListStatus('archived')).toBe(true);
        expect(isClosedSharedListStatus('active')).toBe(false);
        expect(isClosedSharedListStatus(null)).toBe(false);
    });

    it('getSharedListWithData deve retornar 410 imediatamente para status archived sem ler snapshots nem visits', async () => {
        (getDoc as jest.Mock).mockResolvedValue({
            exists: () => true,
            id: 'TERR-001',
            data: () => ({
                status: 'archived',
                congregationId: 'CONG-1',
            }),
        });

        const res = await getSharedListWithData('TERR-001', 'any-token');
        expect(res.success).toBe(false);
        expect(res.status).toBe(410);
        expect(getDocs).not.toHaveBeenCalled();
    });

    it('getSharedListWithData deve retornar 410 quando shareToken informado não corresponde ao ciclo atual', async () => {
        (getDoc as jest.Mock).mockResolvedValue({
            exists: () => true,
            id: 'TERR-001',
            data: () => ({
                status: 'active',
                shareToken: 'new-cycle-token',
                congregationId: 'CONG-1',
            }),
        });

        const resWrong = await getSharedListWithData('TERR-001', 'old-cycle-token');
        expect(resWrong.success).toBe(false);
        expect(resWrong.status).toBe(410);
        expect(getDocs).not.toHaveBeenCalled();

        const resMissing = await getSharedListWithData('TERR-001', null);
        expect(resMissing.success).toBe(false);
        expect(resMissing.status).toBe(410);
    });

    it('purgeExpiredSharedListSnapshots deve purgar vencidas e legadas >24h, preservando carência e Registro Manual', async () => {
        const pastDate = new Date(Date.now() - 3600 * 1000); // 1h atrás
        const futureDate = new Date(Date.now() + 12 * 3600 * 1000); // +12h (dentro da carência)
        const legacyOldDate = new Date(Date.now() - 48 * 3600 * 1000); // 48h atrás sem expiresAt

        const completedDocs = [
            {
                id: 'list-expired',
                ref: { id: 'list-expired' },
                data: () => ({ title: 'Território 1', status: 'completed', expiresAt: pastDate }),
            },
            {
                id: 'list-grace',
                ref: { id: 'list-grace' },
                data: () => ({ title: 'Território 2', status: 'completed', expiresAt: futureDate }),
            },
            {
                id: 'list-legacy-old',
                ref: { id: 'list-legacy-old' },
                data: () => ({ title: 'Território 3', status: 'completed', returnedAt: legacyOldDate }),
            },
            {
                id: 'list-manual',
                ref: { id: 'list-manual' },
                data: () => ({ title: 'Registro Manual', status: 'completed', returnedAt: legacyOldDate }),
            },
        ];

        (getDocs as jest.Mock)
            .mockResolvedValueOnce({ docs: completedDocs }) // query de shared_lists completed
            .mockResolvedValueOnce({ docs: [{ ref: 'snap-1' }, { ref: 'snap-2' }] }) // snapshots de list-expired
            .mockResolvedValueOnce({ docs: [{ ref: 'snap-3' }] }); // snapshots de list-legacy-old

        const stats = await purgeExpiredSharedListSnapshots('CONG-1');

        expect(stats.foundCount).toBe(2);
        expect(stats.purgedListsCount).toBe(2);
        expect(stats.deletedSnapshotsCount).toBe(3);
        expect(stats.errorCount).toBe(0);
        expect(writeBatch).toHaveBeenCalledTimes(2);
        expect(mockBatchDelete).toHaveBeenCalledTimes(3);
        expect(updateDoc).toHaveBeenCalledTimes(2);
        expect(updateDoc).toHaveBeenCalledWith(
            { id: 'list-expired' },
            expect.objectContaining({ status: 'archived', snapshotsPurgedAt: 'MOCK_SERVER_TS' })
        );
    });

    it('getLatestTerritoryCycleVisits deve resolver ciclo via shared_lists mesmo sem shared_list_snapshots', async () => {
        (getDoc as jest.Mock).mockResolvedValue({
            exists: () => true,
            data: () => ({ activeLinkIds: [] }),
        });

        (getDocs as jest.Mock)
            .mockResolvedValueOnce({
                docs: [
                    {
                        id: 'TERR-1__h_v1',
                        data: () => ({
                            status: 'archived',
                            assignedAt: new Date('2026-01-10T10:00:00Z'),
                        }),
                    },
                ],
            })
            .mockResolvedValueOnce({
                docs: [
                    {
                        id: 'v-1',
                        data: () => ({
                            addressId: 'addr-1',
                            status: 'contacted',
                            createdAt: new Date('2026-01-11T10:00:00Z'),
                        }),
                    },
                ],
            });

        const result = await getLatestTerritoryCycleVisits('TERR-1');
        expect(result.latestShareId).toBe('TERR-1__h_v1');
        expect(result.latestVisitsByAddress.get('addr-1')?.status).toBe('contacted');
    });
});
