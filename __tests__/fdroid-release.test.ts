import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const workflow = readFileSync(join(process.cwd(), '.github/workflows/android-production.yml'), 'utf8');
const canary = readFileSync(join(process.cwd(), '.github/workflows/android-canary.yml'), 'utf8');
const developmentPath = join(process.cwd(), '.github/workflows/android-development.yml');
const development = existsSync(developmentPath) ? readFileSync(developmentPath, 'utf8') : '';
const prepare = readFileSync(join(process.cwd(), 'scripts/prepare-fdroid-repo.mjs'), 'utf8');
const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8');
const all = [workflow, canary, development].filter(Boolean);

describe('F-Droid release', () => {
  it('gera APK release junto do AAB com a chave unica ja registrada', () => {
    expect(workflow).toContain('./gradlew assembleRelease bundleRelease');
    expect(workflow).toContain('secrets.DEBUG_KEYSTORE_B64');
    expect(workflow).not.toContain('FDROID_KEYSTORE');
    expect(workflow).toContain('android/app/signing.keystore');
    expect(workflow).toContain('repo_keyalias: androiddebugkey');
    expect(workflow).toContain('check-google-services.mjs android/app/google-services.json');
    expect(workflow).toContain('"$RELEASE_SHA1"');
  });

  it('publica no F-Droid o APK release, nunca o debug', () => {
    for (const yml of all) {
      expect(yml).toContain('cp android/app/build/outputs/apk/release/app-release.apk fdroid/repo/');
      expect(yml).not.toContain('cp android/app/build/outputs/apk/debug/app-debug.apk fdroid/repo/');
    }
  });

  it('um repositorio so com tres pacotes, sem repo separado virando espelho', () => {
    for (const yml of all) {
      expect(yml).toContain('destination_dir: repo');
      expect(yml).not.toContain('repo-canary');
      expect(yml).not.toContain('repo-desenvolvimento');
      expect(yml).toContain('prepare-fdroid-repo.mjs');
      expect(yml).not.toContain('Campo Branco: producao');
      expect(yml).toContain('repo_keyalias: androiddebugkey');
      // icone do repo e o verde de producao, publique quem publicar
      expect(yml).toContain('git show HEAD:public/icon-512x512.png > fdroid/icon.png');
    }
    expect(readme).toContain('https://campobranco.github.io/campobranco/repo');
    expect(readme).not.toContain('repo-canary');
    expect(readme).not.toContain('repo-desenvolvimento');
  });

  it('cada workflow preserva os outros pacotes ao regenerar o indice', () => {
    expect(workflow).toContain("--current \"${{ vars.CAPACITOR_APP_ID_PROD || 'com.campobranco.app' }}\"");
    expect(canary).toContain("--current \"${{ vars.CAPACITOR_APP_ID_DEV || 'com.campobranco.app.canary' }}\"");
    if (development) {
      expect(development).toContain("--current \"${{ vars.CAPACITOR_APP_ID_DESENVOLVIMENTO || 'com.campobranco.app.dev' }}\"");
    }
    expect(prepare).toContain('selectLatestOtherPackages');
    expect(prepare).toContain('com.campobranco.app.canary');
    expect(prepare).toContain('com.campobranco.app.dev');
    expect(prepare).toContain('License: MIT');
    expect(prepare).toContain('Categories:');
  });
});
