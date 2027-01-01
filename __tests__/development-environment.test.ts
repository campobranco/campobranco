import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

// Decisao de Paulo (2027-01-01): canario e pre-producao com dados reais;
// desenvolvimento e ambiente isolado proprio (branch desenvolvimento,
// site campobrancodesenvolvimento.web.app, APK com.campobranco.app.dev)
// usando so o Firebase dev (campobrancodev). Fluxo de promocao:
// desenvolvimento -> dev (canario, dados reais) -> main (producao).
describe('ambiente de desenvolvimento isolado', () => {
    const web = read('.github/workflows/development.yml');
    const android = read('.github/workflows/android-development.yml');
    const firebaseJson = JSON.parse(read('firebase.json'));
    const layout = read('app/layout.tsx');
    const globals = read('app/globals.css');
    const appIcon = read('app/context/AppIconContext.tsx');
    const login = read('app/login/LoginClient.tsx');
    const manifestDev = JSON.parse(read('public/manifest-dev.json'));

    it.each([['web', web], ['android', android]])(
        '%s roda na branch desenvolvimento e builda so com Firebase dev',
        (_name, yml) => {
            expect(yml).toContain('- desenvolvimento');
            expect(yml).toContain('NEXT_PUBLIC_FIREBASE_PROJECT_ID_DEV');
            expect(yml).toContain('secrets.FIREBASE_API_KEY_DEV');
            expect(yml).toContain('secrets.FIREBASE_APP_ID_DEV');
            expect(yml).toContain('NEXT_PUBLIC_ENVIRONMENT: development');
            expect(yml).not.toContain('_PROD');
            expect(yml).not.toContain('FIREBASE_SERVICE_ACCOUNT_CAMPO_BRANCO');
        }
    );

    it('web publica no site proprio do projeto dev e regras so no banco dev', () => {
        expect(web).toContain('campobrancodesenvolvimento');
        expect(web).toContain('target: desenvolvimento');
        expect(web).toContain('secrets.FIREBASE_SERVICE_ACCOUNT_CAMPOBRANCODEV');
        expect(firebaseJson.hosting.some((h: { target: string }) => h.target === 'desenvolvimento')).toBe(true);
    });

    it('APK dev tem pacote/nome/icones cinza proprios, sem Play e com F-Droid proprio', () => {
        expect(android).toContain("vars.CAPACITOR_APP_ID_DESENVOLVIMENTO || 'com.campobranco.app.dev'");
        expect(android).toContain('Campo Branco Dev');
        expect(android).toContain('app-icon-dev-gray.png');
        expect(android).toContain('secrets.GOOGLE_SERVICES_JSON_DESENVOLVIMENTO_B64');
        expect(android).not.toContain('bundleRelease');
        expect(android).toContain('destination_dir: repo-desenvolvimento/repo');
    });
});

describe('identidade cinza do desenvolvimento (print do Paulo, 2027-01-01)', () => {
    const layout = read('app/layout.tsx');
    const globals = read('app/globals.css');
    const appIcon = read('app/context/AppIconContext.tsx');
    const login = read('app/login/LoginClient.tsx');
    const manifestDev = JSON.parse(read('public/manifest-dev.json'));

    it('build dev nasce cinza: manifest, icones, theme-color e data-environment', () => {
        expect(layout).toContain("NEXT_PUBLIC_ENVIRONMENT === 'development'");
        expect(layout).toContain("'/manifest-dev.json'");
        expect(layout).toContain("'/app-icon-dev-gray.png'");
        expect(layout).toContain("themeColor: isDevelopmentEnv ? '#525252'");
        expect(layout).toContain('data-environment=');
        expect(manifestDev.theme_color).toBe('#525252');
        expect(manifestDev.icons.every((i: { src: string }) => i.src.includes('-dev-gray'))).toBe(true);
    });

    it('paleta primaria dev e cinza (fundo do login sem verde)', () => {
        expect(globals).toContain('html[data-environment="development"]');
        expect(globals).toContain('--primary: #525252;');
        expect(globals).toContain('html[data-environment="development"].dark');
    });

    it('icone dev usa nome novo -gray (cache do azul antigo nao volta) e nasce sem flash', () => {
        expect(appIcon).toContain("useState(process.env.NEXT_PUBLIC_ENVIRONMENT === 'development')");
        expect(appIcon).toContain('/app-icon-dev-gray.png');
        expect(appIcon).toContain("'/manifest-dev.json'");
        expect(appIcon).not.toContain('/app-icon-dev.png');
        expect(login).toContain('isDevelopment');
        expect(login).toContain('grayscale');
    });
});
