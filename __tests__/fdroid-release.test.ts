import { readFileSync } from 'fs';
import { join } from 'path';

const workflow = readFileSync(join(process.cwd(), '.github/workflows/android-production.yml'), 'utf8');
const canary = readFileSync(join(process.cwd(), '.github/workflows/android-canary.yml'), 'utf8');
const development = readFileSync(join(process.cwd(), '.github/workflows/android-development.yml'), 'utf8');
const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8');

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
    expect(workflow).toContain('cp android/app/build/outputs/apk/release/app-release.apk fdroid/repo/');
    expect(workflow).not.toContain('cp android/app/build/outputs/apk/debug/app-debug.apk fdroid/repo/');
  });

  it('gera metadados basicos e documenta a URL do repositorio', () => {
    expect(workflow).toContain('fdroid/metadata/');
    expect(workflow).toContain('License: MIT');
    expect(workflow).toContain('Categories:');
    expect(readme).toContain('https://campobranco.github.io/campobranco/repo');
  });

  it('canario publica APK release no repositorio proprio', () => {
    expect(canary).toContain('./gradlew assembleRelease bundleRelease');
    expect(canary).toContain('cp android/app/build/outputs/apk/release/app-release.apk fdroid/repo/');
    expect(canary).not.toContain('cp android/app/build/outputs/apk/debug/app-debug.apk fdroid/repo/');
    expect(canary).toContain('destination_dir: repo-canary/repo');
    expect(readme).toContain('https://campobranco.github.io/campobranco/repo-canary/repo');
  });

  it('desenvolvimento publica APK release no repositorio proprio', () => {
    expect(development).toContain('assembleDebug assembleRelease');
    expect(development).toContain('cp android/app/build/outputs/apk/release/app-release.apk fdroid/repo/');
    expect(development).not.toContain('cp android/app/build/outputs/apk/debug/app-debug.apk fdroid/repo/');
    expect(development).toContain('destination_dir: repo-desenvolvimento/repo');
    expect(readme).toContain('https://campobranco.github.io/campobranco/repo-desenvolvimento/repo');
  });
});
