// Território coberto no período: conta a data mais recente entre a manual, a última visita e a devolução.

const toMs = (value: any): number =>
    value?.toDate ? value.toDate().getTime() : (value ? new Date(value).getTime() : 0);

export function lastWorkMs(territory: { manualLastCompletedDate?: any; lastVisit?: any }, returnedMs = 0): number {
    const recorded = toMs(territory.manualLastCompletedDate || territory.lastVisit);
    return returnedMs > recorded ? returnedMs : recorded;
}

export const isWithin = (ms: number, start: Date, end: Date) =>
    ms > 0 && ms >= start.getTime() && ms <= end.getTime();
