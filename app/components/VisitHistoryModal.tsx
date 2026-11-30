// app/components/VisitHistoryModal.tsx
// Modal para exibição do histórico de visitas de um endereço
// Migrado de Supabase para Firebase Firestore (Client SDK)

"use client";

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { db } from '@/lib/firebase';
import { collection, query, where, orderBy, limit, getDocs, doc, getDoc, documentId } from 'firebase/firestore';
import { useAuth } from '@/app/context/AuthContext';
import { useTranslation } from '@/app/context/I18nContext';
import {
    X,
    ThumbsUp,
    ThumbsDown,
    Home,
    Hand,
    Loader2,
    Calendar,
    User,
    Lock,
    LogIn,
    AlertTriangle
} from 'lucide-react';

interface VisitHistoryModalProps {
    addressId: string;
    onClose: () => void;
    address?: string;
    isSharedView?: boolean;
    shareId?: string;
    sharedVisits?: any[];
    congregationType?: 'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE' | null;
}

export default function VisitHistoryModal({ 
    addressId, 
    onClose, 
    address, 
    isSharedView = false, 
    shareId,
    sharedVisits,
    congregationType 
}: VisitHistoryModalProps) {
    const [loading, setLoading] = useState(true);
    const [visits, setVisits] = useState<any[]>([]);
    const [accessState, setAccessState] = useState<'ok' | 'unauthenticated' | 'permission-denied' | 'error'>('ok');
    const { user, congregationId } = useAuth();
    const { t } = useTranslation();
    const [isMounted, setIsMounted] = useState(false);

    useEffect(() => {
        setIsMounted(true);
    }, []);

    useEffect(() => {
        if (!addressId) return;

        const fetchHistory = async () => {
            if (!user) {
                setVisits([]);
                setAccessState('unauthenticated');
                setLoading(false);
                return;
            }

            setLoading(true);
            setAccessState('ok');
            let hadPermissionDenied = false;
            let hadUnexpectedError = false;

            try {
                let rawVisits: any[] = [];

                // 1. Consulta histórico de registros na coleção 'shared_list_snapshots' onde itemId == addressId
                try {
                    const snapRef = collection(db, 'shared_list_snapshots');
                    const snapQuery = query(snapRef, where('itemId', '==', addressId));
                    const snapDocs = await getDocs(snapQuery);

                    snapDocs.docs.forEach(d => {
                        const data = d.data();
                        const payload = data.data || data;
                        const status = payload.visitStatus;
                        if (status && status !== 'none') {
                            const visitDate = payload.lastVisitedAt 
                                || (data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : null)
                                || (data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : null);

                            if (visitDate) {
                                rawVisits.push({
                                    id: d.id,
                                    addressId: addressId,
                                    status: status,
                                    visitDate: visitDate,
                                    notes: payload.notes || payload.observations || '',
                                    userId: payload.lastVisitedBy || payload.userId || null,
                                    publisherName: payload.publisherName || ''
                                });
                            }
                        }
                    });
                } catch (e: any) {
                    console.warn("[VISIT_HISTORY] Error fetching from shared_list_snapshots:", e);
                    if (e?.code === 'permission-denied') hadPermissionDenied = true;
                }

                // 2. Consulta registros de relatórios de visita na coleção 'visits'
                if (isSharedView && sharedVisits) {
                    const visitsForAddr = sharedVisits.filter((v: any) => v.addressId === addressId);
                    rawVisits.push(...visitsForAddr);
                } else {
                    try {
                        const visitsRef = collection(db, 'visits');
                        const q = query(visitsRef, where('addressId', '==', addressId));
                        const snapshot = await getDocs(q);
                        const vList = snapshot.docs.map(d => ({
                            id: d.id,
                            ...d.data()
                        }));
                        rawVisits.push(...vList);
                    } catch (e: any) {
                        console.warn("[VISIT_HISTORY] Error fetching from visits collection:", e);
                        if (e?.code === 'permission-denied') hadPermissionDenied = true;
                        else hadUnexpectedError = true;
                    }
                }

                // 3. Consulta status atual do documento do próprio endereço na coleção 'addresses'
                try {
                    const addrSnap = await getDoc(doc(db, 'addresses', addressId));
                    if (addrSnap.exists()) {
                        const addrData = addrSnap.data();
                        if (addrData.visitStatus && addrData.visitStatus !== 'none') {
                            const dateVal = addrData.lastVisitedAt 
                                || (addrData.updatedAt?.toDate ? addrData.updatedAt.toDate().toISOString() : null)
                                || (addrData.createdAt?.toDate ? addrData.createdAt.toDate().toISOString() : null);

                            if (dateVal) {
                                rawVisits.push({
                                    id: `address-status-${addressId}`,
                                    addressId: addressId,
                                    status: addrData.visitStatus,
                                    visitDate: dateVal,
                                    notes: addrData.observations || '',
                                    userId: addrData.lastVisitedBy || null,
                                    publisherName: addrData.updatedBy || ''
                                });
                            }
                        }
                    }
                } catch (e: any) {
                    console.warn("[VISIT_HISTORY] Could not fetch address document status:", e);
                    if (e?.code === 'permission-denied') hadPermissionDenied = true;
                    else hadUnexpectedError = true;
                }

                // 3. Deduplicar visitas por ID único do documento
                const seenVisitIds = new Set<string>();
                rawVisits = rawVisits.filter((v: any) => {
                    if (!v.id || seenVisitIds.has(v.id)) return false;
                    seenVisitIds.add(v.id);
                    return true;
                });

                // 4. Ordenação local descendente por data da visita
                rawVisits.sort((a: any, b: any) => {
                    const dateA = new Date(a.visitDate || a.createdAt || 0).getTime();
                    const dateB = new Date(b.visitDate || b.createdAt || 0).getTime();
                    return dateB - dateA;
                });

                // Limita a 50
                rawVisits = rawVisits.slice(0, 50);

                // Busca nomes reais para os usuários de forma otimizada
                const userIds = Array.from(new Set(rawVisits.map((v: any) => v.userId).filter(Boolean)));
                const userNamesMap = new Map<string, string>();

                if (userIds.length > 0) {
                    try {
                        const usersRef = collection(db, 'users');
                        const userQuery = query(usersRef, where(documentId(), 'in', userIds.slice(0, 30)));
                        const userSnapshot = await getDocs(userQuery);

                        userSnapshot.docs.forEach(d => {
                            userNamesMap.set(d.id, d.data().name);
                        });
                    } catch (e) {
                        console.warn("[VISIT_HISTORY] Could not fetch real user names:", e);
                    }
                }

                const mergedVisits = rawVisits.map((v: any) => ({
                    ...v,
                    displayName: v.publisherName || v.userName || (v.userId && userNamesMap.get(v.userId)) || '',
                    visitDate: v.visitDate || v.createdAt,
                    observations: v.observations || v.notes || ''
                }));

                setVisits(mergedVisits);
                if (mergedVisits.length === 0) {
                    if (hadPermissionDenied) setAccessState('permission-denied');
                    else if (hadUnexpectedError) setAccessState('error');
                    else setAccessState('ok');
                } else {
                    setAccessState('ok');
                }
            } catch (error: any) {
                console.error("[VISIT_HISTORY] Error fetching from Firestore:", error);
                setAccessState(error?.code === 'permission-denied' ? 'permission-denied' : 'error');
            } finally {
                setLoading(false);
            }
        };

        fetchHistory();
    }, [addressId, isSharedView, user, congregationId, sharedVisits]);

    const getStatusIcon = (status: string) => {
        switch (status) {
            case 'contacted': return <ThumbsUp className="w-4 h-4 text-green-600" />;
            case 'partial': return <AlertTriangle className="w-4 h-4 text-yellow-600" />;
            case 'notContacted': return <ThumbsDown className="w-4 h-4 text-orange-600" />;
            case 'moved': return <Home className="w-4 h-4 text-blue-600" />;
            case 'doNotVisit': return <Hand className="w-4 h-4 text-red-600" />;
            default: return <div className="w-4 h-4 bg-gray-200 rounded-full" />;
        }
    };

    const getStatusLabel = (status: string) => {
        switch (status) {
            case 'contacted': return congregationType === 'TRADITIONAL' ? t('visitHistory.completed') : t('visitHistory.contacted');
            case 'partial': return t('visitHistory.partial');
            case 'notContacted': return t('visitHistory.notContacted');
            case 'moved': return t('visitHistory.moved');
            case 'doNotVisit': return t('visitHistory.doNotVisit');
            default: return status;
        }
    };

    if (!addressId || !isMounted) return null;

    return createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-surface rounded-lg w-full max-w-sm p-4 sm:p-6 shadow-2xl animate-in zoom-in-95 duration-200 flex flex-col max-h-[85vh]">
                <div className="flex justify-between items-center mb-4 shrink-0">
                    <div>
                        <h2 className="text-xl font-bold text-gray-900 dark:text-white">{t('visitHistory.title')}</h2>
                        {address && <p className="text-xs text-gray-500 dark:text-gray-400 font-medium truncate max-w-[200px]">{address}</p>}
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors">
                        <X className="w-5 h-5 text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto pr-1 space-y-2.5">
                    {loading ? (
                        <div className="flex justify-center py-8"><Loader2 className="w-8 h-8 animate-spin text-primary-light/500" /></div>
                    ) : accessState === 'unauthenticated' ? (
                        <div className="text-center py-6 space-y-4">
                            <Lock className="w-12 h-12 mx-auto text-gray-400 dark:text-gray-500" />
                            <div className="space-y-1">
                                <p className="text-gray-900 dark:text-white font-bold">{t('visitHistory.restrictedAccess')}</p>
                                <p className="text-sm text-gray-500 dark:text-gray-400">
                                    {t('visitHistory.loginPrompt')}
                                </p>
                            </div>
                            <button
                                onClick={() => {
                                    const currentUrl = encodeURIComponent(window.location.href);
                                    window.location.href = `/login?callbackUrl=${currentUrl}`;
                                }}
                                className="w-full bg-primary hover:bg-primary-dark active:scale-95 text-white py-3 rounded-lg font-bold text-sm flex items-center justify-center gap-2 transition-all"
                            >
                                <LogIn className="w-4 h-4" />
                                {t('visitHistory.loginButton')}
                            </button>
                        </div>
                    ) : accessState === 'permission-denied' ? (
                        <div className="text-center py-8 space-y-2">
                            <Lock className="w-12 h-12 mx-auto text-gray-400 dark:text-gray-500" />
                            <p className="text-gray-700 dark:text-gray-300 font-medium">
                                {t('visitHistory.permissionDenied')}
                            </p>
                        </div>
                    ) : accessState === 'error' ? (
                        <div className="text-center py-8 space-y-2">
                            <AlertTriangle className="w-12 h-12 mx-auto text-orange-400" />
                            <p className="text-gray-700 dark:text-gray-300 font-medium">
                                {t('visitHistory.loadError')}
                            </p>
                        </div>
                    ) : visits.length === 0 ? (
                        <div className="text-center py-8 opacity-50">
                            <Calendar className="w-12 h-12 mx-auto mb-3 text-gray-400 dark:text-gray-600" />
                            <p className="text-gray-500 dark:text-gray-400 font-medium">{t('visitHistory.noRecords')}</p>
                        </div>
                    ) : (
                        visits.map((visit) => (
                            <div key={visit.id} className="bg-gray-50 dark:bg-slate-800/50 p-3 rounded-lg border border-gray-200 dark:border-slate-700">
                                <div className="flex justify-between items-start mb-2">
                                    <div className="flex items-center gap-2">
                                        <div className={`p-1.5 rounded-lg bg-white dark:bg-slate-800 shadow-sm border border-gray-100 dark:border-slate-700`}>
                                            {getStatusIcon(visit.status)}
                                        </div>
                                        <div>
                                            <p className="font-bold text-gray-900 dark:text-white text-sm">{getStatusLabel(visit.status)}</p>
                                            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                                                {visit.visitDate ? new Date(visit.visitDate).toLocaleDateString() : t('visitHistory.unknownDate')}
                                            </p>
                                        </div>
                                    </div>
                                    {visit.displayName && (
                                        <div className="flex items-center gap-1 text-[10px] bg-white dark:bg-slate-800 px-2 py-1 rounded-full text-gray-500 dark:text-gray-400 font-bold border border-gray-200 dark:border-slate-700">
                                            <User className="w-3 h-3" />
                                            <span className="truncate max-w-[80px] uppercase tracking-wider">{visit.displayName}</span>
                                        </div>
                                    )}
                                </div>
                                {visit.notes && (
                                    <p className="text-sm text-gray-700 dark:text-gray-300 bg-white dark:bg-slate-800 p-2 rounded-lg border border-gray-200 dark:border-slate-700 mt-2 italic">
                                        &quot;{visit.notes}&quot;
                                    </p>
                                )}
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
