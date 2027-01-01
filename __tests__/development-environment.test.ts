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
        expect(android).toContain('app-icon-dev.png');
        expect(android).toContain('secrets.GOOGLE_SERVICES_JSON_DESENVOLVIMENTO_B64');
        expect(android).not.toContain('bundleRelease');
        expect(android).toContain('destination_dir: repo-desenvolvimento/repo');
    });
});
