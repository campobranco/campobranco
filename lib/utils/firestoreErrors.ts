// Depois de uma assertion interna a instância do Firestore não se recupera: só recarregando a página
export const isFirestoreAssertionError = (error: unknown): boolean =>
    String((error as { message?: unknown } | null | undefined)?.message ?? '').includes('INTERNAL ASSERTION FAILED');
