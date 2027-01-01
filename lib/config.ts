/**
 * lib/config.ts
 * 
 * Centralização de variáveis de ambiente e parâmetros de configuração global.
 * Isso evita a repetição de fallbacks e facilita a manutenção do projeto,
 * especialmente após migrações de banco de dados ou mudança de domínios.
 */

import { APP_VERSION } from './version';

/**
 * authDomain no MESMO domínio que serve o app.
 *
 * Com o app em `<projeto>.web.app` e o authDomain em
 * `<projeto>.firebaseapp.com`, o helper de login (`/__/auth/handler`)
 * roda em outro site: navegadores com storage particionado (Chrome,
 * Safari, PWA instalado) isolam o sessionStorage dele e o login Google
 * quebra com "Unable to process request due to missing initial state".
 * O Firebase Hosting serve `/__/auth/*` nos dois domínios do projeto,
 * então, servido por um deles, o authDomain é o próprio hostname.
 * Domínio personalizado: configure NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
 * com ele (e autorize `https://<dominio>/__/auth/handler` no provedor
 * Google) — ver README. Localhost/nativo mantêm o valor configurado.
 */
export function resolveAuthDomain(
    configured: string | undefined,
    hostname: string | undefined,
    sameDomain: boolean = true
): string | undefined {
    // Canário pré-produção: o Hosting mora num projeto (campobrancodev) e
    // Auth/Firestore em outro (campo-branco). O handler /__/auth do
    // domínio do Hosting pertence ao projeto do Hosting, não ao do Auth,
    // então sameDomain=false mantém o authDomain configurado (produção)
    // e o domínio do canário precisa estar nos domínios autorizados do
    // Firebase Auth de produção.
    if (sameDomain && hostname && (hostname.endsWith('.web.app') || hostname.endsWith('.firebaseapp.com'))) {
        return hostname;
    }
    return configured;
}

// --- Firebase Public Config ---
export const FIREBASE_CONFIG = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: resolveAuthDomain(
        process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
        typeof window !== 'undefined' ? window.location?.hostname : undefined,
        process.env.NEXT_PUBLIC_AUTH_DOMAIN_SAME_DOMAIN !== 'false'
    ),
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

// --- Firestore Config ---
// Novo padrão pós-migração: o banco 'default' é o oficial.
export const FIRESTORE_DATABASE_ID = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID || 'default';

// --- App Metadata ---
export const APP_CONFIG = {
    name: process.env.NEXT_PUBLIC_APP_NAME || 'Campo Branco',
    description: process.env.NEXT_PUBLIC_APP_DESCRIPTION || 'Gestão de Territórios',
    version: APP_VERSION,
    url: process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
    supportEmail: process.env.NEXT_PUBLIC_SUPPORT_EMAIL || '',
};

/**
 * Retorna a URL base para links compartilháveis de acordo com o ambiente (Web ou Capacitor).
 * Remove barras finais para evitar URLs com barra dupla e falha explicitamente no nativo
 * caso NEXT_PUBLIC_APP_URL não tenha sido injetada no build.
 */
export function getAppBaseUrl(isNativePlatform: boolean): string {
    const configuredUrl = (process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');

    if (isNativePlatform) {
        if (!configuredUrl) {
            throw new Error('NEXT_PUBLIC_APP_URL não está configurada para o aplicativo nativo.');
        }
        return configuredUrl;
    }

    if (typeof window !== 'undefined' && window.location?.origin) {
        return window.location.origin.replace(/\/+$/, '');
    }

    return configuredUrl;
}

