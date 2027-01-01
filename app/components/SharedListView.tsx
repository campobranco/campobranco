"use client";

import { useEffect, useState, useRef, Suspense } from 'react';
import { openExternalUrl } from '@/lib/open-external-url';
// Supabase removido — operações agora passam pelos serviços de cliente
import { getSharedListWithData, pickLatestVisitByAddress } from '@/lib/contracts/queries/sharedListQueries';
import { updateSharedListProgressMutation } from '@/lib/contracts/mutations/sharedListMutations';
import { returnMapMutation, returnTerritoryMutation, acceptResponsibilityMutation } from '@/lib/contracts/mutations/territoryMutations';
import { reportVisitMutation, deleteVisitMutation, markAllAsWorkedMutation, saveVisitMarksMutation, removeStudentMutation } from '@/lib/contracts/mutations/visitMutations';
import { cardVisitStatus } from '@/lib/utils/doNotVisit';
import { marksFeedback, studentSafeStatus } from '@/lib/domain/addressMarks';
import { sanitizeUrl } from '@/lib/validation';
import { resolveNavigationLinks } from '@/lib/map-links';
import { SharePageSkeleton } from '@/app/components/Skeleton';
import {
    Map as MapIcon,
    Loader2,
    MapPin,
    Building2,
    ChevronRight,
    Share2,
    Repeat,
    CheckCircle2,
    CheckCircle,
    Navigation,
    History as HistoryIcon,
    Calendar,
    User,
    Hand,
    GraduationCap
} from 'lucide-react';
import VisitReportModal from '@/app/components/VisitReportModal';
import VisitHistoryModal from '@/app/components/VisitHistoryModal';
import TerritoryHistoryModal from '@/app/components/TerritoryHistoryModal';
import ConfirmationModal from '@/app/components/ConfirmationModal';
import DropDownItem from '@/app/components/DropDownItem';
import ActionSheetModal from '@/app/components/ActionSheetModal';
import { toast } from 'sonner';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/app/context/AuthContext';
import { useTranslation } from '@/app/context/I18nContext';
import BottomNav from '@/app/components/BottomNav';

interface SharedList {
    type: 'address' | 'city' | 'territory';
    items: string[];
    context?: any;
    congregationId?: string;
    cityId?: string;
    territoryId?: string;
    createdAt?: any;
    assignedTo?: string;
    assignedName?: string;
    status?: string;
    expiresAt?: any;
}

interface SharedListViewProps {
    id?: string;
}

