import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TermsConsentModal from '../app/components/TermsConsentModal';
import { useAuth } from '../app/context/AuthContext';
import { usePathname } from 'next/navigation';

jest.mock('../app/context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../app/context/I18nContext', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('next/navigation', () => ({ usePathname: jest.fn() }));
jest.mock('../lib/contracts/mutations/authMutations', () => ({ acceptTermsMutation: jest.fn() }));

const render = (auth: { user: object | null; termsAccepted: boolean }, pathname = '/dashboard') => {
    (useAuth as jest.Mock).mockReturnValue({ loading: false, logout: jest.fn(), ...auth });
    (usePathname as jest.Mock).mockReturnValue(pathname);
    return renderToStaticMarkup(
        createElement(TermsConsentModal, null, createElement('div', null, 'DADOS-PROTEGIDOS'))
    );
};

describe('bloqueio por aceite dos termos', () => {
    it('não renderiza a página enquanto o usuário logado não aceitar', () => {
        const html = render({ user: { uid: 'u1' }, termsAccepted: false });

        expect(html).toContain('legalConsent.title');
        expect(html).not.toContain('DADOS-PROTEGIDOS');
    });

    it('libera a página depois do aceite', () => {
        const html = render({ user: { uid: 'u1' }, termsAccepted: true });

        expect(html).toContain('DADOS-PROTEGIDOS');
        expect(html).not.toContain('legalConsent.title');
    });

    it('deixa ler os documentos legais antes de aceitar', () => {
        expect(render({ user: { uid: 'u1' }, termsAccepted: false }, '/legal/privacy')).toContain('DADOS-PROTEGIDOS');
    });

    it('não bloqueia quem não está logado', () => {
        expect(render({ user: null, termsAccepted: false })).toContain('DADOS-PROTEGIDOS');
    });
});
