/**
 * Avatar é só o da conta Google (photoURL do Firebase Auth), sincronizado em
 * users.photoURL para os outros membros verem. Sem upload e sem Firebase
 * Storage: bucket novo exige Blaze e o projeto precisa rodar no Spark.
 */
export function isGoogleAvatarUrl(value: unknown): value is string {
    return typeof value === 'string'
        && value.length <= 2048
        && /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/\S+$/i.test(value);
}

export function avatarInitials(name?: string | null): string {
    const parts = (name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return parts.slice(0, 2).map(part => part.charAt(0).toUpperCase()).join('');
}
