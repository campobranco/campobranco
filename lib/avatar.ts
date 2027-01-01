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

/**
 * Foto da conta Google do usuário do Firebase Auth.
 *
 * `user.photoURL` (topo) só é preenchido quando o Google é o provedor que
 * criou a conta ou via updateProfile. Quem criou a conta com e-mail/senha
 * (mesmo usando um Gmail) e depois entrou com o Google tem o topo nulo e a
 * foto só em `providerData` do provedor google.com — era por isso que uns
 * membros sincronizavam o avatar e outros não, todos entrando com Gmail.
 */
export function googlePhotoURLFromUser(user: {
    photoURL?: string | null;
    providerData?: Array<{ providerId?: string; photoURL?: string | null }> | null;
} | null | undefined): string | null {
    if (!user) return null;
    if (isGoogleAvatarUrl(user.photoURL)) return user.photoURL;
    const google = user.providerData?.find(p => p.providerId === 'google.com');
    return isGoogleAvatarUrl(google?.photoURL) ? google.photoURL : null;
}
