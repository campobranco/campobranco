// Caminho de um link compartilhado. O token identifica a designação atual do cartão:
// sem ele, o link abre como expirado.
export function sharePath(id: string, shareToken?: string | null): string {
    return `/share?id=${id}${shareToken ? `&t=${encodeURIComponent(shareToken)}` : ''}`;
}
