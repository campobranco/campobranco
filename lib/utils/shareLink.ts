// Caminho de um link compartilhado, já na forma canônica com barra final
// (issue #11); links antigos sem barra seguem abrindo via 301 do Hosting. O token identifica a designação atual do cartão:
// sem ele, o link abre como expirado.
export function sharePath(id: string, shareToken?: string | null): string {
    return `/share/?id=${id}${shareToken ? `&t=${encodeURIComponent(shareToken)}` : ''}`;
}

/** Fim da validade escolhida na geração ('7d', '14d', '30d'); null = nunca expira. */
export function linkExpiryDate(option: string, from: Date = new Date()): Date | null {
    if (option === 'never') return null;
    const date = new Date(from);
    date.setDate(date.getDate() + parseInt(option, 10));
    return date;
}
