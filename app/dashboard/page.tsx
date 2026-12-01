"use client";

import { useEffect, useState, useCallback, useRef } from "react";
// eslint-disable-next-line no-restricted-imports
import { returnExpiredTerritoryAssignments, purgeExpiredSharedListSnapshots, deleteSharedList } from "@/lib/services/shared_lists";
import { formatExpirationTime } from "@/lib/utils/formatters";
import { useAuth } from "@/app/context/AuthContext";
import {
    doc,
    getDocs,
    collection,
    query,
    where,
    or,
    and,
    limit,
    serverTimestamp,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    deleteDoc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    updateDoc
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Capacitor } from "@capacitor/core";
import { getAppBaseUrl } from "@/lib/config";
import { useAppIcon } from "@/app/context/AppIconContext";
import {
    User,
    Shield,
    AlertCircle,
    Copy,
    Trash2,
    Loader2,
    Calendar,
    Share2,
    Clock,
    ExternalLink,
    MoreVertical,
    UserMinus,
    Bell,
    History as HistoryIcon,
    CheckCircle as CheckCircleIcon,
    Building2,
    ArrowRight,
    Database
} from "lucide-react";
import { toast } from 'sonner';
import { getServiceYear, getServiceYearRange } from "@/lib/serviceYearUtils";
import { useRouter } from 'next/navigation';
import Link from "next/link";
import BottomNav from "@/app/components/BottomNav";
import ActionCenter, { DoNotVisitAddress, ActiveWitnessingCheckIn } from "@/app/components/Dashboard/ActionCenter";
import VisitsHistory from "@/app/components/Dashboard/VisitsHistory";
import ConfirmationModal from "@/app/components/ConfirmationModal";
import DropDownItem from "@/app/components/DropDownItem";
import ActionSheetModal from "@/app/components/ActionSheetModal";
import { ActionCenterSkeleton, DashboardSkeleton, Skeleton } from "@/app/components/Skeleton";
import { useTranslation } from "@/app/context/I18nContext";

// --- UTILS ---

const formatDate = (dateValue: any) => {
    if (!dateValue) return 'N/A';
    const date = typeof dateValue.toDate === 'function' ? dateValue.toDate() : new Date(dateValue);
    if (isNaN(date.getTime())) return 'N/A';
    return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
};

