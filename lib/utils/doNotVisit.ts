// "Não visitar": a marcação fica no endereço e pertence à visita que a fez. Outra visita não a
// sobrepõe; editar ou excluir a que marcou a remove. Fora isso, só quem cuida dos territórios.

interface MarkedAddress {
    visitStatus?: string | null;
    // null: marcado no cadastro do endereço. Ausente: marcação anterior a este campo.
    doNotVisitVisitId?: string | null;
}

export function madeTheMark(address: MarkedAddress | undefined, visitId: string, visitStatus?: string): boolean {
    if (address?.visitStatus !== 'doNotVisit') return false;
    return address.doNotVisitVisitId === undefined
        ? visitStatus === 'doNotVisit'
        : address.doNotVisitVisitId === visitId;
}

// No cartão, a marcação copiada no link prevalece sobre o resultado das outras visitas
export function cardVisitStatus(snapshotStatus?: string, visitStatus?: string): string {
    if (snapshotStatus === 'doNotVisit') return snapshotStatus;
    return visitStatus || snapshotStatus || 'none';
}
