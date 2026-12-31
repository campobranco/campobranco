import { readFileSync } from 'fs';
import {
    AVATAR_MAX_BYTES,
    getAvatarStoragePath,
    validateAvatarFile,
} from '@/lib/avatar-validation';

const source = (path: string) => readFileSync(path, 'utf8');

describe('upload de avatar e regras de Storage', () => {
    it('getAvatarStoragePath gera avatars/{uid} e rejeita UID vazio', () => {
        expect(getAvatarStoragePath('user-123')).toBe('avatars/user-123');
        expect(getAvatarStoragePath('  user-456  ')).toBe('avatars/user-456');
        expect(() => getAvatarStoragePath('   ')).toThrow();
    });

    it('validateAvatarFile aceita imagens raster válidas até 5 MB', () => {
        for (const type of ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/heic', 'image/heif']) {
            expect(validateAvatarFile({ type, size: 1024 })).toEqual({ valid: true, contentType: type });
        }
        expect(validateAvatarFile({ type: 'IMAGE/PNG', size: AVATAR_MAX_BYTES })).toEqual({
            valid: true,
            contentType: 'image/png',
        });
    });

    it('validateAvatarFile rejeita SVG, não-imagens, arquivo vazio e acima de 5 MB', () => {
        expect(validateAvatarFile({ type: 'image/svg+xml', size: 100 })).toEqual({ valid: false, reason: 'invalid-type' });
        expect(validateAvatarFile({ type: 'application/pdf', size: 100 })).toEqual({ valid: false, reason: 'invalid-type' });
        expect(validateAvatarFile({ type: 'text/plain', size: 100 })).toEqual({ valid: false, reason: 'invalid-type' });
        expect(validateAvatarFile({ type: '', size: 100 })).toEqual({ valid: false, reason: 'invalid-type' });
        expect(validateAvatarFile({ type: 'image/png', size: 0 })).toEqual({ valid: false, reason: 'too-large' });
        expect(validateAvatarFile({ type: 'image/png', size: AVATAR_MAX_BYTES + 1 })).toEqual({ valid: false, reason: 'too-large' });
    });

    it('storage.rules libera avatars/{userId} somente ao dono com limite de 5 MB e MIME raster sem SVG', () => {
        const rules = source('storage.rules');
        const avatarBlock = rules.slice(
            rules.indexOf('match /avatars/{userId}'),
            rules.indexOf('match /profiles/{userId}/{allPaths=**}')
        );
        expect(avatarBlock).toContain('allow read, delete: if request.auth != null && request.auth.uid == userId;');
        expect(avatarBlock).toContain('request.resource.size <= 5 * 1024 * 1024');
        expect(avatarBlock).toContain("image/(jpeg|jpg|png|webp|gif|avif|heic|heif)");
        expect(avatarBlock).not.toContain('svg');
        expect(avatarBlock).not.toContain('{allPaths=**}');

        expect(rules).toContain('match /profiles/{userId}/{allPaths=**}');
        expect(rules).toContain('match /public/{allPaths=**}');
    });

    it('app/settings/page.tsx usa getAvatarStoragePath, validateAvatarFile e envia contentType no uploadBytes', () => {
        const settings = source('app/settings/page.tsx');
        expect(settings).toContain('getAvatarStoragePath(user.uid)');
        expect(settings).toContain('validateAvatarFile(');
        expect(settings).toContain('await uploadBytes(avatarRef, selectedFile, { contentType: avatarCheck.contentType });');
        expect(settings).toContain('accept={AVATAR_INPUT_ACCEPT}');
    });
});
