import { isValidElement, type ReactElement, type ReactNode } from 'react';
import ReferencePointsModal from '../app/components/ReferencePointsModal';
import ConfirmationModal from '../app/components/ConfirmationModal';
import { deleteReferencePoint } from '../lib/services/reference_points';
import { toast } from 'sonner';

// Sem DOM no projeto: o componente é chamado como função sobre hooks mínimos
let mockStates: unknown[] = [];
let mockCursor = 0;
jest.mock('react', () => ({
    ...jest.requireActual('react'),
    useState: (initial: unknown) => {
        const index = mockCursor++;
        if (!(index in mockStates)) mockStates[index] = initial;
        return [mockStates[index], (value: unknown) => { mockStates[index] = value; }];
    },
    useEffect: () => {},
    useCallback: (callback: unknown) => callback,
}));
jest.mock('../app/context/AuthContext', () => ({ useAuth: () => ({ isElder: true }) }));
jest.mock('../app/context/I18nContext', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../lib/services/reference_points', () => ({
    getReferencePoints: jest.fn(async () => ({ success: true, data: [] })),
    createReferencePoint: jest.fn(),
    updateReferencePoint: jest.fn(),
    deleteReferencePoint: jest.fn(async () => ({ success: true })),
}));
jest.mock('../lib/services/geocoding', () => ({ geocodeAddress: jest.fn() }));
jest.mock('next/dynamic', () => () => () => null);
jest.mock('../app/components/Skeleton', () => ({ MapSkeleton: () => null }));
jest.mock('sonner', () => ({ toast: { loading: jest.fn(() => 'toast-1'), success: jest.fn(), error: jest.fn() } }));

type Props = Record<string, any>;

const findAll = (node: ReactNode, match: (el: ReactElement<Props>) => boolean): ReactElement<Props>[] => {
    if (Array.isArray(node)) return node.flatMap(child => findAll(child, match));
    if (!isValidElement<Props>(node)) return [];
    return [...(match(node) ? [node] : []), ...findAll(node.props.children, match)];
};

const onSuccess = jest.fn();
const render = () => {
    mockCursor = 0;
    return ReferencePointsModal({ isOpen: true, onClose: jest.fn(), congregationId: 'c1', cityId: 'city1', onSuccess });
};
const confirmation = () => findAll(render(), el => el.type === ConfirmationModal)[0].props;
const clickTrash = () =>
    findAll(render(), el => el.props.title === 'referencePoints.deleteTitle' && el.type === 'button')[0].props.onClick();

describe('exclusão de ponto de referência', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockStates = [];
        render();
        mockStates[0] = [{ id: 'p1', name: 'Mercado', lat: 1, lng: 2 }]; // points
        mockStates[1] = false; // loading
    });

    it('a lixeira só abre a confirmação, sem excluir', () => {
        expect(confirmation().isOpen).toBe(false);

        clickTrash();

        expect(confirmation().isOpen).toBe(true);
        expect(deleteReferencePoint).not.toHaveBeenCalled();
    });

    it('cancelar fecha a confirmação e não exclui', () => {
        clickTrash();
        confirmation().onClose();

        expect(confirmation().isOpen).toBe(false);
        expect(deleteReferencePoint).not.toHaveBeenCalled();
    });

    it('confirmar exclui o ponto escolhido e avisa o sucesso', async () => {
        clickTrash();
        await confirmation().onConfirm();

        expect(deleteReferencePoint).toHaveBeenCalledTimes(1);
        expect(deleteReferencePoint).toHaveBeenCalledWith('p1');
        expect(toast.success).toHaveBeenCalledWith('referencePoints.deleteSuccess', { id: 'toast-1' });
        expect(onSuccess).toHaveBeenCalled();
        expect(confirmation().isOpen).toBe(false);
    });
});
