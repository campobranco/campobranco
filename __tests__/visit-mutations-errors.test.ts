import { reportVisitMutation, deleteVisitMutation } from '../lib/contracts/mutations/visitMutations';
import { reportVisit, deleteVisitByAddressAndShare } from '../lib/services/visits';

jest.mock('../lib/services/visits', () => ({
    reportVisit: jest.fn(),
    deleteVisitByAddressAndShare: jest.fn(),
    markAllAddressesAsWorked: jest.fn(),
    setAddressRevisiting: jest.fn(),
}));
jest.mock('firebase/firestore', () => ({}));
jest.mock('../lib/firebase', () => ({ db: {} }));

const input = {
    sharedListId: 's1',
    congregationId: 'c1',
    territoryId: 't1',
    addressId: 'a1',
    status: 'contacted',
};

describe('mutations de visita não escondem falhas do serviço', () => {
    beforeEach(() => jest.clearAllMocks());

    it('reportVisitMutation repassa a falha ao salvar', async () => {
        (reportVisit as jest.Mock).mockResolvedValue({ success: false, error: 'Link expirado' });

        await expect(reportVisitMutation(input)).resolves.toEqual({ success: false, error: 'Link expirado' });
    });

    it('deleteVisitMutation repassa a falha ao remover', async () => {
        (deleteVisitByAddressAndShare as jest.Mock).mockResolvedValue({ success: false, error: 'permission-denied' });

        await expect(deleteVisitMutation({ addressId: 'a1', sharedListId: 's1' }))
            .resolves.toEqual({ success: false, error: 'permission-denied' });
    });

    it('confirma sucesso só quando o serviço confirma', async () => {
        (reportVisit as jest.Mock).mockResolvedValue({ success: true, id: 'v1' });
        (deleteVisitByAddressAndShare as jest.Mock).mockResolvedValue({ success: true });

        await expect(reportVisitMutation(input)).resolves.toEqual({ success: true });
        await expect(deleteVisitMutation({ addressId: 'a1', sharedListId: 's1' })).resolves.toEqual({ success: true });
    });
});
