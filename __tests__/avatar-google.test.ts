import { readFileSync } from 'fs';
import { avatarInitials, googlePhotoURLFromUser, isGoogleAvatarUrl } from '@/lib/avatar';

const source = (path: string) => readFileSync(path, 'utf8');

describe('avatar só da conta Google, sem upload nem Storage', () => {
    it('aceita somente photoURL do Google', () => {
        expect(isGoogleAvatarUrl('https://lh3.googleusercontent.com/a/foto=s96-c')).toBe(true);
        expect(isGoogleAvatarUrl('https://firebasestorage.googleapis.com/foto')).toBe(false);
        expect(isGoogleAvatarUrl('data:image/jpeg;base64,/9j/4AAQ')).toBe(false);
        expect(isGoogleAvatarUrl('https://example.com/foto.png')).toBe(false);
        expect(isGoogleAvatarUrl(null)).toBe(false);
    });

    it('fallback são as iniciais do nome', () => {
        expect(avatarInitials('Paulo Jacomelli')).toBe('PJ');
        expect(avatarInitials('Júlia')).toBe('J');
        expect(avatarInitials('')).toBe('?');
        expect(avatarInitials(null)).toBe('?');
    });

    it('configurações não têm upload e exibem o photoURL do Google ou iniciais', () => {
        const settings = source('app/settings/page.tsx');
        expect(settings).toContain('googlePhotoURLFromUser(user)');
        expect(settings).toContain('avatarInitials(profileName || user.displayName || user.email)');
        expect(settings).not.toContain('type="file"');
        expect(settings).not.toContain('firebase/storage');
        expect(source('lib/firebase.ts')).not.toContain('firebase/storage');
        expect(source('lib/config.ts')).not.toContain('storageBucket');
    });

    it('login sincroniza o avatar do Google no perfil e as regras só aceitam esse domínio', () => {
        expect(source('app/context/AuthContext.tsx')).toContain('syncGoogleAvatarMutation(user.uid, googlePhotoURL)');
        const rules = source('firestore.rules');
        expect(rules).toContain('function validPhotoURL(data)');
        expect(rules).toContain('googleusercontent');
        expect(rules).not.toContain('base64');
    });
});

describe('foto do Google quando o topo do Auth está nulo', () => {
    const foto = 'https://lh3.googleusercontent.com/a/foto=s96-c';
    it('conta criada por e-mail/senha e depois Google: foto vem do providerData', () => {
        expect(googlePhotoURLFromUser({ photoURL: null, providerData: [
            { providerId: 'password', photoURL: null },
            { providerId: 'google.com', photoURL: foto },
        ] })).toBe(foto);
    });
    it('topo válido tem prioridade; sem Google, null', () => {
        expect(googlePhotoURLFromUser({ photoURL: foto, providerData: [] })).toBe(foto);
        expect(googlePhotoURLFromUser({ photoURL: null, providerData: [{ providerId: 'password', photoURL: null }] })).toBeNull();
        expect(googlePhotoURLFromUser(null)).toBeNull();
        expect(googlePhotoURLFromUser({ photoURL: 'https://example.com/x.png', providerData: [{ providerId: 'google.com', photoURL: 'https://example.com/y.png' }] })).toBeNull();
    });
});
