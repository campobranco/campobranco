import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('configuracao open-source (fork sem dados do mantenedor)', () => {
  it('Sentry nao tem DSN fixo do mantenedor', () => {
    for (const f of ['instrumentation-client.ts', 'sentry.server.config.ts', 'sentry.edge.config.ts']) {
      expect(read(f)).toContain('NEXT_PUBLIC_SENTRY_DSN');
      expect(read(f)).not.toMatch(/ingest\.us\.sentry\.io\/\d/);
    }
    expect(read('next.config.mjs')).toContain('SENTRY_ORG');
  });
  it('workflows web usam variables de projeto/site com fallback', () => {
    expect(read('.github/workflows/staging.yml')).toContain('FIREBASE_HOSTING_SITE_DEV');
    expect(read('.github/workflows/production.yml')).toContain('FIREBASE_HOSTING_SITE_PROD');
  });
  it('Android: defaults, SHA esperado e release opt-in fora do upstream', () => {
    for (const f of ['android-canary.yml', 'android-production.yml']) {
      const y = read(`.github/workflows/${f}`);
      expect(y).toContain('SIGNING_SHA1');
      expect(y).toContain('PUBLISH_ANDROID_RELEASE');
      expect(y).toContain('CAPACITOR_APP_LINK_HOSTS');
    }
  });
  it('App Links vem do build, nao so dos dominios do mantenedor', () => {
    expect(read('android/app/src/main/AndroidManifest.xml')).toContain('${appLinkHost1}');
    expect(read('android/app/src/main/java/com/campobranco/app/MainActivity.java')).toContain('BuildConfig.APP_LINK_HOSTS');
  });
  it('setup e trava Firebase sem caminho/projeto pessoal fixo', () => {
    expect(read('scripts/setup.ts')).not.toContain('Users\\\\design');
    expect(read('scripts/check-firebase-project.mjs')).not.toContain('ALLOWED_PROJECT = "campobrancodev"');
  });
});
