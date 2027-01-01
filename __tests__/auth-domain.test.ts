import { resolveAuthDomain } from '@/lib/config';

describe('resolveAuthDomain (login Google mesmo-domínio)', () => {
    it('usa o próprio hostname em *.web.app, mesmo com authDomain configurado em firebaseapp.com', () => {
        expect(resolveAuthDomain('campobrancodev.firebaseapp.com', 'campobrancodev.web.app'))
            .toBe('campobrancodev.web.app');
        expect(resolveAuthDomain('campo-branco.firebaseapp.com', 'campo-branco.web.app'))
            .toBe('campo-branco.web.app');
    });

    it('usa o próprio hostname em *.firebaseapp.com', () => {
        expect(resolveAuthDomain('outro.web.app', 'campobrancodev.firebaseapp.com'))
            .toBe('campobrancodev.firebaseapp.com');
    });

    it('canário pré-produção: sameDomain=false mantém authDomain de produção no domínio canário', () => {
        expect(resolveAuthDomain('campo-branco.firebaseapp.com', 'campobrancodev.web.app', false))
            .toBe('campo-branco.firebaseapp.com');
    });

    it('mantém o configurado em localhost, nativo e domínio personalizado', () => {
        expect(resolveAuthDomain('projeto.firebaseapp.com', 'localhost')).toBe('projeto.firebaseapp.com');
        expect(resolveAuthDomain('projeto.firebaseapp.com', undefined)).toBe('projeto.firebaseapp.com');
        expect(resolveAuthDomain('app.exemplo.org', 'app.exemplo.org')).toBe('app.exemplo.org');
    });
});
