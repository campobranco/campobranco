import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

describe('assinatura debug com chave propria via secret', () => {
    it.each(['android-canary.yml', 'android-production.yml'])(
        '%s injeta DEBUG_KEYSTORE_B64 e confere o SHA-1 da chave usada',
        (workflow) => {
            const yml = read(`.github/workflows/${workflow}`);
            expect(yml).toContain('secrets.DEBUG_KEYSTORE_B64');
            expect(yml).toContain('secrets.DEBUG_KEYSTORE_PASSWORD');
            expect(yml).toContain('android/app/debug-signing.keystore');
            // checker le a chave injetada quando ela existe
            expect(yml).toMatch(/if \[ -f android\/app\/debug-signing\.keystore \]/);
        }
    );

    it('build.gradle prefere a chave injetada e cai para a publica sem ela', () => {
        const gradle = read('android/app/build.gradle');
        expect(gradle).toContain('debug-signing.keystore');
        expect(gradle).toContain('ANDROID_DEBUG_KEYSTORE_PASSWORD');
        expect(gradle).toContain("storeFile file('debug.keystore')");
    });
});