export default function DashboardPage() {
    const { t } = useTranslation();
    const { user, role, isElder, isServant, congregationId, congregationName, loading, profileName, isAdminRoleGlobal, isCircuitOverseer, circuitId, congregationType, can } = useAuth();
    const router = useRouter();
    const [sharedHistory, setSharedHistory] = useState<any[]>([]);
    const [myAssignments, setMyAssignments] = useState<any[]>([]);
    const [historyLoading, setHistoryLoading] = useState(false);
    const [assignmentsLoading, setAssignmentsLoading] = useState(true);
    const [statsLoading, setStatsLoading] = useState(true);
    const [hasError, setHasError] = useState(false);
    const [stats, setStats] = useState({
        congregations: 0,
        cities: 0,
        maps: 0,
        addresses: 0,
        residents: 0,
        visits: 0,
        revisits: 0,
        pubs: 0,
        publicWitnessing: 0,
        coverage: 0
    });

    const [pendingMapsCount, setPendingMapsCount] = useState(0);
    const [idleTerritories, setIdleTerritories] = useState<any[]>([]);
    const [doNotVisitAddresses, setDoNotVisitAddresses] = useState<DoNotVisitAddress[]>([]);
    const [activeWitnessingPoints, setActiveWitnessingPoints] = useState<ActiveWitnessingCheckIn[]>([]);
    const [cityCompletion, setCityCompletion] = useState<{ cityName: string; percentage: number } | undefined>();
    const [expiringMaps, setExpiringMaps] = useState<{ id: string, title: string, daysLeft: number }[]>([]);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [confirmModal, setConfirmModal] = useState<{
        title: string;
        message: string;
        onConfirm: () => void;
        variant: 'danger' | 'warning';
    } | null>(null);

    const totalNotifications = pendingMapsCount + expiringMaps.length + activeWitnessingPoints.length + ((isElder || isServant || role === 'ADMIN') ? (idleTerritories.length + doNotVisitAddresses.length) : 0) + (cityCompletion && cityCompletion.percentage === 100 ? 1 : 0) + (!congregationId ? 1 : 0);

    useEffect(() => {
        if (!loading && !user) {
            router.push('/login');
        }
    }, [user, loading, router]);

    // --- AUTO-RETURN: Gatilho Client-Side (Spark Nativo) ---
    // Executa returnExpiredTerritoryAssignments UMA vez por sessão de montagem do Dashboard,
    // somente para usuários com permissão de gestão de mapas (isServant cobre SERVO/ANCIAO/ADMIN;
    // can('maps.edit') cobre permissões granulares). Execução em background, não bloqueia UI.
    const autoReturnExecutedRef = useRef(false);
    useEffect(() => {
        if (loading || !user) return;
        if (autoReturnExecutedRef.current) return;
        if (!isServant || !congregationId) return;

        autoReturnExecutedRef.current = true;

        returnExpiredTerritoryAssignments(congregationId ?? undefined)
            .then((stats) => {
                if (stats.processedCount > 0) {
                    console.info(
                        `[AutoReturn] ${stats.processedCount} designação(ões) expirada(s) devolvida(s) automaticamente.`,
                        { durationMs: stats.durationMs, hasMore: stats.hasMore }
                    );
                }
                if (stats.errorCount > 0) {
                    console.error(
                        `[AutoReturn] ${stats.errorCount} erro(s) durante devolução automática:`,
                        stats.errors
                    );
                }
            })
            .then(() => purgeExpiredSharedListSnapshots(congregationId))
            .then((purgeStats) => {
                if (purgeStats.purgedListsCount > 0) {
                    console.info(
                        `[SnapshotPurge] ${purgeStats.purgedListsCount} link(s) arquivado(s) e ${purgeStats.deletedSnapshotsCount} snapshot(s) removido(s).`,
                        { durationMs: purgeStats.durationMs, hasMore: purgeStats.hasMore }
                    );
                }
                if (purgeStats.errorCount > 0) {
                    console.warn('[SnapshotPurge] Erros durante higienização de snapshots:', purgeStats.errors);
                }
            })
            .catch((err: Error) => {
                console.error('[AutoReturn] Falha inesperada na rotina de devolução/higienização automática:', err.message, err);
            });
    }, [loading, user, isServant, can, congregationId]);

    useEffect(() => {
        if (loading) return;
        if (!user || (!congregationId && role !== 'ADMIN')) {
            setAssignmentsLoading(false);
            return;
        }
        const fetchMyAssignments = async () => {
            setAssignmentsLoading(true);
            try {
                const userId = user.uid;
                const q = query(
                    collection(db, 'shared_lists'),
                    where('assignedTo', '==', userId)
                );
                const querySnapshot = await getDocs(q);
                const lists = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as any));
                const processedLists: any[] = [];
                lists.forEach((data: any) => {
                    if (data.status !== 'completed' && data.status !== 'archived') {
                        processedLists.push({ ...data, responsibleName: t('dashboard.youLabel') });
                    }
                });
                processedLists.sort((a, b) => {
                    const dateA = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt || 0).getTime();
                    const dateB = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt || 0).getTime();
                    return dateB - dateA;
                });
                const expiring = processedLists.filter(l => {
                    const expiresAt = l.expiresAt;
                    if (!expiresAt) return false;
                    const expires = expiresAt.toDate ? expiresAt.toDate() : new Date(expiresAt);
                    const now = new Date();
                    const diffMs = expires.getTime() - now.getTime();
                    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
                    return diffDays > 0 && diffDays <= 10;
                }).map(l => {
                    const expiresAt = l.expiresAt;
                    const expires = expiresAt.toDate ? expiresAt.toDate() : new Date(expiresAt);
                    const now = new Date();
                    const diffMs = expires.getTime() - now.getTime();
                    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
                    return { id: l.id, title: l.title || "Cartão de Território", daysLeft: diffDays };
                });
                setExpiringMaps(expiring);
                setMyAssignments(processedLists);
                setPendingMapsCount(processedLists.length);
            } catch (e) {
                console.error("Error fetching my assignments:", e);
            } finally {
                setAssignmentsLoading(false);
            }
        };
        fetchMyAssignments();
    }, [user, isAdminRoleGlobal, congregationId, role, loading]);

    useEffect(() => {
        const handleClickOutside = () => setOpenMenuId(null);
        if (openMenuId) window.addEventListener('click', handleClickOutside);
        return () => window.removeEventListener('click', handleClickOutside);
    }, [openMenuId]);

    const roleLabel = role === 'ADMIN' ? 'ADMIN' :
        role === 'SC' ? t('settings.admin.roleBadges.SC') :
            role === 'ANCIAO' ? 'Superintendente de Serviço' :
                role === 'SERVO' ? 'Servo de Territórios' :
                    'Publicador';

    const fetchSharedHistory = useCallback(async () => {
        if (!congregationId && role !== 'ADMIN') return;
        if (!isElder && !isServant && role !== 'ADMIN') {
            setSharedHistory([]);
            setHistoryLoading(false);
            return;
        }
        setHistoryLoading(true);
        try {
            const listsRef = collection(db, 'shared_lists');
            let q;
            if (congregationId) {
                q = query(listsRef, where('congregationId', '==', congregationId));
            }
            else if (role !== 'ADMIN') return;
            else q = query(listsRef, limit(100));

            const usersMap: Record<string, string> = {};
            if (user?.uid) usersMap[user.uid] = profileName || t('dashboard.youLabel');
            if (isElder || isServant || role === 'ADMIN') {
                const usersRef = collection(db, 'users');
                const uQ = congregationId ? query(usersRef, where('congregationId', '==', congregationId)) : query(usersRef, limit(500));
                const usersSnap = await getDocs(uQ);
                usersSnap.forEach(doc => { usersMap[doc.id] = doc.data().name || ""; });
            }

            const querySnapshot = await getDocs(q);
            const lists = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            const processedLists = (lists as any[]).map(data => {
                const assignedTo = data.assignedTo;
                const assignedName = data.assignedName;
                return {
                    ...data,
                    responsibleName: (assignedTo && usersMap[assignedTo]) ? usersMap[assignedTo] : (assignedName || t('dashboard.unassigned'))
                };
            });

            let filteredLists = [...processedLists];
            if (!isElder && !isServant && role !== 'ADMIN') filteredLists = processedLists.filter(l => l.assignedTo === user?.uid);

            filteredLists.sort((a, b) => {
                const isAActive = a.status !== 'completed' && a.status !== 'archived';
                const isBActive = b.status !== 'completed' && b.status !== 'archived';
                if (isAActive && !isBActive) return -1;
                if (!isAActive && isBActive) return 1;
                const dA = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt || 0).getTime();
                const dB = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt || 0).getTime();
                return dB - dA;
            });
            setSharedHistory(filteredLists);
        } catch (err) {
            console.error("Error fetching shared history:", err);
            setHasError(true);
        } finally {
            setHistoryLoading(false);
        }
    }, [congregationId, role, isElder, isServant, user, profileName]);

    useEffect(() => {
        if (!congregationId && role !== 'ADMIN' && !isCircuitOverseer) {
            setStatsLoading(false);
            return;
        }
        const fetchStats = async () => {
            setStatsLoading(true);
            try {
                const targetCong = congregationId;
                const pointsRef = collection(db, 'witnessing_points');
                const qPoints = targetCong ? query(pointsRef, where('congregationId', '==', targetCong)) : query(pointsRef, limit(100));

                if (!isElder && !isServant && role !== 'ADMIN') {
                    const pointsSnap = await getDocs(qPoints);
                    const currentUserName = profileName || user?.displayName || '';
                    const activePoints: ActiveWitnessingCheckIn[] = pointsSnap.docs
                        .map(d => ({ id: d.id, ...(d.data() as any) }))
                        .filter(p => Array.isArray(p.activeUsers) && p.activeUsers.some((u: any) =>
                            u.uid === user?.uid || (!u.uid && currentUserName && u.name === currentUserName)
                        ))
                        .map(p => ({
                            id: p.id,
                            name: p.name || 'Ponto de Testemunho',
                            congregationId: p.congregationId || targetCong || undefined,
                            cityId: p.cityId || undefined
                        }));
                    setActiveWitnessingPoints(activePoints);
                    return;
                }

                const citiesRef = collection(db, 'cities');
                const territoriesRef = collection(db, 'territories');
                const addressesRef = collection(db, 'addresses');
                const visitsRef = collection(db, 'visits');
                const historyRef = collection(db, 'shared_lists');

                const qCities = targetCong ? query(citiesRef, where('congregationId', '==', targetCong)) : query(citiesRef, limit(100));
                const qTerritories = targetCong ? query(territoriesRef, where('congregationId', '==', targetCong)) : query(territoriesRef, limit(200));
                const qAddresses = targetCong
                    ? query(addressesRef, and(where('congregationId', '==', targetCong), where('isActive', '==', true)))
                    : query(addressesRef, where('isActive', '==', true), limit(500));

                const qVisits = targetCong ? query(visitsRef, where('congregationId', '==', targetCong)) : query(visitsRef, limit(300));
                const qHistory = targetCong ? query(historyRef, where('congregationId', '==', targetCong)) : query(historyRef, limit(100));
                const qDnvAddresses = targetCong
                    ? query(addressesRef, where('congregationId', '==', targetCong), where('visitStatus', '==', 'doNotVisit'))
                    : query(addressesRef, where('visitStatus', '==', 'doNotVisit'), limit(100));

                let circuitCongIds: Set<string> | null = null;
                if (!targetCong && isCircuitOverseer && circuitId) {
                    const congsSnap = await getDocs(collection(db, 'congregations'));
                    circuitCongIds = new Set(
                        congsSnap.docs
                            .filter(d => {
                                const data = d.data() as any;
                                return (data.circuitCode || data.circuitId || '') === circuitId;
                            })
                            .map(d => d.id)
                    );
                }

                const [citiesSnap, territoriesSnap, addressesSnap, pointsSnap, visitsSnap, historySnap, dnvSnap] = await Promise.all([
                    getDocs(qCities), getDocs(qTerritories), getDocs(qAddresses),
                    getDocs(qPoints), getDocs(qVisits), getDocs(qHistory), getDocs(qDnvAddresses)
                ]);

                const filterByCircuit = (docs: any[]) =>
                    circuitCongIds ? docs.filter(s => circuitCongIds!.has(s.data()?.congregationId)) : docs;

                const citiesData = filterByCircuit(citiesSnap.docs).map(s => ({ id: s.id, ...s.data() })) as any[];
                const territoriesData = filterByCircuit(territoriesSnap.docs).map(s => ({ id: s.id, ...s.data() })) as any[];
                const cityMap: Record<string, string> = {};
                citiesData.forEach(c => cityMap[c.id] = c.name);
                const validCityIds = new Set(citiesData.map(c => c.id));

                let validTerritories = territoriesData.filter(t => t.cityId && validCityIds.has(t.cityId));
                if (validTerritories.length === 0 && territoriesData.length > 0) validTerritories = territoriesData;

                const latestWorkMap = new Map<string, number>();
                const latestAnyMap = new Map<string, number>();
                historySnap.docs.forEach(s => {
                    const d = s.data();
                    const tId = d.territoryId;
                    if (tId) {
                        const created = d.createdAt?.toDate ? d.createdAt.toDate().getTime() : (d.createdAt ? new Date(d.createdAt).getTime() : 0);
                        const returned = d.returnedAt?.toDate ? d.returnedAt.toDate().getTime() : (d.returnedAt ? new Date(d.returnedAt).getTime() : 0);
                        if (created > (latestAnyMap.get(tId) || 0)) latestAnyMap.set(tId, created);
                        if (returned > (latestWorkMap.get(tId) || 0)) latestWorkMap.set(tId, returned);
                        if (returned > (latestAnyMap.get(tId) || 0)) latestAnyMap.set(tId, returned);
                    }
                });

                const currentYear = getServiceYear();
                const { start: syStart, end: syEnd } = getServiceYearRange(currentYear);
                const idleList: any[] = [];
                let coveredCount = 0;

                validTerritories.forEach((t: any) => {
                    let lastWork = 0;
                    if (t.manualLastCompletedDate) lastWork = t.manualLastCompletedDate.toDate ? t.manualLastCompletedDate.toDate().getTime() : new Date(t.manualLastCompletedDate).getTime();
                    else if (t.lastVisit) lastWork = t.lastVisit.toDate ? t.lastVisit.toDate().getTime() : new Date(t.lastVisit).getTime();
                    const hWork = latestWorkMap.get(t.id) || 0;
                    if (hWork > lastWork) lastWork = hWork;
                    const lwDate = lastWork > 0 ? new Date(lastWork) : null;
                    if (lwDate && lwDate >= syStart && lwDate <= syEnd) coveredCount++;

                    let lastAny = lastWork;
                    const hAny = latestAnyMap.get(t.id) || 0;
                    if (hAny > lastAny) lastAny = hAny;
                    if (!t.assignedToUsers || t.assignedToUsers.length === 0) {
                        const ago = new Date(); ago.setDate(ago.getDate() - 180);
                        const laDate = lastAny > 0 ? new Date(lastAny) : null;
                        idleList.push({
                            id: t.id,
                            name: t.name || 'Sem Nome',
                            description: t.description || t.notes || '', // Inclui a descrição (ex: Catiguá)
                            city: cityMap[t.cityId] || 'Cidade Desconhecida',
                            lastVisit: laDate,
                            variant: !laDate ? 'danger' : (laDate < ago ? 'warning' : 'info')
                        });
                    }
                });

                setIdleTerritories(idleList.filter(i => i.variant !== 'info').sort((a, b) => (a.lastVisit?.getTime() || 0) - (b.lastVisit?.getTime() || 0)));

                const territoryMap: Record<string, { name: string; description: string; cityId: string }> = {};
                territoriesData.forEach(t => {
                    territoryMap[t.id] = { name: t.name || '', description: t.description || '', cityId: t.cityId || '' };
                });

                const dnvList: DoNotVisitAddress[] = dnvSnap.docs
                    .map(doc => ({ id: doc.id, ...doc.data() as any }))
                    .filter(addr => addr.isActive !== false)
                    .map(addr => {
                        const terr = territoryMap[addr.territoryId];
                        return {
                            id: addr.id,
                            street: addr.street || 'Endereço',
                            number: addr.number || 'S/N',
                            neighborhood: addr.neighborhood || '',
                            territoryId: addr.territoryId || '',
                            territoryName: terr ? (terr.description ? `${terr.name} • ${terr.description}` : terr.name) : '',
                            cityId: terr?.cityId || '',
                            city: terr?.cityId ? (cityMap[terr.cityId] || '') : '',
                            congregationId: addr.congregationId || targetCong || '',
                            observations: addr.observations || addr.notes || '',
                            markedAt: addr.lastVisitedAt || null
                        };
                    });

                setDoNotVisitAddresses(dnvList);

                const currentUserName = profileName || user?.displayName || '';
                const activePoints: ActiveWitnessingCheckIn[] = pointsSnap.docs
                    .map(d => ({ id: d.id, ...(d.data() as any) }))
                    .filter(p => Array.isArray(p.activeUsers) && p.activeUsers.some((u: any) =>
                        u.uid === user?.uid || (!u.uid && currentUserName && u.name === currentUserName)
                    ))
                    .map(p => ({
                        id: p.id,
                        name: p.name || 'Ponto de Testemunho',
                        congregationId: p.congregationId || targetCong || undefined,
                        cityId: p.cityId || undefined
                    }));
                setActiveWitnessingPoints(activePoints);

                const totalResidents = addressesSnap.docs.reduce((sum, docSnap) => {
                    const d = docSnap.data() as any;
                    if (typeof d.residentsCount === 'number' && d.residentsCount > 0) {
                        return sum + d.residentsCount;
                    }
                    if (String(d.gender || '').toUpperCase() === 'CASAL') {
                        return sum + 2;
                    }
                    return sum + 1;
                }, 0);

                setStats({
                    congregations: congregationId ? 1 : 0, cities: citiesData.length, maps: validTerritories.length,
                    visits: visitsSnap.size, addresses: addressesSnap.size, residents: totalResidents, publicWitnessing: pointsSnap.size,
                    revisits: 0, pubs: 0, coverage: validTerritories.length > 0 ? Math.floor((coveredCount / validTerritories.length) * 100) : 0
                });
                if (coveredCount >= validTerritories.length && validTerritories.length > 0) setCityCompletion({ cityName: "Território Completo", percentage: 100 });
            } catch (e) {
                console.error("Stats error:", e);
            } finally {
                setStatsLoading(false);
            }
        };
        if (loading) return;
        if (!congregationId && role !== 'ADMIN' && !isCircuitOverseer) {
            setStatsLoading(false);
            return;
        }
        fetchStats();
        fetchSharedHistory();
    }, [congregationId, role, isElder, isServant, user?.uid, loading, fetchSharedHistory]);

    const handleCopyLink = async (id: string, shareToken?: string | null) => {
        const tokenQuery = shareToken ? `&t=${encodeURIComponent(shareToken)}` : '';
        try { await navigator.clipboard.writeText(`${getAppBaseUrl(Capacitor.isNativePlatform())}/share?id=${id}${tokenQuery}`); toast.success(t('dashboard.linkCopied')); }
        catch (err) { toast.error(t('dashboard.copyError')); }
    };

    const handleShareLink = async (id: string, title?: string) => {
        try {
            const url = `${getAppBaseUrl(Capacitor.isNativePlatform())}/share?id=${id}`;
            if (navigator.share) {
                try { await navigator.share({ title: title || 'Campo Branco', text: '', url }); }
                catch (err) { if ((err as Error).name !== 'AbortError') console.error(err); }
            } else handleCopyLink(id);
        } catch (err) {
            console.error(err);
            toast.error(t('dashboard.linkGenerateError'));
        }
    };

    const handleDeleteShare = async (id: string) => {
        setConfirmModal(null);
        try {
            const res = await deleteSharedList(id);
            if (!res.success) {
                toast.error(res.error || t('dashboard.deleteError'));
                return;
            }
            toast.success(t('dashboard.cardRemoved'));
            setSharedHistory(prev => prev.filter(item => item.id !== id));
            setMyAssignments(prev => {
                const updated = prev.filter(item => item.id !== id);
                setPendingMapsCount(updated.length);
                return updated;
            });
            setExpiringMaps(prev => prev.filter(item => item.id !== id));
        }
        catch (err) {
            toast.error(t('dashboard.deleteError'));
        }
    };

    const handleRemoveResponsible = async (id: string) => {
        setConfirmModal(null);
        try {
            await updateDoc(doc(db, 'shared_lists', id), {
                assignedTo: null,
                assignedName: null,
                updatedAt: serverTimestamp()
            });
            fetchSharedHistory();
            setMyAssignments(prev => {
                const updated = prev.filter(item => item.id !== id);
                setPendingMapsCount(updated.length);
                return updated;
            });
            setExpiringMaps(prev => prev.filter(item => item.id !== id));
            toast.success(t('dashboard.responsibleRemoved'));
        }
        catch (err) {
            toast.error(t('dashboard.removeError'));
        }
    };

    const SharedHistoryListComponent = ({ title, items, icon: Icon = HistoryIcon, isLoading = false, isMine = false }: { title: string, items: any[], icon?: any, isLoading?: boolean, isMine?: boolean }) => {
        const limit = 4;
        const visibleItems = items.slice(0, limit);
        return (
            <div id={isMine ? 'meus-cartoes' : undefined} className="bg-surface p-4 sm:p-6 rounded-lg shadow-sm border border-surface-border scroll-mt-20">
                <div className="flex items-center justify-between mb-6">
                    <div className="flex items-center gap-2">
                        <Icon className="w-5 h-5 text-primary" />
                        <h3 className="font-bold text-main">{title}</h3>
                    </div>
                    {items.length > limit && (
                        <Link href={`/dashboard/cards?scope=${isMine ? 'mine' : 'managed'}`} className="text-[10px] font-extrabold text-primary uppercase bg-primary-light/50 dark:bg-primary-dark/30 px-3 py-1.5 rounded-full">{t('dashboard.viewAll')}</Link>
                    )}
                </div>
                <div className="space-y-3">
                    {isLoading ? (
                        Array.from({ length: 2 }).map((_, idx) => (
                            <div key={idx} className="p-4 rounded-lg bg-background border border-surface-border space-y-2">
                                <Skeleton className="h-4 w-2/3" />
                                <Skeleton className="h-3 w-1/3" />
                            </div>
                        ))
                    ) : items.length === 0 ? (
                        <div className="py-12 px-6 text-center border-2 border-dashed border-surface-border rounded-xl bg-background/50">
                            <Icon className="w-8 h-8 text-muted/30 mx-auto mb-3" />
                            <p className="text-xs font-bold text-muted uppercase tracking-wider leading-relaxed break-words">{t('dashboard.noCardsFound')}</p>
                        </div>
                    ) : (
                        visibleItems.map((list) => (
                            <div key={list.id} className="p-4 rounded-lg bg-background border border-surface-border hover:border-primary/30 transition-colors group relative">
                                <div className="flex items-start justify-between gap-2 mb-2">
                                    <div className="min-w-0 flex-1">
                                        <h4 className="font-bold text-main text-sm leading-snug break-words">{list.context?.territoryName || list.title || t('dashboard.territoryCardFallback')}</h4>
                                        <div className="flex items-center gap-1.5 mt-1">
                                            <User className="w-3 h-3 text-muted" />
                                            <span className="text-[10px] font-bold text-muted truncate">{list.responsibleName || list.assignedName}</span>
                                        </div>
                                    </div>
                                    <div className="shrink-0 pt-1 flex items-center gap-2">
                                        {(() => {
                                            const isClosed = list.status === 'completed' || list.status === 'archived';
                                            const pct = isClosed
                                                ? 100
                                                : typeof list.progress === 'number'
                                                    ? Math.min(100, Math.max(0, Math.round(list.progress)))
                                                    : (Array.isArray(list.items) && list.items.length > 0)
                                                        ? Math.round((list.items.filter((i: any) => i.visitStatus && i.visitStatus !== 'none').length / list.items.length) * 100)
                                                        : 0;
                                            return (
                                                <span className={`${pct === 100 ? 'bg-green-100 text-green-700' : 'bg-primary/20 text-primary'} text-[9px] font-black px-2 py-0.5 rounded-lg uppercase whitespace-nowrap`}>
                                                    {pct}%
                                                </span>
                                            );
                                        })()}
                                    </div>
                                </div>
                                <div className="flex items-center justify-between pt-2 border-t border-surface-border">
                                    <div className="flex items-center gap-4">
                                        <div className="flex items-center gap-1"><Calendar className="w-3 h-3 text-muted" /><span className="text-[10px] text-muted">{t('dashboard.startLabel', { date: formatDate(list.createdAt) })}</span></div>
                                        {(list.status === 'completed' || list.status === 'archived') ? (
                                            <div className="flex items-center gap-1">
                                                <CheckCircleIcon className="w-3 h-3 text-green-500" />
                                                <span className="text-[10px] text-muted">{t('dashboard.endLabel', { date: formatDate(list.returnedAt || list.updatedAt || list.createdAt) })}</span>
                                            </div>
                                        ) : list.expiresAt && (
                                            <div className="flex items-center gap-1">
                                                <Clock className="w-3 h-3 text-orange-400" />
                                                <span className="text-[10px] font-bold">{formatExpirationTime(list.expiresAt)}</span>
                                            </div>
                                        )}
                                    </div>
                                    <div className="relative">
                                        <button onClick={(e) => { e.stopPropagation(); setOpenMenuId(openMenuId === list.id ? null : list.id); }} className="p-1.5 text-muted hover:text-main hover:bg-gray-100 rounded-lg transition-colors"><MoreVertical className="w-4 h-4" /></button>
                                        <ActionSheetModal
                                            isOpen={openMenuId === list.id}
                                            onClose={() => setOpenMenuId(null)}
                                            title={list.title || list.territoryName || t('dashboard.myCards')}
                                        >
                                            {list.status !== 'archived' && (
                                                <>
                                                    <DropDownItem
                                                        size="lg"
                                                        icon={ExternalLink}
                                                        label={t('dashboard.open')}
                                                        variant="primary"
                                                        onClick={() => { router.push(`/share?id=${list.id}${list.shareToken ? `&t=${encodeURIComponent(list.shareToken)}` : ''}`); setOpenMenuId(null); }}
                                                    />
                                                    <DropDownItem
                                                        size="lg"
                                                        icon={Copy}
                                                        label={t('dashboard.copyLink')}
                                                        variant="neutral"
                                                        onClick={() => { handleCopyLink(list.id, list.shareToken); setOpenMenuId(null); }}
                                                    />
                                                    {(isElder || isServant || role === 'ADMIN') && (!isCircuitOverseer || !!congregationId) && (
                                                        <DropDownItem
                                                            size="lg"
                                                            icon={UserMinus}
                                                            label={t('dashboard.removeResponsible')}
                                                            variant="orange"
                                                            onClick={() => { setConfirmModal({ title: t('dashboard.removeConfirmTitle'), message: t('dashboard.removeConfirmMessage'), variant: 'warning', onConfirm: () => handleRemoveResponsible(list.id) }); setOpenMenuId(null); }}
                                                        />
                                                    )}
                                                </>
                                            )}
                                            <DropDownItem
                                                size="lg"
                                                icon={Trash2}
                                                label={t('dashboard.deleteCard')}
                                                variant="danger"
                                                onClick={() => { setConfirmModal({ title: t('dashboard.deleteConfirmTitle'), message: t('dashboard.deleteConfirmMessage'), variant: 'danger', onConfirm: () => handleDeleteShare(list.id) }); setOpenMenuId(null); }}
                                            />
                                        </ActionSheetModal>
                                    </div>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>
        );
    };

    const { appIconSrc } = useAppIcon();

    if (loading) return <DashboardSkeleton />;

    return (
        <div className="bg-background min-h-screen pb-24 font-sans text-main">
            <header className="bg-surface sticky top-0 z-30 px-4 sm:px-6 py-3 sm:py-4 border-b border-surface-border flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <img src={appIconSrc} alt="Logo" width="36" height="36" className="object-contain shrink-0 sm:w-10 sm:h-10" />
                    <div className="min-w-0">
                        <span className="font-bold text-base sm:text-lg text-main block leading-tight truncate">Campo Branco</span>
                        <span className="text-[10px] text-muted font-bold uppercase hidden sm:block">{t('dashboard.homeSubtitle')}</span>
                    </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <Link href="/notifications" className="relative p-1.5 text-muted hover:text-primary transition-colors shrink-0">
                        <Bell className="w-5 h-5" />
                        {totalNotifications > 0 && <span className="absolute -top-0.5 -right-0.5 bg-red-500 text-white text-[9px] font-bold min-w-[16px] h-4 px-1 rounded-full flex items-center justify-center border-2 border-surface">{totalNotifications}</span>}
                    </Link>
                </div>
            </header>

            <main className="px-3 sm:px-6 py-4 sm:py-6 max-w-xl mx-auto space-y-10">
                <div>
                    <h1 className="text-2xl font-bold text-main tracking-tight">
                        {t('dashboard.greeting', { name: (profileName || user?.displayName || user?.email)?.split(' ')[0] || t('dashboard.brotherFallback') })}
                    </h1>
                    {congregationId && congregationName ? (
                        <div className="flex items-center gap-1.5 text-sm font-semibold text-primary mt-0.5">
                            <Building2 className="w-4 h-4 shrink-0" />
                            <span>{congregationName}</span>
                        </div>
                    ) : role === 'ADMIN' && !congregationId ? (
                        <p className="text-muted text-sm mt-0.5">
                            {t('dashboard.globalModeHint')}
                        </p>
                    ) : (
                        <p className="text-muted text-sm mt-0.5">
                            {t('dashboard.noCongregationLinked')}
                        </p>
                    )}
                </div>

                {role === 'ADMIN' && !congregationId && (
                    <section className="bg-surface border border-surface-border rounded-2xl p-6 space-y-4 shadow-sm animate-in fade-in slide-in-from-top-4 duration-500">
                        <div className="flex items-center gap-3">
                            <div className="w-12 h-12 bg-primary/10 rounded-xl flex items-center justify-center text-primary">
                                <Building2 className="w-6 h-6" />
                            </div>
                            <div>
                                <h3 className="font-bold text-main">{t('dashboard.initialSetupTitle')}</h3>
                                <p className="text-xs text-muted">{t('dashboard.initialSetupDesc')}</p>
                            </div>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                            <Link href="/admin/congregations" className="bg-primary text-white p-4 rounded-xl font-bold text-sm flex items-center justify-between hover:bg-primary-dark transition-all shadow-lg shadow-primary/20">
                                <span>{t('dashboard.selectCongregation')}</span>
                                <ArrowRight className="w-4 h-4" />
                            </Link>
                            <Link href="/orphaned-data" className="bg-surface border border-surface-border p-4 rounded-xl font-bold text-sm flex items-center justify-between hover:bg-background transition-all group">
                                <span className="text-main">{t('dashboard.manageOrphanedData')}</span>
                                <Database className="w-4 h-4 text-orange-500 group-hover:scale-110 transition-transform" />
                            </Link>
                        </div>
                    </section>
                )}

                <section className="space-y-6">
                    <div className="flex items-center gap-2 px-1"><div className="w-1 h-6 bg-primary rounded-full" /><h2 className="text-lg font-bold text-main uppercase text-[12px]">{t('dashboard.ministrySection')}</h2></div>
                    {statsLoading || assignmentsLoading ? (
                        <ActionCenterSkeleton cards={2} showViewAll={true} />
                    ) : (
                        <ActionCenter
                            userName={profileName || user?.displayName || user?.email || 'Publicador'}
                            pendingMapsCount={pendingMapsCount}
                            hasPendingAnnotation={false}
                            noCongregation={!congregationId && !isAdminRoleGlobal}
                            doNotVisitAddresses={(isElder || isServant || role === 'ADMIN') ? doNotVisitAddresses : []}
                            idleTerritories={(isElder || isServant || role === 'ADMIN') ? idleTerritories : []}
                            cityCompletion={(isElder || isServant || role === 'ADMIN') ? cityCompletion : undefined}
                            expiringMaps={expiringMaps}
                            activeWitnessingPoints={activeWitnessingPoints}
                            onAssignTerritory={(t) => router.push(`/share-setup?ids=${t.id}&returnUrl=/dashboard`)}
                            onReviewDoNotVisit={(addr) => {
                                if (addr.territoryId) {
                                    const params = new URLSearchParams();
                                    if (addr.congregationId) params.set('congregationId', addr.congregationId);
                                    if (addr.cityId) params.set('cityId', addr.cityId);
                                    params.set('territoryId', addr.territoryId);
                                    params.set('highlight', addr.id);
                                    router.push(`/my-maps/address?${params.toString()}`);
                                } else {
                                    router.push('/my-maps');
                                }
                            }}
                            limit={4}
                        />
                    )}
                    <SharedHistoryListComponent title={t('dashboard.myCards')} items={myAssignments} icon={User} isLoading={assignmentsLoading} isMine={true} />
                    <VisitsHistory scope="mine" />
                </section>

                {(isElder || isServant || role === 'ADMIN') && (!isCircuitOverseer || !!congregationId) && (
                    <section className="space-y-6">
                        <div className="flex items-center gap-2 px-1"><div className="w-1 h-6 bg-purple-600 rounded-full" /><h2 className="text-lg font-bold text-main uppercase text-[12px]">{t('dashboard.territoryManagementSection')}</h2></div>
                        <SharedHistoryListComponent title={t('dashboard.sentCards')} items={sharedHistory.filter(l => (l.status !== 'completed' && l.status !== 'archived') || isElder || isServant).slice(0, 15)} isLoading={historyLoading} />
                        <VisitsHistory scope="all" />
                    </section>
                )}

                {(isElder || isServant || role === 'ADMIN') && (
                    <section className="space-y-6">
                        <div className="flex items-center gap-2 px-1"><div className="w-1 h-6 bg-emerald-600 rounded-full" /><h2 className="text-lg font-bold text-main uppercase text-[12px]">{isCircuitOverseer && !congregationId ? t('dashboard.circuitSection') : t('dashboard.congregationSection')}</h2></div>
                        <div className="grid grid-cols-2 gap-4">
                            {role === 'ADMIN' && !congregationId && (
                                <div className="col-span-2 bg-surface p-4 rounded-lg shadow-sm border border-surface-border"><p className="text-[10px] font-bold text-muted uppercase">{t('dashboard.statCongregations')}</p><p className="text-2xl font-bold text-main">{stats.congregations}</p></div>
                            )}
                            <div className="bg-surface p-4 rounded-lg shadow-sm border border-surface-border">
                                <p className="text-[10px] font-bold text-muted uppercase">
                                    {congregationType === 'TRADITIONAL' ? t('dashboard.statNeighborhoods') : t('dashboard.statCities')}
                                </p>
                                <p className="text-2xl font-bold text-main">{stats.cities}</p>
                            </div>
                            <div className="bg-surface p-4 rounded-lg shadow-sm border border-surface-border"><p className="text-[10px] font-bold text-muted uppercase">{t('dashboard.statMaps')}</p><p className="text-2xl font-bold text-main">{stats.maps}</p></div>
                            <div className="bg-surface p-4 rounded-lg shadow-sm border border-surface-border"><p className="text-[10px] font-bold text-muted uppercase">{t('dashboard.statAddresses')}</p><p className="text-2xl font-bold text-main">{stats.addresses}</p></div>
                            {(congregationType === 'SIGN_LANGUAGE' || congregationType === 'FOREIGN_LANGUAGE' || (isCircuitOverseer && !congregationId && stats.residents > 0)) && (
                                <div className="bg-surface p-4 rounded-lg shadow-sm border border-surface-border">
                                    <p className="text-[10px] font-bold text-muted uppercase">{t('dashboard.statResidents')}</p>
                                    <p className="text-2xl font-bold text-main">{stats.residents}</p>
                                </div>
                            )}
                            <div className="bg-surface p-4 rounded-lg shadow-sm border border-surface-border"><p className="text-[10px] font-bold text-muted uppercase">{t('dashboard.statVisits')}</p><p className="text-2xl font-bold text-main">{stats.visits}</p></div>
                            <div className="bg-surface p-4 rounded-lg shadow-sm border border-surface-border"><p className="text-[10px] font-bold text-muted uppercase">{t('dashboard.statCoverage')}</p><p className="text-2xl font-bold text-main">{stats.coverage}%</p></div>
                        </div>
                    </section>
                )}
            </main>

            {confirmModal && (
                <ConfirmationModal
                    isOpen={!!confirmModal}
                    onClose={() => setConfirmModal(null)}
                    onConfirm={confirmModal.onConfirm}
                    title={confirmModal.title}
                    description={confirmModal.message}
                    variant={confirmModal.variant as any}
                />
            )}
            <BottomNav />
        </div>
    );
}
