import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('assinatura unica com chave propria via secret', () => {
    it.each(['android-canary.yml', 'android-production.yml'])(
        '%s injeta a chave unica e confere o SHA-1 usado',
        (workflow) => {
            const yml = read(`.github/workflows/${workflow}`);
            expect(yml).toContain('secrets.DEBUG_KEYSTORE_B64');
            expect(yml).toContain('secrets.DEBUG_KEYSTORE_PASSWORD');
            expect(yml).toContain('android/app/signing.keystore');
            // checker le a chave injetada quando ela existe
            expect(yml).toMatch(/if \[ -f android\/app\/signing\.keystore \]/);
        }
    );

    it('build.gradle usa a mesma chave injetada em debug e release', () => {
        const gradle = read('android/app/build.gradle');
        expect(gradle).toContain('signing.keystore');
        expect(gradle).toContain('ANDROID_KEYSTORE_PASSWORD');
        expect(gradle).not.toContain('release-keystore');
        expect(gradle).not.toContain('"fdroid"');
        expect(gradle).toContain("storeFile file('debug.keystore')");
    });
});
