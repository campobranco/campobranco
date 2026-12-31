/**
 * Regressões visuais encontradas no canário v1.1.36:
 * 1. Tiles Leaflet cinza/vazios (SW interceptava *.png e cross-origin via fetch sujeito a connect-src)
 * 2. Avatar do perfil quebrado em Configurações (mesma causa de CSP no SW + falta de fallback onError)
 * 3. Notificações sem barra de navegação inferior
 */
import { readFileSync } from 'fs';

const source = (path: string) => readFileSync(path, 'utf8');

describe('correções visuais do canário v1.1.36', () => {
    it('firebase.json libera domínios de tiles e avatares Google em connect-src (prod e dev)', () => {
        const config = JSON.parse(source('firebase.json'));
        const requiredOrigins = [
            'https://*.tile.openstreetmap.org',
            'https://basemaps.cartocdn.com',
            'https://*.basemaps.cartocdn.com',
            'https://lh3.googleusercontent.com',
            'https://*.googleusercontent.com',
        ];

        for (const entry of config.hosting) {
            const headers = entry.headers.flatMap((h: any) => h.headers);
            const csp: string = headers.find((h: any) => h.key === 'Content-Security-Policy')?.value || '';
            const connectSrc = csp.match(/connect-src\s+([^;]+)/)?.[1] || '';

            for (const origin of requiredOrigins) {
                expect(connectSrc).toContain(origin);
            }
        }
    });

    it('next.config.mjs remove catch-all cross-origin e restringe static-image-assets a sameOrigin', () => {
        const config = source('next.config.mjs');
        expect(config).toContain("entry.options?.cacheName !== 'cross-origin'");
        expect(config).toMatch(/'static-image-assets':\s*\(\{\s*sameOrigin,\s*url:\s*\{\s*pathname\s*\}\s*\}\)\s*=>\s*sameOrigin\s*&&/);
        expect(config).toContain('runtimeCaching: sameOriginRuntimeCaching');
    });

    it('app/settings/page.tsx tem fallback onError para avatar do perfil e da lista de membros', () => {
        const settings = source('app/settings/page.tsx');
        expect(settings).toContain('isGoogleAvatarUrl(user.photoURL) && !avatarError');
        expect(settings).toContain('onError={() => setAvatarError(true)}');
        expect(settings).toContain('isGoogleAvatarUrl(member.photoURL) && !brokenMemberAvatars[member.id]');
        expect(settings).toContain('onError={() => setBrokenMemberAvatars');
    });

    it('Notificações e seu skeleton exibem a barra de navegação inferior', () => {
        const page = source('app/notifications/page.tsx');
        expect(page).toContain("import BottomNav from \"@/app/components/BottomNav\";");
        expect(page).toContain('<BottomNav />');

        const skeleton = source('app/components/Skeleton.tsx');
        const notifSkeletonBlock = skeleton.slice(
            skeleton.indexOf('export function NotificationsPageSkeleton()'),
            skeleton.indexOf('export function DashboardSkeleton()')
        );
        expect(notifSkeletonBlock).toContain('<SkeletonBottomNav />');
    });
});
