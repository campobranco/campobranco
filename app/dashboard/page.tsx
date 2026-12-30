"use client";

import { useEffect, useState, useCallback, useRef } from "react";
// eslint-disable-next-line no-restricted-imports
import { returnExpiredTerritoryAssignments, purgeExpiredSharedListSnapshots, deleteSharedList } from "@/lib/services/shared_lists";
import { removeCardResponsibleMutation as removeCardResponsible } from "@/lib/contracts/mutations/territoryMutations";
import { formatExpirationTime } from "@/lib/utils/formatters";
import { expandSharedListCards } from "@/lib/utils/cardDisplay";
import { fetchTerritorySummaries } from "@/lib/utils/territorySummaries";
import { useAuth } from "@/app/context/AuthContext";
import { canRemoveResponsible, canDeleteCard } from "@/lib/rbac";
import {
    doc,
    getDocs,
    collection,
    query,
    where,
    and,
    limit,
    getCountFromServer,
    getAggregateFromServer,
    sum,
    serverTimestamp,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    updateDoc
} from "firebase/firestore";
import { db } from "@/lib/firebase";
import { Capacitor } from "@capacitor/core";
import { getAppBaseUrl } from "@/lib/config";
import { sharePath } from "@/lib/utils/shareLink";
import { useAppIcon } from "@/app/context/AppIconContext";
import {
    User,
    Copy,
    Trash2,
    Calendar,
    Clock,
    ExternalLink,
    MoreVertical,
    UserMinus,
    Bell,
    History as HistoryIcon,
    CheckCircle as CheckCircleIcon,
    Building2,
    Search,
    X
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

    const [scCongregations, setScCongregations] = useState<{ id: string; name: string; code?: string }[]>([]);
    const [scCongSearch, setScCongSearch] = useState('');
    const [showScCongDropdown, setShowScCongDropdown] = useState(false);
    const [circuitCategory, setCircuitCategory] = useState<string | null>(null);

    const totalNotifications = pendingMapsCount + expiringMaps.length + activeWitnessingPoints.length + ((isElder || isServant || role === 'ADMIN') ? (idleTerritories.length + doNotVisitAddresses.length) : 0);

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
                    where('assignedTo', '==', userId),
                    where('status', '==', 'active')
                );
                const querySnapshot = await getDocs(q);
                const lists = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as any));
                const processedLists: any[] = lists.map((data: any) => ({
                    ...data,
                    responsibleName: t('dashboard.youLabel')
                }));
                processedLists.sort((a, b) => {
                    const dateA = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt || 0).getTime();
                    const dateB = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt || 0).getTime();
                    return dateB - dateA;
                });

                const territoriesMap = await fetchTerritorySummaries(processedLists);

                const expandedAssignments = expandSharedListCards(processedLists, territoriesMap);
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
                setMyAssignments(expandedAssignments);
                setPendingMapsCount(expandedAssignments.length);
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

    // A permissão de mapas também cuida dos cartões da congregação
    const managesCards = can('maps.edit') || can('maps.delete');

    const fetchSharedHistory = useCallback(async () => {
        if (!congregationId && role !== 'ADMIN') return;
        if (!isElder && !isServant && role !== 'ADMIN' && !managesCards) {
            setSharedHistory([]);
            setHistoryLoading(false);
            return;
        }
        setHistoryLoading(true);
        try {
            const listsRef = collection(db, 'shared_lists');
            let q;
            if (congregationId) {
                q = query(listsRef, where('congregationId', '==', congregationId), where('status', '==', 'active'));
            }
            else if (role !== 'ADMIN') return;
            else q = query(listsRef, where('status', '==', 'active'), limit(50));

            const querySnapshot = await getDocs(q);
            const lists = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
            const processedLists = (lists as any[]).map(data => ({
                ...data,
                responsibleName: data.assignedName || (data.assignedTo === user?.uid ? (profileName || t('dashboard.youLabel')) : t('dashboard.unassigned'))
            }));

            let filteredLists = [...processedLists];
            if (!isElder && !isServant && role !== 'ADMIN' && !managesCards) filteredLists = processedLists.filter(l => l.assignedTo === user?.uid);

            filteredLists.sort((a, b) => {
                const dA = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAt || 0).getTime();
                const dB = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAt || 0).getTime();
                return dB - dA;
            });

            const territoriesMap = await fetchTerritorySummaries(filteredLists);

            setSharedHistory(expandSharedListCards(filteredLists, territoriesMap));
        } catch (err) {
            console.error("Error fetching shared history:", err);
            setHasError(true);
        } finally {
            setHistoryLoading(false);
        }
    }, [congregationId, role, isElder, isServant, user, profileName, managesCards]);

    useEffect(() => {
        if (!congregationId && role !== 'ADMIN' && !isCircuitOverseer) {
            setStatsLoading(false);
            return;
        }
        const fetchStats = async () => {
            setStatsLoading(true);
            try {
                const targetCong = congregationId;

                if (!targetCong && isCircuitOverseer) {
                    setIdleTerritories([]);
                    setDoNotVisitAddresses([]);
                    setActiveWitnessingPoints([]);
                    if (!circuitId) {
                        setStats(prev => ({ ...prev, cities: 0, maps: 0, addresses: 0, visits: 0, coverage: 0 }));
                        return;
                    }
                    const [congsSnap, circuitSnap] = await Promise.all([
                        getDocs(query(collection(db, 'congregations'), where('circuitCode', '==', circuitId))),
                        getDocs(query(collection(db, 'circuits'), where('code', '==', circuitId), limit(1))),
                    ]);
                    const circuitData = circuitSnap.docs[0]?.data() as any;
                    const circuitCat = circuitData?.category || null;
                    setCircuitCategory(circuitCat);
                    const congIds = congsSnap.docs.map(d => d.id);
                    const hasNonTraditional = circuitCat === 'SIGN_LANGUAGE' || circuitCat === 'FOREIGN_LANGUAGE';
                    if (congIds.length === 0) {
                        setStats(prev => ({ ...prev, cities: 0, maps: 0, addresses: 0, visits: 0, residents: 0, coverage: 0 }));
                        return;
                    }

                    let citiesCount = 0;
                    let territoriesCount = 0;
                    let addressesCount = 0;
                    let visitsCount = 0;
                    let residentsCount = 0;
                    const coveredTerritoryIds = new Set<string>();
                    const { start: syStart, end: syEnd } = getServiceYearRange(getServiceYear());
                    const syStartMs = syStart.getTime();
                    const syEndMs = syEnd.getTime();

                    // Lotes de 8: para o SC sem congregação as regras leem cada congregação do `in`,
                    // e uma consulta permite no máximo 10 leituras nas regras.
                    for (let i = 0; i < congIds.length; i += 8) {
                        const chunk = congIds.slice(i, i + 8);
                        const activeAddrQ = query(collection(db, 'addresses'), where('congregationId', 'in', chunk), where('isActive', '==', true));
                        const [cCount, tCount, aCount, vCount, historySnap, resAgg] = await Promise.all([
                            getCountFromServer(query(collection(db, 'cities'), where('congregationId', 'in', chunk))),
                            getCountFromServer(query(collection(db, 'territories'), where('congregationId', 'in', chunk))),
                            getCountFromServer(activeAddrQ),
                            getCountFromServer(query(collection(db, 'visits'), where('congregationId', 'in', chunk))),
                            getDocs(query(collection(db, 'shared_lists'), where('congregationId', 'in', chunk), where('status', 'in', ['completed', 'archived']))),
                            hasNonTraditional ? getAggregateFromServer(activeAddrQ, { totalResidents: sum('residentsCount') }) : Promise.resolve(null),
                        ]);
                        citiesCount += cCount.data().count;
                        territoriesCount += tCount.data().count;
                        addressesCount += aCount.data().count;
                        visitsCount += vCount.data().count;
                        if (resAgg) {
                            residentsCount += resAgg.data().totalResidents || 0;
                        }
                        historySnap.docs.forEach(d => {
                            const data = d.data() as any;
                            const retMs = data.returnedAt?.toDate ? data.returnedAt.toDate().getTime() : (data.returnedAt ? new Date(data.returnedAt).getTime() : 0);
                            if (retMs >= syStartMs && retMs <= syEndMs) {
                                if (data.territoryId) coveredTerritoryIds.add(data.territoryId);
                                if (Array.isArray(data.items)) {
                                    data.items.forEach((id: string) => id && coveredTerritoryIds.add(id));
                                }
                            }
                        });
                    }

                    const coveragePct = territoriesCount > 0
                        ? Math.min(100, Math.round((coveredTerritoryIds.size / territoriesCount) * 100))
                        : 0;

                    setStats(prev => ({
                        ...prev,
                        cities: citiesCount,
                        maps: territoriesCount,
                        addresses: addressesCount,
                        visits: visitsCount,
                        residents: residentsCount,
                        coverage: coveragePct,
                    }));
                    setScCongregations(
                        congsSnap.docs.map(d => {
                            const data = d.data() as any;
                            return { id: d.id, name: data.name || d.id, code: data.code };
                        })
                    );
                    return;
                }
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

                const [citiesSnap, territoriesSnap, addressesSnap, pointsSnap, visitsCountSnap, historySnap] = await Promise.all([
                    getDocs(qCities), getDocs(qTerritories), getDocs(qAddresses),
                    getDocs(qPoints), getCountFromServer(qVisits), getDocs(qHistory)
                ]);

                const citiesData = citiesSnap.docs.map(s => ({ id: s.id, ...s.data() })) as any[];
                const territoriesData = territoriesSnap.docs.map(s => ({ id: s.id, ...s.data() })) as any[];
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

                const dnvList: DoNotVisitAddress[] = addressesSnap.docs
                    .filter(d => (d.data() as any).visitStatus === 'doNotVisit')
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
                    visits: visitsCountSnap.data().count, addresses: addressesSnap.size, residents: totalResidents, publicWitnessing: pointsSnap.size,
                    revisits: 0, pubs: 0, coverage: validTerritories.length > 0 ? Math.floor((coveredCount / validTerritories.length) * 100) : 0
                });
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
        try { await navigator.clipboard.writeText(`${getAppBaseUrl(Capacitor.isNativePlatform())}${sharePath(id, shareToken)}`); toast.success(t('dashboard.linkCopied')); }
        catch (err) { toast.error(t('dashboard.copyError')); }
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
            const res = await removeCardResponsible(id);
            if (!res.success) {
                toast.error(res.error || t('dashboard.removeError'));
                return;
            }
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
                    {(!isMine || items.length > limit) && (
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
                            <div key={list.cardKey || list.id} className="p-4 rounded-lg bg-background border border-surface-border hover:border-primary/30 transition-colors group relative">
                                <div className="flex items-start justify-between gap-2 mb-2">
                                    <div className="min-w-0 flex-1">
                                        <h4 className="font-bold text-main text-sm leading-snug break-words">{list.displayTitle || list.context?.territoryName || list.title || t('dashboard.territoryCardFallback')}</h4>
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
                                        <button onClick={(e) => { e.stopPropagation(); setOpenMenuId(openMenuId === (list.cardKey || list.id) ? null : (list.cardKey || list.id)); }} className="p-1.5 text-muted hover:text-main hover:bg-gray-100 rounded-lg transition-colors"><MoreVertical className="w-4 h-4" /></button>
                                        <ActionSheetModal
                                            isOpen={openMenuId === (list.cardKey || list.id)}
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
                                                    {canRemoveResponsible({ uid: user?.uid, role, congregationId }, list) && (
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
                                            {canDeleteCard({ role, congregationId, canEditMaps: can('maps.edit'), canDeleteMaps: can('maps.delete') }, list) && (
                                                <DropDownItem
                                                    size="lg"
                                                    icon={Trash2}
                                                    label={t('dashboard.deleteCard')}
                                                    variant="danger"
                                                    onClick={() => { setConfirmModal({ title: t('dashboard.deleteConfirmTitle'), message: t('dashboard.deleteConfirmMessage'), variant: 'danger', onConfirm: () => handleDeleteShare(list.id) }); setOpenMenuId(null); }}
                                                />
                                            )}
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
                            {(isCircuitOverseer || role === 'ADMIN') && (
                                <button
                                    type="button"
                                    onClick={async () => {
                                        if (!user) return;
                                        await updateDoc(doc(db, 'users', user.uid), { congregationId: null, updatedAt: serverTimestamp() });
                                        setScCongSearch('');
                                        setShowScCongDropdown(false);
                                    }}
                                    className="ml-1 text-muted hover:text-main p-0.5 rounded-full transition-colors"
                                    aria-label="Sair da congregação"
                                >
                                    <X className="w-3.5 h-3.5" />
                                </button>
                            )}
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

                    {((isCircuitOverseer && circuitId) || role === 'ADMIN') && !congregationId && (
                        <div className="relative mt-2 w-full">
                            <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                                type="text"
                                value={scCongSearch}
                                onChange={async (e) => {
                                    const val = e.target.value;
                                    setScCongSearch(val);
                                    setShowScCongDropdown(true);
                                    if (val.trim().length >= 3 && scCongregations.length === 0) {
                                        const qCongs = isCircuitOverseer && circuitId
                                            ? query(collection(db, 'congregations'), where('circuitCode', '==', circuitId))
                                            : collection(db, 'congregations');
                                        const snap = await getDocs(qCongs);
                                        setScCongregations(
                                            snap.docs.map(d => {
                                                const data = d.data() as any;
                                                return { id: d.id, name: data.name || d.id, code: data.code };
                                            })
                                        );
                                    }
                                }}
                                onFocus={() => setShowScCongDropdown(true)}
                                placeholder="Buscar congregação (nome ou nº)..."
                                className="w-full bg-surface/70 border border-surface-border rounded-lg pl-8 pr-3 py-1.5 text-xs font-medium text-main placeholder:text-muted outline-none focus:border-primary/40"
                            />
                            {showScCongDropdown && scCongSearch.trim().length >= 3 && (
                                <>
                                    <div className="fixed inset-0 z-10" onClick={() => setShowScCongDropdown(false)} />
                                    <div className="absolute left-0 right-0 top-full mt-1 bg-surface border border-surface-border rounded-xl shadow-xl z-20 max-h-60 overflow-y-auto">
                                        {scCongregations
                                            .filter(c => {
                                                const term = scCongSearch.trim().toLowerCase();
                                                return c.name.toLowerCase().includes(term) || String(c.code || '').toLowerCase().includes(term);
                                            })
                                            .map(c => (
                                                <button
                                                    key={c.id}
                                                    type="button"
                                                    onClick={async () => {
                                                        if (!user) return;
                                                        await updateDoc(doc(db, 'users', user.uid), { congregationId: c.id, updatedAt: serverTimestamp() });
                                                        setScCongSearch('');
                                                        setShowScCongDropdown(false);
                                                    }}
                                                    className={`w-full text-left px-3 py-2.5 text-xs font-bold hover:bg-background transition-colors flex items-center justify-between ${congregationId === c.id ? 'text-primary bg-primary/5' : 'text-main'}`}
                                                >
                                                    <span>{c.name}</span>
                                                    {c.code && <span className="text-[10px] text-muted font-medium">#{c.code}</span>}
                                                </button>
                                            ))}
                                    </div>
                                </>
                            )}
                        </div>
                    )}
                </div>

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

                {/* Só a permissão de mapas: os cartões da congregação, sem o resto da gestão */}
                {managesCards && !isElder && !isServant && role !== 'ADMIN' && (
                    <section className="space-y-6">
                        <div className="flex items-center gap-2 px-1"><div className="w-1 h-6 bg-purple-600 rounded-full" /><h2 className="text-lg font-bold text-main uppercase text-[12px]">{t('dashboard.territoryManagementSection')}</h2></div>
                        <SharedHistoryListComponent title={t('dashboard.sentCards')} items={sharedHistory.filter(l => l.status !== 'completed' && l.status !== 'archived').slice(0, 15)} isLoading={historyLoading} />
                    </section>
                )}

                {(isElder || isServant || role === 'ADMIN') && (
                    <section className="space-y-6">
                        <div className="flex items-center gap-2 px-1">
                            <div className="w-1 h-6 bg-emerald-600 rounded-full" />
                            <h2 className="text-lg font-bold text-main uppercase text-[12px]">
                                {isCircuitOverseer && !congregationId ? t('dashboard.circuitSection') : t('dashboard.congregationSection')}
                            </h2>
                            {isCircuitOverseer && !congregationId && circuitId && (
                                <span className="text-[11px] font-bold text-muted uppercase tracking-wider">
                                    {circuitId}
                                </span>
                            )}
                        </div>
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
                            {(congregationType === 'SIGN_LANGUAGE' || congregationType === 'FOREIGN_LANGUAGE' || (isCircuitOverseer && !congregationId && (circuitCategory === 'SIGN_LANGUAGE' || circuitCategory === 'FOREIGN_LANGUAGE' || stats.residents > 0))) && (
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
