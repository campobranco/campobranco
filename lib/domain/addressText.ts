/** Endereço por extenso: é o que a visita guarda no momento do registro */
export function formatAddressText(address?: { street?: string | null; number?: string | null } | null): string {
    return [address?.street, address?.number].filter(Boolean).join(', ');
}
