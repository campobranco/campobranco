import { db } from '@/lib/firebase';
import { doc, getDoc, setDoc, deleteDoc } from 'firebase/firestore';

export interface ClosedServiceYearReportsSnapshot {
    totalMaps: number;
    coveredPercentage: number;
    avgRotationDays: number;
    stuckMapsCount: number;
    visitPeriods: {
        morning: { total: number; found: number };
        afternoon: { total: number; found: number };
        night: { total: number; found: number };
    };
    monthlyHistory: number[];
    // Permite preservar campos extras exibidos em /reports
    [key: string]: any;
}

export interface ClosedServiceYearS13Row {
    territoryId: string;
    territoryName: string;
    cityName: string;
    lastCompletedDate: string | null;
    assignments: Array<{
        id: string;
        publisherName: string;
        assignedDate: string;
        completedDate?: string;
    }>;
}

export interface ClosedServiceYear {
    id: string;
    congregationId: string;
    serviceYear: number;
    closedAt: string;
    closedBy: string;
    closedByName: string;
    reportsSnapshot: ClosedServiceYearReportsSnapshot;
    s13Snapshot: {
        rows: ClosedServiceYearS13Row[];
    };
}

export function getClosedServiceYearDocId(congregationId: string, serviceYear: number): string {
    return `${congregationId}_${serviceYear}`;
}

export async function getClosedServiceYear(
    congregationId: string,
    serviceYear: number
): Promise<ClosedServiceYear | null> {
    const docId = getClosedServiceYearDocId(congregationId, serviceYear);
    const snap = await getDoc(doc(db, 'closed_service_years', docId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...snap.data() } as ClosedServiceYear;
}

export async function closeServiceYear(
    congregationId: string,
    serviceYear: number,
    payload: Omit<ClosedServiceYear, 'id' | 'congregationId' | 'serviceYear' | 'closedAt'>
): Promise<ClosedServiceYear> {
    const docId = getClosedServiceYearDocId(congregationId, serviceYear);
    const data: ClosedServiceYear = {
        id: docId,
        congregationId,
        serviceYear,
        closedAt: new Date().toISOString(),
        ...payload,
    };
    await setDoc(doc(db, 'closed_service_years', docId), data);
    return data;
}

export async function reopenServiceYear(
    congregationId: string,
    serviceYear: number
): Promise<void> {
    const docId = getClosedServiceYearDocId(congregationId, serviceYear);
    await deleteDoc(doc(db, 'closed_service_years', docId));
}