export default function SharedListView({ id: propId }: SharedListViewProps) {
    const searchParams = useSearchParams();
    const id = propId || searchParams.get('id');
    const { user, profileName, role, congregationId: userCongregationId, congregationType: userCongregationType } = useAuth();
    const { t } = useTranslation();
    // Última versão de t para o efeito de carga, sem refazer a busca ao trocar de idioma
    const tRef = useRef(t);
    useEffect(() => { tRef.current = t; }, [t]);
    const router = useRouter();
    const shareToken = searchParams.get('t');

    const [loading, setLoading] = useState(true);
    const [returning, setReturning] = useState(false);
    const [error, setError] = useState('');
    const [listData, setListData] = useState<SharedList | null>(null);
    const [items, setItems] = useState<any[]>([]);
    const [isResponsibilityModalOpen, setIsResponsibilityModalOpen] = useState(false);
    const [accepting, setAccepting] = useState(false);
    const isMapCongregationManager = !!listData?.congregationId && userCongregationId === listData.congregationId && (role === 'ANCIAO' || role === 'SERVO' || role === 'SC');
    const canReturn = !!user && (user.uid === listData?.assignedTo || role === 'ADMIN' || isMapCongregationManager);
    const isReturned = listData?.status === 'completed';

    // Modals State
    const [visitingItem, setVisitingItem] = useState<any | null>(null);
    const [viewingHistoryItem, setViewingHistoryItem] = useState<any | null>(null);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [confirmModal, setConfirmModal] = useState<{
        isOpen: boolean;
        title: string;
        message: string;
        onConfirm: () => void;
        variant?: 'danger' | 'info';
    }>({ isOpen: false, title: '', message: '', onConfirm: () => { } });
    const [mapSelectionItem, setMapSelectionItem] = useState<any | null>(null);
    const [listCongregationType, setListCongregationType] = useState<'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE' | null>(null);
    const congregationType = listCongregationType || userCongregationType || null;

    // Recarrega o link quando uma marcação muda as contagens
    const [reloadKey, setReloadKey] = useState(0);

    // Stats
    const [addressCounts, setAddressCounts] = useState<Record<string, number>>({});
    const [processedCounts, setProcessedCounts] = useState<Record<string, number>>({});
    const [globalStats, setGlobalStats] = useState({
        total: 0,
        processed: 0,
        contacted: 0,
        partial: 0,
        notContacted: 0,
        moved: 0,
        doNotVisit: 0,
        contested: 0
    });
    const [returnValidationModal, setReturnValidationModal] = useState<{
        isOpen: boolean;
        hasUnworked: boolean;
        isConfirmed: boolean;
    }>({ isOpen: false, hasUnworked: false, isConfirmed: false });

    useEffect(() => {
        const fetchList = async () => {
            if (!id) {
                setError(tRef.current('sharedList.missingIdError'));
                setLoading(false);
                return;
            }

            try {
                console.log(`Buscando detalhes do link ${id} via API...`);
                const resData = await getSharedListWithData(id, shareToken ?? null);

                if (!resData.success) {
                    if (resData.status === 404) setError(tRef.current('sharedList.notFoundError'));
                    else if (resData.status === 410) setError(tRef.current('sharedList.expiredError'));
                    else setError(resData.error || tRef.current('sharedList.loadError'));
                    setLoading(false);
                    return;
                }

                const { list, items: fetchedItems, visits, congregationType: type } = resData as any;

                setListData(list as any);
                setListCongregationType(type || null);

                // Show responsibility modal if no one is assigned, list is active, and user IS logged in
                const hasResponsible = list.assignedTo || list.assignedName;
                if (!hasResponsible && list.status !== 'completed' && user && reloadKey === 0) {
                    setIsResponsibilityModalOpen(true);
                }

                // 2. Process Results (Visits) - sempre usa a visita mais recente por endereço
                const latestVisitsByAddress = pickLatestVisitByAddress(visits || []);

                // 3. Merge Items with Results
                const mainItemIds = list.items || [];
                const mergedItems = (fetchedItems || [])
                    .filter((item: any) => mainItemIds.includes(item.itemId || item.id))
                    .map((item: any) => {
                        const sourceData = item.data || item;
                        const actualId = item.itemId || item.id;
                        const result = latestVisitsByAddress.get(actualId);
                        const resolvedStatus = studentSafeStatus(sourceData, cardVisitStatus(sourceData.visitStatus || item.visitStatus, result?.status));
                        return {
                            ...item,
                            ...sourceData,
                            id: actualId,
                            completed: resolvedStatus === 'contacted',
                            visitStatus: resolvedStatus,
                            visitNotes: result?.notes || '',
                            publisherName: result ? result.publisherName || result.userName || '' : undefined,
                            inactivatedAt: sourceData.inactivatedAt
                        };
                    })
                    .sort((a: any, b: any) => {
                        return mainItemIds.indexOf(a.id) - mainItemIds.indexOf(b.id);
                    });

                // Deduplicate by id to prevent React "duplicate key" warning
                // when list.items in Firestore contains the same id more than once.
                const seenIds = new Set<string>();
                const uniqueItems = mergedItems.filter((item: any) => {
                    if (seenIds.has(item.id)) return false;
                    seenIds.add(item.id);
                    return true;
                });

                setItems(uniqueItems);

                // 4. Calculate Counts and Stats
                if (list.type === 'territory' || list.type === 'address') {
                    let allAddresses: any[] = [];
                    
                    if (list.type === 'territory') {
                        if (fetchedItems && fetchedItems.length > 0) {
                            const territoryIds = (list.items || []);
                            const rawAddresses = fetchedItems.filter((item: any) => {
                                const sourceData = item.data || item;
                                const tId = sourceData.territoryId;
                                const isAddressType = item.type === 'address' || sourceData.street !== undefined;
                                return isAddressType && tId && (territoryIds.includes(tId) || tId === list.territoryId);
                            }).map((item: any) => ({
                                ...(item.data || item),
                                id: item.itemId || item.id
                            }));

                            // Deduplicação estrita por ID do endereço e filtro de endereços ativos (isActive !== false)
                            const seenIds = new Set<string>();
                            allAddresses = rawAddresses.filter((addr: any) => {
                                const addrId = addr.id || addr.itemId;
                                if (!addrId || seenIds.has(addrId)) return false;
                                if (addr.isActive === false) return false;
                                seenIds.add(addrId);
                                return true;
                            });
                        }
                    } else {
                        // For 'address' type, the items themselves are the addresses
                        allAddresses = mergedItems.filter((addr: any) => addr.isActive !== false);
                    }

                    const counts: Record<string, number> = {};
                    const procCounts: Record<string, number> = {};
                    const stats = {
                        total: 0,
                        processed: 0,
                        contacted: 0,
                        partial: 0,
                        notContacted: 0,
                        moved: 0,
                        doNotVisit: 0,
                        contested: 0
                    };

                    allAddresses.forEach((addr: any) => {
                        if (addr.isActive !== false) {
                            const tId = addr.territoryId;
                            if (tId && list.type === 'territory') counts[tId] = (counts[tId] || 0) + 1;
                            stats.total++;

                            const result = latestVisitsByAddress.get(addr.id);
                            const currentStatus = result?.status || addr.visitStatus || 'none';

                            if (currentStatus && currentStatus !== 'none') {
                                stats.processed++;
                                if (tId && list.type === 'territory') procCounts[tId] = (procCounts[tId] || 0) + 1;
                                
                                if (currentStatus === 'contacted') stats.contacted++;
                                else if (currentStatus === 'partial') stats.partial++;
                                else if (currentStatus === 'notContacted') stats.notContacted++;
                                else if (currentStatus === 'moved') stats.moved++;
                                else if (currentStatus === 'doNotVisit') stats.doNotVisit++;
                                else if (currentStatus === 'contested') stats.contested++;
                            }
                        }
                    });

                    if (list.type === 'territory') {
                        setAddressCounts(counts);
                        setProcessedCounts(procCounts);
                    }
                    setGlobalStats(stats);
                    const computedProgress = stats.total > 0 ? Math.round((stats.processed / stats.total) * 100) : 0;
                    if (stats.total > 0 && list.progress !== computedProgress && list.status !== 'completed') {
                        updateSharedListProgressMutation(id, computedProgress).catch(() => {});
                    }
                }
            } catch (err) {
                console.error("Fetch Shared List Error:", err);
                setError(tRef.current('sharedList.fetchError'));
            } finally {
                setLoading(false);
            }
        };

        if (id) fetchList();
    }, [id, user, shareToken, reloadKey]);

    const performReturnMapExecution = async () => {
        if (!id || !user) return;
        setReturning(true);
        try {
            const resData = await returnMapMutation({ 
                shareId: id as string,
                userId: user.uid,
                userName: profileName || t('sharedList.unnamedBrother'),
                userCongregationId: listData?.congregationId || '',
                currentUserRole: role || null
            });
            if (!resData.success) throw new Error(resData.message || t('sharedList.returnMapError'));
            toast.success(t('sharedList.returnMapSuccess'));
            window.location.reload();
        } catch (e: any) {
            console.error(e);
            toast.error(e.message || t('sharedList.returnMapError'));
            setReturning(false);
        }
    };

    const handleReturnMap = async () => {
        if (!id || !user) return;

        if (!canReturn) {
            toast.error(t('sharedList.onlyResponsibleCanReturn'));
            return;
        }

        // Verifica se há responsável designado para o mapa. Se não, bloqueia a devolução e avisa
        const hasResponsible = listData?.assignedTo || listData?.assignedName;
        if (!hasResponsible) {
            toast.error(t('sharedList.acceptToReturnError'));
            setIsResponsibilityModalOpen(true);
            return;
        }

        // Se for congregação TRADITIONAL
        if (congregationType === 'TRADITIONAL') {
            // Conta quantos endereços ATIVOS existem
            // E quantos NÃO estão com status 'contacted' (ou seja, não trabalhados ou parciais)
            // Lembre-se: 'contacted' é o status final trabalhado (exibido como Concluído). 
            // 'partial' e 'none' não contam como totalmente concluídos.
            const totalActive = items.filter(item => item.isActive !== false).length;
            const workedActive = items.filter(item => item.isActive !== false && item.visitStatus === 'contacted').length;
            const hasUnworked = workedActive < totalActive;

            if (hasUnworked) {
                setReturnValidationModal({
                    isOpen: true,
                    hasUnworked: true,
                    isConfirmed: false
                });
                return;
            }
        }

        setConfirmModal({
            isOpen: true,
            title: t('sharedList.returnMapTitle'),
            message: t('sharedList.returnMapConfirm'),
            variant: 'info',
            onConfirm: async () => {
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
                await performReturnMapExecution();
            }
        });
    };

    const performReturnTerritoryExecution = async (territoryId: string, territoryName: string) => {
        setItems(prev => prev.map(item =>
            item.id === territoryId ? { ...item, visitStatus: 'completed' } : item
        ));
        try {
            const resData = await returnTerritoryMutation({ 
                shareId: id as string, 
                territoryId, 
                userId: user?.uid || '',
                userName: profileName || '',
                userCongregationId: listData?.congregationId || '',
                currentUserRole: role || null,
                undo: false 
            });
            if (!resData.success) throw new Error(resData.message || t('sharedList.returnTerritoryError'));
            toast.success(t('sharedList.returnTerritorySuccess', { name: territoryName }));
        } catch (e: any) {
            console.error(e);
            toast.error(e.message || t('sharedList.syncReturnError'));
            setItems(prev => prev.map(item =>
                item.id === territoryId ? { ...item, visitStatus: 'active' } : item
            ));
        }
    };

    const [pendingTerritoryInfo, setPendingTerritoryInfo] = useState<{ id: string, name: string } | null>(null);

    const handleReturnTerritory = async (territoryId: string, territoryName: string) => {
        if (!canReturn) {
            toast.error(t('sharedList.onlyResponsibleCanReturn'));
            return;
        }
        // Se for congregação TRADITIONAL
        if (congregationType === 'TRADITIONAL') {
            // Em uma lista do tipo 'city' (onde temos múltiplos territórios), o array 'items' contém os territórios.
            // Para saber se todos os endereços daquele território específico foram trabalhados,
            // precisamos consultar a quantidade total de endereços cadastrados ativos versus o processado para aquele território.
            const totalAddr = addressCounts[territoryId] || 0;
            const workedAddr = processedCounts[territoryId] || 0;
            const hasUnworked = workedAddr < totalAddr;

            if (hasUnworked) {
                setPendingTerritoryInfo({ id: territoryId, name: territoryName });
                setReturnValidationModal({
                    isOpen: true,
                    hasUnworked: true,
                    isConfirmed: false
                });
                return;
            }
        }

        setConfirmModal({
            isOpen: true,
            title: t('sharedList.returnTerritoryTitle'),
            message: t('sharedList.returnTerritoryConfirm', { name: territoryName }),
            variant: 'info',
            onConfirm: async () => {
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
                await performReturnTerritoryExecution(territoryId, territoryName);
            }
        });
    };

    const handleUndoReturnTerritory = async (territoryId: string, territoryName: string) => {
        if (!canReturn) {
            toast.error(t('sharedList.onlyResponsibleCanUndo'));
            return;
        }
        setConfirmModal({
            isOpen: true,
            title: t('sharedList.undoReturnTitle'),
            message: t('sharedList.undoReturnConfirm', { name: territoryName }),
            variant: 'info',
            onConfirm: async () => {
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
                setItems(prev => prev.map(item =>
                    item.id === territoryId ? { ...item, visitStatus: 'active' } : item
                ));
                try {
                    const resData = await returnTerritoryMutation({ 
                        shareId: id as string, 
                        territoryId, 
                        userId: user?.uid || '',
                        userName: profileName || '',
                        userCongregationId: listData?.congregationId || '',
                        currentUserRole: role || null,
                        undo: true 
                    });
                    if (!resData.success) throw new Error(resData.error || t('sharedList.undoError'));
                    if (listData?.status === 'completed') {
                        setListData(prev => prev ? { ...prev, status: 'active' } : null);
                        toast.success(t('sharedList.mapReactivated'));
                    } else {
                        toast.success(t('sharedList.undoSuccess', { name: territoryName }));
                    }
                } catch (e: any) {
                    console.error(e);
                    toast.error(e.message || t('sharedList.undoActionError'));
                    setItems(prev => prev.map(item =>
                        item.id === territoryId ? { ...item, visitStatus: 'completed' } : item
                    ));
                }
            }
        });
    };

    const handleAcceptResponsibility = async () => {
        if (!user) {
            const redirectPath = `/share?id=${id}${shareToken ? `&t=${encodeURIComponent(shareToken)}` : ''}`;
            router.push(`/login?redirect=${encodeURIComponent(redirectPath)}`);
            return;
        }
        if (!id) return;
        setAccepting(true);
        try {
            const resData = await acceptResponsibilityMutation({
                shareId: id,
                userId: user.uid,
                userName: profileName || t('sharedList.unnamedBrother'),
                userCongregationId: listData?.congregationId || ''
            });
            
            if (!resData.success) {
                throw new Error(resData.message || t('sharedList.acceptResponsibilityError'));
            }
            window.location.reload();
        } catch (e: any) {
            console.error("Error accepting responsibility:", e);
            toast.error(e.message || t('sharedList.acceptResponsibilityError'));
        } finally {
            setAccepting(false);
        }
    };

    const handleSaveVisit = async (data: any) => {
        if (!visitingItem || !id) return;
        // Visita já registrada não recebe o nome de quem edita
        const userName = data.publisherName ||
            (visitingItem.publisherName !== undefined ? '' : profileName || t('sharedList.visitorFallback'));
        const savedItem = visitingItem;
        // Sem resultado: só a transição de revisita para estudante, sem visita no histórico
        if (data.status) {
            setItems(prev => prev.map(item =>
                item.id === savedItem.id
                    ? { ...item, completed: data.status === 'contacted', visitStatus: studentSafeStatus(item, data.status), visitNotes: data.observations || '', publisherName: userName || item.publisherName }
                    : item
            ));
        }
        setVisitingItem(null);
        try {
            if (data.status) {
                const resData = await reportVisitMutation({
                    sharedListId: id as string,
                    congregationId: listData?.congregationId || '',
                    territoryId: savedItem.territoryId || listData?.territoryId || '',
                    addressId: savedItem.id,
                    status: data.status,
                    notes: data.observations || '',
                    visitDate: new Date().toISOString(),
                    userName
                });
                if (!resData.success) throw new Error(resData.error || t('sharedList.saveVisitError'));
                if (resData.data?.markHeld) {
                    setItems(prev => prev.map(item =>
                        item.id === savedItem.id ? { ...item, visitStatus: 'doNotVisit' } : item
                    ));
                }
                if (resData.data?.studentHeld) toast.info(t('student.doNotVisitHeld'));
            }

            if (data.isRevisiting !== undefined || data.markStudent) {
                const marksResult = await saveVisitMarksMutation({
                    addressId: savedItem.id,
                    sharedListId: id as string,
                    congregationId: listData?.congregationId || '',
                    isRevisiting: data.isRevisiting,
                    publisherName: data.revisitingName,
                    markStudent: data.markStudent
                });
                const feedback = marksFeedback({
                    visitSaved: !!data.status,
                    markStudent: !!data.markStudent,
                    failure: marksResult.success ? null : marksResult.message || ''
                });
                if (marksResult.success) {
                    if (feedback.success === 'student') {
                        toast.success(t('student.marked'));
                        setReloadKey(key => key + 1);
                    } else {
                        setItems(prev => prev.map(item =>
                            item.id === savedItem.id ? { ...item, isRevisiting: data.isRevisiting } : item
                        ));
                    }
                } else {
                    console.error("Error saving address mark:", marksResult.message);
                    if (feedback.error) toast.error(t(feedback.error));
                }
            }
        } catch (e: any) {
            console.error("Error saving visit:", e);
            toast.error(e.message || t('sharedList.saveConnectionError'));
            setItems(prev => prev.map(item =>
                item.id === savedItem.id
                    ? savedItem
                    : item
            ));
        }
    };

    const handleRemoveStudent = async () => {
        if (!visitingItem) return;
        const result = await removeStudentMutation({ addressId: visitingItem.id });
        if (!result.success) {
            toast.error(result.error || t('student.removeError'));
            return;
        }
        toast.success(t('student.removed'));
        setVisitingItem(null);
        setReloadKey(key => key + 1);
    };

    const handleDeleteVisit = async () => {
        if (!visitingItem || !id) return;
        try {
            const resData = await deleteVisitMutation({ addressId: visitingItem.id, sharedListId: id as string });
            if (!resData.success) throw new Error(resData.error || t('sharedList.deleteVisitError'));
            setItems(prev => prev.map(item =>
                item.id === visitingItem.id
                    ? { ...item, completed: false, visitStatus: resData.data?.markHeld ? 'doNotVisit' : 'none', visitNotes: '', publisherName: undefined }
                    : item
            ));
            toast.success(t('sharedList.deleteVisitSuccess'));
        } catch (e: any) {
            console.error("Error deleting visit:", e);
            toast.error(e.message || t('sharedList.deleteVisitError'));
        }
    };

    const handleOpenMap = (item: any) => {
        const cleanGoogle = (item.googleMapsLink || '').trim() === 'undefined' ? '' : item.googleMapsLink;
        const cleanWaze = (item.wazeLink || '').trim() === 'undefined' ? '' : item.wazeLink;
        const resolved = resolveNavigationLinks({
            googleMapsLink: cleanGoogle,
            wazeLink: cleanWaze,
            lat: item.lat,
            lng: item.lng,
            address: [item.street, item.number].filter(Boolean).join(', '),
        });
        if (resolved.googleMapsLink || resolved.wazeLink) {
            setMapSelectionItem({
                ...item,
                googleMapsLink: resolved.googleMapsLink,
                wazeLink: resolved.wazeLink,
            });
        }
    };

    if (loading) {
        return <SharePageSkeleton />;
    }

    if (error) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-background px-6">
                <div className="text-center space-y-3">
                    <div className="w-16 h-16 bg-primary-light/30 rounded-full flex items-center justify-center mx-auto text-primary">
                        <MapIcon className="w-8 h-8" />
                    </div>
                    <h1 className="text-xl font-bold text-main">{t('sharedList.oops')}</h1>
                    <p className="text-muted">{error}</p>
                </div>
            </div>
        );
    }

    return (
        <div className="bg-background min-h-screen font-sans pb-10 text-main">
            <header className="px-6 py-6 bg-surface border-b border-surface-border flex items-center justify-center">
                <div className="flex items-center gap-2">
                    <div className="w-8 h-8 text-primary bg-primary-light/50 dark:bg-primary-dark/30 rounded-lg flex items-center justify-center shadow-md shadow-primary-light/10 dark:shadow-none">
                        <Share2 className="w-4 h-4" />
                    </div>
                    <span className="font-bold text-lg text-main tracking-tight">{t('sharedList.headerTitle')}</span>
                </div>
            </header>

            <main className="max-w-xl mx-auto px-3 sm:px-5 py-4 sm:py-6 space-y-4">
                {listData?.type === 'territory' && (
                    <div className="bg-surface rounded-lg p-4 sm:p-5 shadow-sm space-y-3 border border-surface-border relative overflow-hidden">
                        <div className="flex flex-col gap-0.5">
                            <h2 className="text-lg sm:text-xl font-bold text-main leading-tight">{t('sharedList.coverageTitle')}</h2>
                            <p className="text-muted text-xs">
                                {globalStats.total > 0 && globalStats.processed === globalStats.total
                                    ? (listData?.status === 'completed' ? t('sharedList.coverageReturned') : t('sharedList.coverageAllWorked'))
                                    : t('sharedList.coveragePrompt')}
                            </p>
                        </div>
                        {listData?.status === 'completed' && (
                            <div className="bg-orange-50 dark:bg-orange-900/10 border border-orange-100 dark:border-orange-900/20 p-4 rounded-lg flex items-center gap-3 animate-in fade-in slide-in-from-top-2 duration-500">
                                <div className="w-10 h-10 rounded-full bg-orange-100 dark:bg-orange-900/30 flex items-center justify-center text-orange-600 dark:text-orange-400 shrink-0">
                                    <HistoryIcon className="w-5 h-5" />
                                </div>
                                <div className="space-y-0.5">
                                    <p className="text-sm font-bold text-orange-800 dark:text-orange-300">{t('sharedList.tempAccessTitle')}</p>
                                    <p className="text-xs text-orange-600 dark:text-orange-400 font-medium">{t('sharedList.tempAccessDesc')}</p>
                                </div>
                            </div>
                        )}
                        {globalStats.total > 0 && (
                            <div className="space-y-1.5">
                                <div className="h-2.5 w-full bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden flex">
                                    <div style={{ width: `${(globalStats.contacted / globalStats.total) * 100}%` }} className="bg-green-600 h-full transition-all duration-500" title={`${t('sharedList.legendCompleted')}: ${globalStats.contacted}`} />
                                    <div style={{ width: `${(globalStats.partial / globalStats.total) * 100}%` }} className="bg-yellow-500 h-full transition-all duration-500" title={`${t('sharedList.legendPartial')}: ${globalStats.partial}`} />
                                    {congregationType !== 'TRADITIONAL' && (
                                        <>
                                            <div style={{ width: `${(globalStats.notContacted / globalStats.total) * 100}%` }} className="bg-orange-500 h-full transition-all duration-500" title={`${t('sharedList.legendNotContacted')}: ${globalStats.notContacted}`} />
                                            <div style={{ width: `${(globalStats.moved / globalStats.total) * 100}%` }} className="bg-blue-500 h-full transition-all duration-500" title={`${t('sharedList.legendMoved')}: ${globalStats.moved}`} />
                                            <div style={{ width: `${(globalStats.doNotVisit / globalStats.total) * 100}%` }} className="bg-red-500 h-full transition-all duration-500" title={`${t('sharedList.legendDoNotVisit')}: ${globalStats.doNotVisit}`} />
                                        </>
                                    )}
                                </div>
                                <div className="flex justify-between text-xs font-bold text-muted">
                                    <span>{t('sharedList.visitsProgress', { processed: globalStats.processed, total: globalStats.total })}</span>
                                    <span>{Math.round((globalStats.processed / globalStats.total) * 100)}%</span>
                                </div>
                                <div className="flex flex-wrap gap-x-2.5 gap-y-1 pt-1">
                                    <div className="flex items-center gap-1.5">
                                        <div className="w-2 h-2 rounded-full bg-green-600" />
                                        <span className="text-[10px] text-muted font-bold uppercase">
                                            {congregationType === 'TRADITIONAL' ? t('sharedList.legendCompleted') : t('sharedList.legendContacted')}
                                        </span>
                                    </div>
                                    {congregationType === 'TRADITIONAL' && (
                                        <div className="flex items-center gap-1.5">
                                            <div className="w-2 h-2 rounded-full bg-yellow-500" />
                                            <span className="text-[10px] text-muted font-bold uppercase">{t('sharedList.legendPartial')}</span>
                                        </div>
                                    )}
                                    {congregationType !== 'TRADITIONAL' && (
                                        <>
                                            <div className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-orange-500" /><span className="text-[10px] text-muted font-bold uppercase">{t('sharedList.legendNotContacted')}</span></div>
                                            <div className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-blue-500" /><span className="text-[10px] text-muted font-bold uppercase">{t('sharedList.legendMoved')}</span></div>
                                            <div className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-red-500" /><span className="text-[10px] text-muted font-bold uppercase">{t('sharedList.legendDoNotVisit')}</span></div>
                                        </>
                                    )}
                                    <div className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-gray-300 dark:bg-gray-600" /><span className="text-[10px] text-muted font-bold uppercase">{t('sharedList.legendUnworked')}</span></div>
                                </div>
                            </div>
                        )}
                        <div className="grid grid-cols-2 gap-2 pt-1">
                            <button
                                onClick={handleReturnMap}
                                disabled={returning || listData?.status === 'completed' || !canReturn}
                                className={`px-3 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all active:scale-95 shadow-sm ${listData?.status === 'completed' ? 'bg-gray-100 dark:bg-gray-800 text-gray-400 dark:text-gray-500 border border-gray-200 dark:border-gray-700 shadow-none cursor-not-allowed' : !canReturn ? 'bg-gray-100 dark:bg-gray-800 text-gray-400 dark:text-gray-500 border border-gray-200 dark:border-gray-700 shadow-none cursor-not-allowed opacity-50' : 'bg-green-600 hover:bg-green-700 text-white'}`}
                            >
                                {returning ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : (listData?.status === 'completed' ? <CheckCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />)}
                                <span className="truncate">{listData?.status === 'completed' ? t('sharedList.mapReturnedBtn') : t('sharedList.returnMapBtn')}</span>
                            </button>
                            <button
                                onClick={() => {
                                    navigator.clipboard.writeText(window.location.href);
                                    toast.success(t('sharedList.linkCopied'));
                                }}
                                className="bg-surface hover:bg-background text-primary dark:text-primary-light active:scale-95 transition-all px-3 py-2.5 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 border border-surface-border shadow-sm"
                            >
                                <Share2 className="w-3.5 h-3.5 shrink-0" />
                                <span className="uppercase text-xs font-bold tracking-wider truncate">{t('sharedList.copyLinkBtn')}</span>
                            </button>
                        </div>
                    </div>
                )}

                {listData?.type !== 'territory' && (
                    <div className="bg-primary rounded-lg p-6 shadow-xl shadow-primary-light/20 text-white space-y-6">
                        <div>
                            <h2 className="text-2xl font-bold mb-2">{t('sharedList.fieldReportTitle')}</h2>
                            <p className="text-primary-light/80 text-sm leading-relaxed">
                                {t('sharedList.fieldReportDesc')}
                            </p>
                        </div>
                        <button
                            onClick={() => {
                                navigator.clipboard.writeText(window.location.href);
                                toast.success(t('sharedList.linkCopied'));
                            }}
                            className="bg-white/10 hover:bg-white/20 active:scale-95 transition-all text-white px-6 py-3 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-2 border border-white/10 w-full justify-center sm:w-auto"
                        >
                            <Share2 className="w-4 h-4" />
                            {t('sharedList.copyCardLinkBtn')}
                        </button>
                    </div>
                )}

                <div className="space-y-3">
                    {items.length === 0 && !loading && (
                        <div className="text-center py-10 text-muted">
                            <p>{t('sharedList.noItemsFound')}</p>
                            <p className="text-xs mt-2 opacity-50">ID: {id}</p>
                        </div>
                    )}
                    {items.map((item) => {
                        let href = '#';
                        if (listData?.type === 'city') href = `/share/preview?type=city&id=${item.id}&shareId=${id}${shareToken ? `&t=${encodeURIComponent(shareToken)}` : ''}`;
                        else if (listData?.type === 'territory') href = `/share/preview?type=territory&id=${item.id}&shareId=${id}${shareToken ? `&t=${encodeURIComponent(shareToken)}` : ''}`;
                        else if (listData?.type === 'address') {
                            if (item.googleMapsLink) href = sanitizeUrl(item.googleMapsLink) || '#';
                            else if (item.lat && item.lng) href = `https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lng}`;
                        }
                        return (
                            <div key={item.id} className="block group">
                                <div className={`bg-surface p-4 rounded-lg border border-surface-border flex items-center gap-4 shadow-sm group-hover:border-primary-light dark:group-hover:border-primary-dark group-hover:shadow-md transition-all relative overflow-hidden ${item.isActive === false && !item.isStudent ? (item.visitStatus === 'doNotVisit' ? 'opacity-60' : 'opacity-60 grayscale') : ''}`}>
                                    <div
                                        onClick={() => {
                                            if (listData?.type === 'address') {
                                                setOpenMenuId(item.id);
                                            } else if (href !== '#') router.push(href);
                                        }}
                                        className={`absolute inset-0 z-0 ${listData?.type === 'address' ? 'cursor-pointer' : ''}`}
                                    />
                                    <div className={`w-12 h-12 rounded-lg flex items-center justify-center shrink-0 transition-colors shadow-sm ${listData?.type === 'address' ? (
                                        item.isStudent ? 'bg-teal-50 text-teal-700 border border-teal-200 dark:bg-teal-900/30 dark:text-teal-300 dark:border-teal-800' : item.visitStatus && item.visitStatus !== 'none'
                                            ? (item.visitStatus === 'doNotVisit' ? 'bg-red-500 text-white shadow-red-500/30' : congregationType === 'TRADITIONAL' ? (item.visitStatus === 'partial' ? 'bg-yellow-500 text-white shadow-yellow-500/30' : 'bg-[#21832B] text-white') : (item.visitStatus === 'contacted' ? 'bg-[#21832B] text-white' : item.visitStatus === 'notContacted' ? 'bg-orange-500 text-white' : item.visitStatus === 'moved' ? 'bg-blue-500 text-white' : 'bg-primary-light/50 dark:bg-primary-dark/30 text-primary-dark dark:text-primary-light'))
                                            : congregationType !== 'TRADITIONAL' && item.gender
                                                ? (item.gender === 'HOMEM'
                                                    ? 'bg-blue-100 text-blue-600 border border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-800'
                                                    : item.gender === 'MULHER'
                                                        ? 'bg-pink-100 text-pink-600 border border-pink-200 dark:bg-pink-900/30 dark:text-pink-400 dark:border-pink-800'
                                                        : 'bg-purple-100 text-purple-600 border border-purple-200 dark:bg-purple-900/30 dark:text-purple-400 dark:border-purple-800')
                                                : 'bg-primary-light/50 dark:bg-primary-dark/30 text-primary-dark dark:text-primary-light group-hover:bg-primary-light/80 dark:group-hover:bg-primary-dark/50 group-hover:text-primary-dark dark:group-hover:text-primary-light'
                                    ) : listData?.type === 'territory' && (addressCounts[item.id] > 0 && addressCounts[item.id] === processedCounts[item.id]) ? 'bg-green-600 text-white shadow-lg shadow-green-500/20' : 'bg-gray-50 dark:bg-gray-800 text-gray-400 dark:text-gray-500 border border-gray-100 dark:border-gray-700 group-hover:bg-primary-light/50 dark:group-hover:bg-primary-dark/30 group-hover:text-primary dark:group-hover:text-primary-light'}`}>
                                        {listData?.type === 'city' && <Building2 className="w-6 h-6" />}
                                        {listData?.type === 'territory' && <MapIcon className="w-6 h-6" />}
                                        {listData?.type === 'address' && item.isStudent && <GraduationCap className="w-6 h-6" />}
                                        {listData?.type === 'address' && !item.isStudent && (
                                            (!item.visitStatus || item.visitStatus === 'none') && congregationType !== 'TRADITIONAL' && item.gender ? (
                                                item.gender === 'CASAL' ? (
                                                    <div className="flex -space-x-1.5">
                                                        <User className="w-4 h-4 fill-current" />
                                                        <User className="w-4 h-4 fill-current" />
                                                    </div>
                                                ) : (
                                                    <User className="w-5 h-5 fill-current" />
                                                )
                                            ) : (
                                                <MapPin className={`w-6 h-6 ${item.visitStatus && item.visitStatus !== 'none' ? 'text-white' : 'text-primary'}`} />
                                            )
                                        )}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        {listData?.type === 'address' && (
                                            <>
                                                <h3 className="font-bold text-main truncate group-hover:text-primary-dark dark:group-hover:text-primary-light transition-colors">
                                                    {item.street}{!item.street?.includes(item.number || '') && item.number !== 'S/N' ? `, ${item.number}` : ''}{item.complement ? ` - ${item.complement}` : ''}
                                                </h3>
                                                <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-muted">
                                                    {item.visitStatus === 'doNotVisit' && <span className="flex items-center gap-1 bg-red-50 text-red-600 px-1.5 py-0.5 rounded-md font-bold text-[10px] uppercase border border-red-100 dark:bg-red-900/20 dark:text-red-400 dark:border-red-900/30"><Hand className="w-3 h-3" />{t('visitReport.doNotVisit')}</span>}
                                                    {item.isStudent && <span className="flex items-center gap-1 bg-teal-50 text-teal-700 px-1.5 py-0.5 rounded-md font-bold text-[10px] uppercase border border-teal-200 dark:bg-teal-900/30 dark:text-teal-300 dark:border-teal-800"><GraduationCap className="w-3 h-3" />{t('student.badge')}</span>}
                                                    {item.isRevisiting && <span className="flex items-center gap-1 text-[10px] text-sky-700 dark:text-sky-300"><Repeat className="w-3 h-3" />{t('visitReport.revisiting')}</span>}
                                                    {item.isActive === false && !item.isStudent && (item.inactivatedAt) && <span className="flex items-center gap-1 bg-red-50 text-red-600 px-1.5 py-0.5 rounded-md font-bold text-[10px] uppercase border border-red-100 dark:bg-red-900/20 dark:text-red-400 dark:border-red-900/30"><Calendar className="w-3 h-3" /> Desativado em: {new Date(item.inactivatedAt).toLocaleDateString('pt-BR')}</span>}
                                                </div>
                                            </>
                                        )}
                                        {listData?.type === 'city' && <h3 className="font-bold text-main truncate group-hover:text-primary-dark dark:group-hover:text-primary-light transition-colors">{item.name}</h3>}
                                        {listData?.type === 'territory' && (
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2">
                                                    <h3 className="font-bold text-main text-base truncate">{item.name}</h3>
                                                    {addressCounts[item.id] > 0 && addressCounts[item.id] === processedCounts[item.id] ? (
                                                        <span className="flex items-center gap-1 text-[10px] font-bold text-green-700 bg-green-100 dark:bg-green-900/30 dark:text-green-400 px-2 py-0.5 rounded-full whitespace-nowrap"><CheckCircle2 className="w-3 h-3" /> {t('sharedList.legendCompleted')}</span>
                                                    ) : (
                                                        <span className="text-[10px] font-bold text-primary-dark bg-primary-light/50 dark:bg-primary-dark/50 dark:text-primary-light px-2 py-0.5 rounded-full whitespace-nowrap">{t('sharedList.addressesCount', { count: addressCounts[item.id] || 0 })}</span>
                                                    )}
                                                </div>
                                                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider line-clamp-1">{item.description || t('sharedList.viewAddresses')}</p>
                                            </div>
                                        )}
                                    </div>
                                    <div className="relative z-10 flex flex-col gap-2 items-end">
                                        {listData?.type === 'address' ? (
                                            <ActionSheetModal
                                                isOpen={openMenuId === item.id}
                                                onClose={() => setOpenMenuId(null)}
                                                title={item.street || item.name || t('sharedList.viewHistory')}
                                            >
                                                {Boolean(
                                                    (item.googleMapsLink && item.googleMapsLink.trim() !== '' && item.googleMapsLink !== 'undefined') ||
                                                    (item.wazeLink && item.wazeLink.trim() !== '' && item.wazeLink !== 'undefined') ||
                                                    (item.lat && item.lng) ||
                                                    (item.street && item.street.trim() !== '')
                                                ) && (
                                                    <DropDownItem
                                                        size="lg"
                                                        icon={Navigation}
                                                        label={t('sharedList.navigateTo')}
                                                        variant="primary"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleOpenMap(item);
                                                            setOpenMenuId(null);
                                                        }}
                                                    />
                                                )}
                                                <DropDownItem
                                                    size="lg"
                                                    icon={CheckCircle2}
                                                    label="Registrar Visita"
                                                    variant="success"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        if (isReturned) toast.error(t('sharedList.cardReturnedTakeBack'));
                                                        else setVisitingItem(item);
                                                        setOpenMenuId(null);
                                                    }}
                                                />
                                                <DropDownItem
                                                    size="lg"
                                                    icon={HistoryIcon}
                                                    label={t('sharedList.viewHistory')}
                                                    variant="indigo"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setViewingHistoryItem(item);
                                                        setOpenMenuId(null);
                                                    }}
                                                />
                                            </ActionSheetModal>
                                        ) : (
                                            <div className="flex items-center gap-3">
                                                {listData?.type === 'territory' && canReturn && (
                                                    <div onClick={e => e.stopPropagation()}>
                                                        {item.visitStatus === 'completed' ? (
                                                            <button onClick={(e) => { e.stopPropagation(); handleUndoReturnTerritory(item.id, item.name); }} className="p-2 rounded-full bg-green-100 text-green-600 hover:bg-green-200 transition-colors" title={t('sharedList.undoReturnTitleAttr')}><CheckCircle className="w-5 h-5" /></button>
                                                        ) : (
                                                            <button onClick={(e) => { e.stopPropagation(); handleReturnTerritory(item.id, item.name); }} className="p-2 rounded-full text-gray-300 hover:text-green-500 hover:bg-green-50 transition-colors" title={t('sharedList.returnTerritoryTitleAttr')}><CheckCircle2 className="w-5 h-5" /></button>
                                                        )}
                                                    </div>
                                                )}
                                                <ChevronRight className="w-5 h-5 text-gray-300 dark:text-gray-600" />
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
                
                {listData?.assignedName && (
                    <div className="pt-2 flex items-center justify-center gap-1.5 text-xs text-muted font-medium">
                        <User className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('sharedList.assignedTo', { name: listData.assignedName })}</span>
                    </div>
                )}
            </main>

            {visitingItem && (
                <VisitReportModal
                    address={visitingItem}
                    onClose={() => setVisitingItem(null)}
                    onSave={handleSaveVisit}
                    onDelete={handleDeleteVisit}
                    onRemoveStudent={handleRemoveStudent}
                    forcedCongregationType={congregationType || undefined}
                    onViewHistory={() => { setViewingHistoryItem(visitingItem); setVisitingItem(null); }}
                />
            )}
            {viewingHistoryItem && (
                listData?.type === 'city' ? (
                    <TerritoryHistoryModal
                        territoryId={viewingHistoryItem.id}
                        territoryName={viewingHistoryItem.name}
                        congregationId={listData?.congregationId || null}
                        onClose={() => setViewingHistoryItem(null)}
                    />
                ) : (
                    <VisitHistoryModal
                        onClose={() => setViewingHistoryItem(null)}
                        addressId={viewingHistoryItem.id}
                        shareId={id as string}
                        address={viewingHistoryItem.street || viewingHistoryItem.name}
                        congregationType={congregationType}
                    />
                )
            )}
            {/* Aceitar o cartão aberto: mesma congregação, outra congregação ajudando ou sem vínculo */}
            {isResponsibilityModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
                    <div className="bg-surface border border-surface-border w-full max-w-sm rounded-[2rem] p-6 space-y-6 shadow-2xl animate-in zoom-in-95 duration-200">
                        <h2 className="text-xl font-black text-center text-main">{t('sharedList.acceptResponsibilityTitle')}</h2>
                        <p className="text-center text-muted">{t('sharedList.acceptResponsibilityDesc')}</p>
                        <div className="space-y-3">
                            <button onClick={handleAcceptResponsibility} disabled={accepting} className="w-full bg-primary hover:bg-primary-dark text-white py-4 rounded-xl font-bold transition-colors">{accepting ? t('sharedList.acceptingBtn') : t('sharedList.acceptYesBtn')}</button>
                            <button onClick={() => setIsResponsibilityModalOpen(false)} className="w-full text-muted hover:text-main py-3 font-bold transition-colors">{t('sharedList.viewOnlyBtn')}</button>
                        </div>
                    </div>
                </div>
            )}

            {returnValidationModal.isOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
                    <div className="bg-surface border border-surface-border rounded-xl w-full max-w-sm p-6 shadow-2xl animate-in zoom-in-95 duration-200 text-center space-y-4">
                        <h2 className="text-xl font-bold text-main">{t('sharedList.returnValidationTitle', { target: pendingTerritoryInfo ? t('sharedList.returnTargetTerritory') : t('sharedList.returnTargetMap') })}</h2>
                        <p className="text-muted text-sm leading-relaxed">
                            {t('sharedList.returnValidationDesc')}
                        </p>
                        <div className="flex items-center gap-3 bg-gray-50 dark:bg-slate-800 p-4 rounded-xl border border-gray-200 dark:border-slate-700 text-left">
                            <input
                                id="confirm-all-worked"
                                type="checkbox"
                                checked={returnValidationModal.isConfirmed}
                                onChange={(e) => setReturnValidationModal(prev => ({ ...prev, isConfirmed: e.target.checked }))}
                                className="w-5 h-5 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer shrink-0"
                            />
                            <label htmlFor="confirm-all-worked" className="text-xs font-bold text-main cursor-pointer select-none">
                                {t('sharedList.confirmAllWorked')}
                            </label>
                        </div>
                        <div className="flex gap-3 pt-2">
                            <button
                                onClick={() => {
                                    setReturnValidationModal(prev => ({ ...prev, isOpen: false, isConfirmed: false }));
                                    setPendingTerritoryInfo(null);
                                }}
                                className="flex-1 bg-surface-highlight hover:bg-background text-main border border-surface-border py-3 rounded-lg font-bold text-sm transition-colors"
                            >
                                {t('sharedList.cancel')}
                            </button>
                            <button
                                onClick={async () => {
                                    if (!returnValidationModal.isConfirmed) return;
                                    const isTerr = !!pendingTerritoryInfo;
                                    const terrId = pendingTerritoryInfo?.id;
                                    const terrName = pendingTerritoryInfo?.name;
                                    
                                    setReturnValidationModal(prev => ({ ...prev, isOpen: false, isConfirmed: false }));
                                    setPendingTerritoryInfo(null);
                                    
                                    // Marca todos os endereços não trabalhados como concluídos
                                    if (user) {
                                        try {
                                            const markResult = await markAllAsWorkedMutation({
                                                shareId: id as string,
                                                userId: user.uid,
                                                userName: profileName || t('sharedList.visitorFallback'),
                                                territoryId: isTerr ? terrId : undefined
                                            });
                                            if (!markResult.success) {
                                                toast.error(markResult.message || t('sharedList.markAddressesError'));
                                                return;
                                            }
                                            if (markResult.message) {
                                                toast.success(markResult.message);
                                            }
                                        } catch (e: any) {
                                            toast.error(e.message || t('sharedList.markAddressesWorkedError'));
                                            return;
                                        }
                                    }
                                    
                                    if (isTerr && terrId && terrName) {
                                        await performReturnTerritoryExecution(terrId, terrName);
                                    } else {
                                        await performReturnMapExecution();
                                    }
                                }}
                                disabled={!returnValidationModal.isConfirmed}
                                className={`flex-1 text-white py-3 rounded-lg font-bold text-sm transition-all shadow-lg ${
                                    returnValidationModal.isConfirmed
                                        ? 'bg-green-600 hover:bg-green-700 shadow-green-500/20 active:scale-95'
                                        : 'bg-gray-300 dark:bg-slate-800 text-gray-400 dark:text-gray-500 cursor-not-allowed shadow-none'
                                }`}
                            >
                                {t('sharedList.confirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <BottomNav />
            <ConfirmationModal isOpen={confirmModal.isOpen} onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))} onConfirm={confirmModal.onConfirm} title={confirmModal.title} description={confirmModal.message} variant={confirmModal.variant || 'danger'} />

            {/* Map Selection Modal */}
            {mapSelectionItem && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-300">
                    <div className="bg-surface w-full max-w-sm rounded-[2.5rem] shadow-2xl overflow-hidden animate-in zoom-in-95 slide-in-from-bottom-5 duration-300 border border-surface-border">
                        <div className="p-8 text-center space-y-6">
                            <div className="flex justify-center">
                                <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center text-primary">
                                    <Navigation className="w-8 h-8" />
                                </div>
                            </div>
                            <div className="space-y-2">
                                <h2 className="text-2xl font-black tracking-tight">{t('sharedList.whereToOpenTitle')}</h2>
                                <p className="text-muted text-sm font-medium">{t('sharedList.whereToOpenDesc')}</p>
                            </div>
                            <div className="flex flex-col gap-3">
                                <button
                                    onClick={() => {
                                        const query = `${mapSelectionItem.street}, ${mapSelectionItem.number}`;
                                        const url = (mapSelectionItem.googleMapsLink ? sanitizeUrl(mapSelectionItem.googleMapsLink) : '') || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
                                        if (url) void openExternalUrl(url);
                                        setMapSelectionItem(null);
                                    }}
                                    className="w-full flex items-center justify-between px-6 py-4 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/30 text-blue-700 dark:text-blue-400 rounded-2xl font-bold transition-all active:scale-[0.98] border border-blue-100/50 dark:border-blue-900/30"
                                >
                                    <div className="flex items-center gap-3">
                                        <svg viewBox="0 0 24 24" className="w-6 h-6"><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" fill="#4285F4" /><circle cx="12" cy="9" r="2.5" fill="#fff" /></svg>
                                        Google Maps
                                    </div>
                                    <ChevronRight className="w-4 h-4 opacity-50" />
                                </button>
                                <button
                                    onClick={() => {
                                        const resolved = resolveNavigationLinks({
                                            googleMapsLink: mapSelectionItem.googleMapsLink,
                                            wazeLink: mapSelectionItem.wazeLink,
                                            lat: mapSelectionItem.lat,
                                            lng: mapSelectionItem.lng,
                                            address: [mapSelectionItem.street, mapSelectionItem.number].filter(Boolean).join(', '),
                                        });
                                        const safeWaze = resolved.wazeLink ? sanitizeUrl(resolved.wazeLink) : '';
                                        if (safeWaze) void openExternalUrl(safeWaze);
                                        setMapSelectionItem(null);
                                    }}
                                    className="w-full flex items-center justify-between px-6 py-4 bg-sky-50 dark:bg-sky-900/20 hover:bg-sky-100 dark:hover:bg-sky-900/30 text-sky-700 dark:text-sky-400 rounded-2xl font-bold transition-all active:scale-[0.98] border border-sky-100/50 dark:border-sky-900/30"
                                >
                                    <div className="flex items-center gap-3">
                                        <svg viewBox="0 0 24 24" className="w-6 h-6"><path fill="#33CCFF" d="M19.333 11.667a6.666 6.666 0 0 0-13.333 0c0 .35.03.7.078 1.045a3.167 3.167 0 0 0-2.745 3.122 3.167 3.167 0 0 0 3.167 3.166h.165a2.833 2.833 0 0 0-5.667 0h1.333a2.833 2.833 0 0 0-5.667 0h.165a3.167 3.167 0 0 0 3.167-3.166 3.167 3.167 0 0 0-2.745-3.122 6.666 6.666 0 0 0 .078-1.045z" /><circle cx="15.5" cy="11.5" r="1" fill="#fff" /><circle cx="9.5" cy="11.5" r="1" fill="#fff" /><path d="M10 14.5s1 1 2 0" stroke="#fff" strokeWidth="1" fill="none" strokeLinecap="round" /></svg>
                                        Waze
                                    </div>
                                    <ChevronRight className="w-4 h-4 opacity-50" />
                                </button>
                                <button onClick={() => setMapSelectionItem(null)} className="w-full py-4 text-muted font-bold hover:text-main transition-colors text-sm">{t('sharedList.cancel')}</button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
