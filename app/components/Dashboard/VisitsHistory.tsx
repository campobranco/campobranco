"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useAuth } from "@/app/context/AuthContext";
import { getServiceYear, getServiceYearRange } from "@/lib/serviceYearUtils";
import {
    doc,
    getDoc,
    getDocs,
    collection,
    query,
    where,
    orderBy,
    limit,
    startAfter,
    QueryDocumentSnapshot,
    DocumentData,
    serverTimestamp,
    documentId
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { deleteVisitHistoryMutation, updateVisitHistoryMutation } from "@/lib/contracts/mutations/visitMutations";
import {
    History,
    Calendar,
    User,
    MapPin,
    MoreVertical,
    Pencil,
    Trash2,
    X,
    Check,
    Loader2,
    AlertCircle
} from "lucide-react";

import Link from "next/link";
import { toast } from "sonner";
import ConfirmationModal from "@/app/components/ConfirmationModal";
import DropDownItem from "@/app/components/DropDownItem";
import ActionSheetModal from "@/app/components/ActionSheetModal";
import { VisitsHistoryCardSkeleton } from "@/app/components/Skeleton";
import { useTranslation } from "@/app/context/I18nContext";
export default function VisitsHistory({ scope = 'all', showViewAll = true, serviceYear }: { scope?: 'mine' | 'all', showViewAll?: boolean, serviceYear?: number }) {
    const { t } = useTranslation();
    const { user, congregationId, role, isElder, isServant, profileName, loading: authLoading, congregationType } = useAuth();
    const [visits, setVisits] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [hasError, setHasError] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [menuPosition, setMenuPosition] = useState<{ top: number; right: number } | null>(null);
    const lastDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);

    // Edit Form State
    const [editForm, setEditForm] = useState({
        observations: '',
        status: '',
        visitDate: '',
        publisherName: ''
    });

    const [confirmModal, setConfirmModal] = useState<{
        isOpen: boolean;
        title: string;
        message: string;
        onConfirm: () => void;
        variant?: 'danger' | 'info';
    }>({ isOpen: false, title: '', message: '', onConfirm: () => { } });

    const fetchVisits = useCallback(async (isLoadMore = false) => {
        if (isLoadMore) {
            setLoadingMore(true);
        } else {
            setLoading(true);
            lastDocRef.current = null;
            setHasMore(false);
        }
        try {
            const visitsRef = collection(db, 'visits');
            const pageSize = showViewAll ? 5 : 10;
            const constraints: any[] = [];

            if (congregationId) {
                constraints.push(where('congregationId', '==', congregationId));
            } else if (role !== 'ADMIN') {
                setVisits([]);
                setLoading(false);
                setLoadingMore(false);
                return;
            }

            if (scope === 'mine' && user?.uid) {
                constraints.push(where('userId', '==', user.uid));
            } else if (scope === 'all' && role !== 'ADMIN' && !isElder && !isServant && user?.uid) {
                constraints.push(where('userId', '==', user.uid));
            }

            // Na página completa (Ver Tudo), restringe ao Ano de Serviço selecionado (ou atual)
            if (!showViewAll) {
                const { start, end } = getServiceYearRange(serviceYear ?? getServiceYear());
                constraints.push(where('visitDate', '>=', start.toISOString()));
                constraints.push(where('visitDate', '<=', end.toISOString()));
            }

            constraints.push(orderBy('visitDate', 'desc'));
            if (isLoadMore && lastDocRef.current) {
                constraints.push(startAfter(lastDocRef.current));
            }
            constraints.push(limit(pageSize + 1));

            const q = query(visitsRef, ...constraints);
            const querySnapshot = await getDocs(q);
            const docs = querySnapshot.docs;
            const hasNextPage = docs.length > pageSize;
            const pageDocs = docs.slice(0, pageSize);

            setHasMore(!showViewAll && hasNextPage);
            lastDocRef.current = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null;

            const myName = (profileName || user?.displayName || '').trim().toLowerCase();
            const filteredVisits = pageDocs
                .map(d => ({ id: d.id, ...d.data() }))
                .filter((v: any) => {
                    if (scope === 'mine' && myName && v.publisherName) {
                        return String(v.publisherName).trim().toLowerCase() === myName;
                    }
                    return true;
                });

            // 3. Fetch Related Names manually
            const addressIds = Array.from(new Set(filteredVisits.map((v: any) => v.addressId).filter(id => !!id)));
            const userIds = Array.from(new Set(filteredVisits.map((v: any) => v.userId).filter(id => !!id)));

            const addressMap: Record<string, string> = {};
            const userMap: Record<string, string> = {};

            // Fetch addresses (limite de 30 para 'in' no firestore, sem filtro extra para não exigir índice composto)
            if (addressIds.length > 0) {
                const chunkedAddressIds = [];
                for (let i = 0; i < addressIds.length; i += 30) {
                    chunkedAddressIds.push(addressIds.slice(i, i + 30));
                }

                await Promise.all(chunkedAddressIds.map(async (chunk) => {
                    const qAddr = query(
                        collection(db, 'addresses'),
                        where(documentId(), 'in', chunk)
                    );
                    const addrSnap = await getDocs(qAddr);
                    addrSnap.forEach(docSnap => addressMap[docSnap.id] = docSnap.data().street);
                }));
            }

            // Fetch users
            if (user?.uid) {
                userMap[user.uid] = profileName || t('dashboard.youLabel');
            }
            if (userIds.length > 0 && (isElder || isServant || role === 'ADMIN')) {
                const chunkedUserIds = [];
                for (let i = 0; i < userIds.length; i += 30) {
                    chunkedUserIds.push(userIds.slice(i, i + 30));
                }

                try {
                    await Promise.all(chunkedUserIds.map(async (chunk) => {
                        const qUser = query(
                            collection(db, 'users'),
                            where(documentId(), 'in', chunk)
                        );
                        const userSnap = await getDocs(qUser);
                        userSnap.forEach(docSnap => {
                            const data = docSnap.data();
                            const fetchedName = data.name || data.profileName;
                            if (fetchedName) {
                                userMap[docSnap.id] = fetchedName;
                            }
                        });
                    }));
                } catch (userErr) {
                    console.warn("Não foi possível resolver nomes na coleção users:", userErr);
                }
            }

            const mergedVisits = filteredVisits.map((v: any) => {
                const addressId = v.addressId;
                const userId = v.userId;
                const visitDate = v.visitDate;

                return {
                    ...v,
                    addressStreet: addressMap[addressId] || t('dashboard.visitsHistory.unknownLocation'),
                    displayName: v.publisherName || v.userName || userMap[userId] || '',
                    sortDate: visitDate?.toDate ? visitDate.toDate() : (visitDate ? new Date(visitDate) : new Date(0)),
                    observations: v.notes || ''
                };
            });

            if (isLoadMore) {
                setVisits(prev => [...prev, ...mergedVisits]);
            } else {
                setVisits(mergedVisits);
            }

        } catch (error) {
            console.error("Error fetching visits:", error);
            setHasError(true);
        } finally {
            setLoading(false);
            setLoadingMore(false);
        }
    }, [congregationId, isElder, isServant, role, user?.uid, user?.displayName, profileName, scope, showViewAll, serviceYear, t]);

    // Timeout for safety
    useEffect(() => {
        if (!loading) return;

        const timer = setTimeout(() => {
            if (loading) {
                console.warn("VisitsHistory fetch timed out");
                setHasError(true);
                setLoading(false);
            }
        }, 12000); // 12 seconds buffer

        return () => clearTimeout(timer);
    }, [loading]);

    useEffect(() => {
        // Wait for auth to resolve
        if (authLoading) return;

        if (!user) {
            setLoading(false);
            return;
        }

        // Only fetch if we have a role assigned (meaning profile sync completed)
        if (role) {
            setHasError(false);
            fetchVisits();
        }
    }, [user, congregationId, role, fetchVisits, authLoading]);

    // Close menu on click outside
    useEffect(() => {
        const handleClickOutside = () => setOpenMenuId(null);
        if (openMenuId) {
            window.addEventListener('click', handleClickOutside);
        }
        return () => window.removeEventListener('click', handleClickOutside);
    }, [openMenuId]);

    const handleDelete = async (visit: any) => {
        setConfirmModal({
            isOpen: true,
            title: t('dashboard.visitsHistory.deleteConfirmTitle'),
            message: t('dashboard.visitsHistory.deleteConfirmMessage'),
            variant: 'danger',
            onConfirm: async () => {
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
                try {
                    const res = await deleteVisitHistoryMutation({ visitId: visit.id });
                    if (!res.success) throw new Error(res.message);

                    // Remove from state
                    setVisits(prev => prev.filter(v => v.id !== visit.id));
                    toast.success(t('dashboard.visitsHistory.deleteSuccess'));
                } catch (error) {
                    console.error("Error deleting visit:", error);
                    toast.error(t('dashboard.visitsHistory.deleteError'));
                }
            }
        });
    };

    const startEdit = (visit: any) => {
        setEditingId(visit.id);
        const d = visit.date instanceof Date && !isNaN(visit.date.getTime()) ? visit.date : new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const localDateTime = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
        setEditForm({
            observations: visit.observations || '',
            status: visit.status || '',
            visitDate: localDateTime,
            publisherName: visit.userName || visit.publisherName || ''
        });
    };

    const cancelEdit = () => {
        setEditingId(null);
        setEditForm({ observations: '', status: '', visitDate: '', publisherName: '' });
    };

    const saveEdit = async (visit: any) => {
        try {
            const isoDate = editForm.visitDate ? new Date(editForm.visitDate).toISOString() : undefined;
            const trimmedPublisher = editForm.publisherName.trim();
            const res = await updateVisitHistoryMutation({
                visitId: visit.id,
                notes: editForm.observations,
                status: editForm.status,
                visitDate: isoDate,
                publisherName: trimmedPublisher
            });
            if (!res.success) throw new Error(res.message);

            // Update State
            setVisits(prev => prev.map(v => {
                if (v.id === visit.id) {
                    return {
                        ...v,
                        observations: editForm.observations,
                        status: editForm.status,
                        date: editForm.visitDate ? new Date(editForm.visitDate) : v.date,
                        userName: trimmedPublisher,
                        publisherName: trimmedPublisher
                    };
                }
                return v;
            }));

            setEditingId(null);
        } catch (error) {
            console.error("Error updating visit:", error);
            toast.error(t('dashboard.visitsHistory.updateError'));
        }
    };

    const formatDate = (date: Date) => {
        if (!date || isNaN(date.getTime())) return t('dashboard.visitsHistory.invalidDate');
        return new Intl.DateTimeFormat('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit'
        }).format(date);
    };

    const getStatusLabel = (status: string) => {
        const isTraditional = congregationType === 'TRADITIONAL';
        switch (status) {
            case 'contacted': return { label: t('dashboard.visitsHistory.statusContacted'), color: 'bg-green-50 text-green-700 border border-green-500 dark:bg-green-900/20 dark:border-green-600 dark:text-green-400' };
            case 'notContacted': return { label: t('dashboard.visitsHistory.statusNotContactedShort'), color: 'bg-orange-50 text-orange-600 border border-orange-500 dark:bg-orange-900/20 dark:border-orange-600 dark:text-orange-400' };
            case 'moved': return { label: t('dashboard.visitsHistory.statusMoved'), color: 'bg-blue-50 text-blue-600 border border-blue-500 dark:bg-blue-900/20 dark:border-blue-600 dark:text-blue-400' };
            case 'doNotVisit': return { label: t('dashboard.visitsHistory.statusDoNotVisit'), color: 'bg-red-50 text-red-600 border border-red-500 dark:bg-red-900/20 dark:border-red-600 dark:text-red-400' };
            case 'partial': return { label: t('dashboard.visitsHistory.statusPartial'), color: 'bg-gray-50 text-gray-600 border border-gray-300 dark:bg-gray-800 dark:border-gray-600 dark:text-gray-400' };
            default: return { label: status, color: 'bg-gray-50 text-gray-600 border border-gray-300 dark:bg-gray-800 dark:border-gray-600 dark:text-gray-400' };
        }
    };

    if (loading) return <VisitsHistoryCardSkeleton />;

    if (hasError) return (
        <div className="bg-surface p-6 rounded-lg shadow-sm border border-surface-border h-46 flex flex-col items-center justify-center text-center">
            <AlertCircle className="w-8 h-8 text-orange-400 mb-2" />
            <p className="text-sm font-bold text-main">{t('dashboard.visitsHistory.loadingSlow')}</p>
            <p className="text-[10px] text-muted mb-4 px-4">{t('dashboard.visitsHistory.connectionHint')}</p>
            <button
                onClick={() => {
                    setHasError(false);
                    setLoading(true);
                    fetchVisits();
                }}
                className="bg-primary hover:bg-primary-dark text-white text-xs font-bold py-2 px-6 rounded-full transition-colors flex items-center gap-2"
            >
                {t('dashboard.visitsHistory.tryAgain')}
            </button>
        </div>
    );

    // if (visits.length === 0) return null; // MOVED: Render empty state inside return

    return (
        <div className="bg-surface p-4 sm:p-6 rounded-lg shadow-sm border border-surface-border">
            <div className="flex items-center justify-between gap-2 mb-6">
                <div className="flex items-center gap-2 min-w-0">
                    <History className="w-5 h-5 text-purple-600 dark:text-purple-400 shrink-0" />
                    <div className="min-w-0">
                        <h3 className="font-bold text-main leading-tight">{t('dashboard.visitsHistory.title')}</h3>
                        {visits.length > 0 && showViewAll && (
                            <span className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mt-0.5">{t('dashboard.visitsHistory.last4')}</span>
                        )}
                    </div>
                </div>
                {showViewAll && (
                    <Link
                        href={`/dashboard/history?scope=${scope}`}
                        className="text-[10px] font-extrabold text-purple-600 uppercase tracking-widest hover:text-purple-700 transition-colors bg-purple-50 px-3 py-1.5 rounded-full text-center whitespace-nowrap shrink-0"
                    >
                        {t('dashboard.visitsHistory.viewAll')}
                    </Link>
                )}
            </div>

            {visits.length === 0 ? (
                <div className="text-center py-6 opacity-50">
                    <p className="text-sm text-gray-400">
                        {loading ? t('dashboard.visitsHistory.loadingHistory') : t('dashboard.visitsHistory.empty')}
                    </p>
                    {(role === 'ADMIN' || isElder) && !loading && (
                        <p className="text-[10px] text-gray-300 mt-2 uppercase">{t('dashboard.visitsHistory.checkCongregationHint')}</p>
                    )}
                </div>
            ) : (
                <div className="space-y-4">
                    {visits.map((visit) => (
                        <div key={visit.id} className="p-4 rounded-lg bg-background border border-surface-border hover:border-purple-200 dark:hover:border-purple-800 transition-colors group">

                            {editingId === visit.id ? (
                                // EDIT MODE
                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <h4 className="font-bold text-main text-sm">{t('dashboard.visitsHistory.editVisitTitle')}</h4>
                                        <button onClick={cancelEdit} className="p-1 rounded-full hover:bg-gray-200 dark:hover:bg-gray-700">
                                            <X className="w-4 h-4 text-muted" />
                                        </button>
                                    </div>

                                    <div>
                                        <label className="text-[10px] font-bold text-muted uppercase">{t('dashboard.visitsHistory.resultLabel')}</label>
                                        <select
                                            className="w-full mt-1 p-2 rounded-lg border border-surface-border text-sm bg-surface text-main"
                                            value={editForm.status}
                                            onChange={e => setEditForm({ ...editForm, status: e.target.value })}
                                        >
                                            <option value="contacted">{t('dashboard.visitsHistory.statusContacted')}</option>
                                            <option value="notContacted">{t('dashboard.visitsHistory.statusNotContacted')}</option>
                                            <option value="moved">{t('dashboard.visitsHistory.statusMoved')}</option>
                                            <option value="doNotVisit">{t('dashboard.visitsHistory.statusDoNotVisit')}</option>
                                        </select>
                                    </div>

                                    <div>
                                        <label className="text-[10px] font-bold text-muted uppercase">{t('dashboard.visitsHistory.observationsLabel')}</label>
                                        <input
                                            type="text"
                                            className="w-full mt-1 p-2 rounded-lg border border-surface-border text-sm bg-surface text-main"
                                            value={editForm.observations}
                                            onChange={e => setEditForm({ ...editForm, observations: e.target.value })}
                                        />
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div>
                                            <label className="text-[10px] font-bold text-muted uppercase">Data e Hora</label>
                                            <input
                                                type="datetime-local"
                                                className="w-full mt-1 p-2 rounded-lg border border-surface-border text-sm bg-surface text-main"
                                                value={editForm.visitDate}
                                                onChange={e => setEditForm({ ...editForm, visitDate: e.target.value })}
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[10px] font-bold text-muted uppercase">Responsável pela Visita</label>
                                            <input
                                                type="text"
                                                className="w-full mt-1 p-2 rounded-lg border border-surface-border text-sm bg-surface text-main"
                                                value={editForm.publisherName}
                                                onChange={e => setEditForm({ ...editForm, publisherName: e.target.value })}
                                            />
                                        </div>
                                    </div>

                                    <button
                                        onClick={() => saveEdit(visit)}
                                        className="w-full bg-purple-600 text-white font-bold text-xs py-2 rounded-lg flex items-center justify-center gap-2"
                                    >
                                        <Check className="w-3 h-3" />
                                        {t('dashboard.visitsHistory.saveChanges')}
                                    </button>
                                </div>
                            ) : (
                                // VIEW MODE
                                <>
                                    <div className="flex items-start justify-between mb-2">
                                        <div>
                                            <div className="flex items-center gap-2 mb-1">
                                                <span className={`px-2 py-0.5 rounded-lg text-[9px] font-black uppercase tracking-wider ${getStatusLabel(visit.status).color}`}>
                                                    {getStatusLabel(visit.status).label}
                                                </span>
                                                <span className="text-[10px] text-muted font-medium">
                                                    {formatDate(visit.sortDate)}
                                                </span>
                                            </div>
                                            <h4 className="font-bold text-main text-sm">{visit.addressNumber ? `${visit.addressStreet}, ${visit.addressNumber}` : visit.addressStreet}</h4>
                                        </div>

                                        <div>
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                                    const BOTTOM_NAV_HEIGHT = 80;
                                                    const MENU_HEIGHT = 100;
                                                    const spaceBelow = window.innerHeight - rect.bottom - BOTTOM_NAV_HEIGHT;
                                                    const top = spaceBelow >= MENU_HEIGHT
                                                        ? rect.bottom + 4
                                                        : rect.top - MENU_HEIGHT - 4;
                                                    setMenuPosition({ top, right: window.innerWidth - rect.right });
                                                    setOpenMenuId(openMenuId === visit.id ? null : visit.id);
                                                }}
                                                className="p-1.5 text-muted hover:text-main hover:bg-surface rounded-lg transition-all shadow-sm"
                                            >
                                                <MoreVertical className="w-4 h-4" />
                                            </button>

                                            <ActionSheetModal
                                                isOpen={openMenuId === visit.id}
                                                onClose={() => setOpenMenuId(null)}
                                                title={visit.addressStreet || visit.street || t('dashboard.visitsHistory.title')}
                                            >
                                                <DropDownItem
                                                    size="lg"
                                                    icon={Pencil}
                                                    label={t('dashboard.visitsHistory.editRecord')}
                                                    variant="primary"
                                                    onClick={() => {
                                                        startEdit(visit);
                                                        setOpenMenuId(null);
                                                    }}
                                                />
                                                <DropDownItem
                                                    size="lg"
                                                    icon={Trash2}
                                                    label={t('dashboard.visitsHistory.deleteRecord')}
                                                    variant="danger"
                                                    onClick={() => {
                                                        handleDelete(visit);
                                                        setOpenMenuId(null);
                                                    }}
                                                />
                                            </ActionSheetModal>
                                        </div>
                                    </div>

                                    {visit.observations && (
                                        <p className="text-xs text-muted bg-surface p-2 rounded-lg border border-surface-border italic">
                                            &quot;{visit.observations}&quot;
                                        </p>
                                    )}

                                    <div className="mt-2 flex items-center gap-1">
                                        <User className="w-3 h-3 text-gray-300" />
                                        <span className="text-[10px] text-gray-400 font-bold">
                                            {visit.displayName}
                                        </span>
                                    </div>
                                </>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {/* Botão de paginação (Carregar mais 10) na página completa */}
            {!showViewAll && hasMore && (
                <div className="pt-3 flex justify-center">
                    <button
                        type="button"
                        onClick={() => fetchVisits(true)}
                        disabled={loadingMore}
                        className="px-5 py-2 rounded-full bg-surface border border-surface-border text-xs font-bold text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                    >
                        {loadingMore ? t('common.loading') : t('common.loadMore')}
                    </button>
                </div>
            )}

            {/* Confirmation Modal */}
            <ConfirmationModal
                isOpen={confirmModal.isOpen}
                onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
                onConfirm={confirmModal.onConfirm}
                title={confirmModal.title}
                description={confirmModal.message}
                variant={confirmModal.variant}
            />
        </div>
    );
}
