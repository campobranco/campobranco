export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

export const ALLOWED_AVATAR_MIME_TYPES = [
    'image/jpeg',
    'image/jpg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/avif',
    'image/heic',
    'image/heif',
] as const;

export const AVATAR_INPUT_ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/avif';

export function getAvatarStoragePath(uid: string): string {
    const normalized = uid.trim();
    if (!normalized) {
        throw new Error('UID inválido para caminho de avatar.');
    }
    return `avatars/${normalized}`;
}

export function validateAvatarFile(file: {
    type?: string | null;
    size: number;
}): { valid: true; contentType: string } | { valid: false; reason: 'invalid-type' | 'too-large' } {
    if (typeof file.size !== 'number' || !Number.isFinite(file.size) || file.size <= 0 || file.size > AVATAR_MAX_BYTES) {
        return { valid: false, reason: 'too-large' };
    }

    const contentType = (file.type || '').trim().toLowerCase();
    if (!ALLOWED_AVATAR_MIME_TYPES.includes(contentType as (typeof ALLOWED_AVATAR_MIME_TYPES)[number])) {
        return { valid: false, reason: 'invalid-type' };
    }

    return { valid: true, contentType };
}
