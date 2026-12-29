import { setAddressRevisiting } from '../lib/services/visits';
import { getDocs, writeBatch } from 'firebase/firestore';

jest.mock('firebase/firestore', () => ({
    doc: jest.fn((_db, coll, id) => `${coll}/${id}`),
    collection: jest.fn(),
    query: jest.fn(),
    where: jest.fn(),
    getDocs: jest.fn(),
    writeBatch: jest.fn(),
}));

jest.mock('../lib/firebase', () => ({ db: {} }));

describe('setAddressRevisiting', () => {
    const update = jest.fn();
    const commit = jest.fn();

    beforeEach(() => {
        jest.clearAllMocks();
        (writeBatch as jest.Mock).mockReturnValue({ update, commit });
        (getDocs as jest.Mock).mockResolvedValue({ docs: [{ ref: 'snap/1' }] });
        commit.mockResolvedValue(undefined);
    });

    it('grava o nome no endereço e só o indicador no snapshot, que é de leitura pública', async () => {
        await setAddressRevisiting({ addressId: 'a1', shareId: 's1', isRevisiting: true, publisherName: 'Maria' });

        expect(update).toHaveBeenCalledWith('addresses/a1', { isRevisiting: true, revisitingBy: 'Maria' });
        expect(update).toHaveBeenCalledWith('snap/1', { 'data.isRevisiting': true });
        expect(commit).toHaveBeenCalledTimes(1);
    });

    it('limpa o nome ao desmarcar', async () => {
        await setAddressRevisiting({ addressId: 'a1', shareId: 's1', isRevisiting: false, publisherName: 'Maria' });

        expect(update).toHaveBeenCalledWith('addresses/a1', { isRevisiting: false, revisitingBy: null });
    });

    it('exige o nome de quem revisita', async () => {
        await expect(
            setAddressRevisiting({ addressId: 'a1', shareId: 's1', isRevisiting: true, publisherName: '  ' })
        ).rejects.toThrow();
        expect(commit).not.toHaveBeenCalled();
    });

    it('propaga a recusa do Firestore em vez de fingir sucesso', async () => {
        commit.mockRejectedValue(new Error('permission-denied'));

        await expect(
            setAddressRevisiting({ addressId: 'a1', shareId: 's1', isRevisiting: true, publisherName: 'Maria' })
        ).rejects.toThrow('permission-denied');
    });
});
