// Quantos moradores um endereço representa: o número informado; sem ele, casal vale 2 e o resto 1.

export interface ResidentsSource {
    residentsCount?: unknown;
    gender?: unknown;
}

export function residentsOf(address: ResidentsSource): number {
    if (typeof address.residentsCount === 'number' && address.residentsCount > 0) return address.residentsCount;
    return String(address.gender || '').toUpperCase() === 'CASAL' ? 2 : 1;
}

export const totalResidents = (addresses: ResidentsSource[]) =>
    addresses.reduce((total, address) => total + residentsOf(address), 0);

/**
 * A mesma regra sem ler todos os endereços: totais agregados mais os documentos só dos casais.
 */
export function totalResidentsFromAggregates(input: {
    addresses: number;
    informedAddresses: number; // com residentsCount > 0
    informedSum: number;
    couples: ResidentsSource[];
}): number {
    const couplesWithoutCount = input.couples.filter(a => !(typeof a.residentsCount === 'number' && a.residentsCount > 0)).length;
    return input.informedSum + (input.addresses - input.informedAddresses) + couplesWithoutCount;
}
