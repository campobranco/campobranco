import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (f: string) => readFileSync(join(process.cwd(), f), 'utf8');

// Decisao de Paulo (2027-01-01): canario e pre-producao com dados reais.
// Web e APK canario mantem identidade canario (dominio, pacote, nome,
// icone, NEXT_PUBLIC_ENVIRONMENT=canary), mas Auth/Firestore sao os de
// producao. Um ambiente de desenvolvimento isolado vira outra URL/app.
describe('canario usa Firebase de producao', () => {
    const staging = read('.github/workflows/staging.yml');
    const androidCanary = read('.github/workflows/android-canary.yml');

    it.each([['staging', staging], ['android-canary', androidCanary]])(
        '%s builda com a configuracao Firebase de producao',
        (_name, yml) => {
            expect(yml).toContain('NEXT_PUBLIC_FIREBASE_PROJECT_ID: ${{ vars.NEXT_PUBLIC_FIREBASE_PROJECT_ID_PROD }}');
            expect(yml).toContain('secrets.FIREBASE_API_KEY_PROD');
            expect(yml).toContain('secrets.FIREBASE_AUTH_DOMAIN_PROD');
            expect(yml).toContain('secrets.FIREBASE_APP_ID_PROD');
            expect(yml).not.toContain('secrets.FIREBASE_API_KEY_DEV');
            expect(yml).not.toContain('secrets.FIREBASE_AUTH_DOMAIN_DEV');
            expect(yml).not.toContain('secrets.FIREBASE_APP_ID_DEV');
            expect(yml).toContain('NEXT_PUBLIC_ENVIRONMENT: canary');
        }
    );

    it('web canario: hosting segue no projeto dev e authDomain nao vira o dominio canario', () => {
        expect(staging).toContain('NEXT_PUBLIC_AUTH_DOMAIN_SAME_DOMAIN: "false"');
        expect(staging).toContain('secrets.FIREBASE_SERVICE_ACCOUNT_CAMPOBRANCODEV');
        expect(staging).toContain('NEXT_PUBLIC_APP_URL: ${{ vars.NEXT_PUBLIC_APP_URL_DEV }}');
    });

    it('push na dev nunca publica regras do Firestore em producao', () => {
        expect(staging).not.toContain('FIREBASE_SERVICE_ACCOUNT_CAMPO_BRANCO');
        expect(staging).toContain('deploy --only firestore:rules --project "${{ vars.NEXT_PUBLIC_FIREBASE_PROJECT_ID_DEV');
    });

    it('APK canario mantem pacote/nome canario e exige google-services do projeto de producao', () => {
        expect(androidCanary).toContain("vars.CAPACITOR_APP_ID_DEV || 'com.campobranco.app.canary'");
        expect(androidCanary).toContain('vars.CAPACITOR_APP_NAME_DEV');
        expect(androidCanary).toContain('Inject Canary Icons');
        expect(androidCanary).toContain('"$SIGNING_SHA1" "${{ vars.NEXT_PUBLIC_FIREBASE_PROJECT_ID_PROD }}"');
    });
});
