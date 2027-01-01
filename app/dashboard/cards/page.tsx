"use client";

import { Suspense, useEffect, useState, useCallback, useRef } from "react";
import { formatExpirationTime } from "@/lib/utils/formatters";
import { deleteSharedListMutation as deleteSharedList, removeCardResponsibleMutation as removeCardResponsible } from "@/lib/contracts/mutations/territoryMutations";
import { logActivityMutation as logActivity } from "@/lib/contracts/mutations/auditMutations";
import { useSearchParams, useRouter } from 'next/navigation';
import { useAuth } from "@/app/context/AuthContext";
import { canRemoveResponsible, canDeleteCard, canUseCardLink, hasCardMenuOptions } from "@/lib/rbac";
import {
    collection,
    query,
    where,
    getDocs,
    limit,
    orderBy,
    startAfter,
    Timestamp,
    QueryDocumentSnapshot,
    QueryConstraint,
    DocumentData,
} from "firebase/firestore";
import { expandSharedListCards, TerritorySummary } from "@/lib/utils/cardDisplay";
import { getServiceYear, getServiceYearRange } from "@/lib/serviceYearUtils";
import { fetchTerritorySummaries } from "@/lib/utils/territorySummaries";
import { useTranslation } from "@/app/context/I18nContext";
import { db } from "@/lib/firebase";
import { Capacitor } from "@capacitor/core";
import { getAppBaseUrl } from "@/lib/config";
import { sharePath } from "@/lib/utils/shareLink";
import Link from 'next/link';
import BottomNav from "@/app/components/BottomNav";
import { ListPageSkeleton, Skeleton } from "@/app/components/Skeleton";
import {
    ArrowLeft,
    Map as MapIcon,
    User,
    Calendar,
    Clock,
    MoreVertical,
    ExternalLink,
    Copy,
    Share2,
    UserMinus,
    CheckCircle2,
    AlertCircle,
    CheckSquare,
    Square,
    ListChecks,
    Trash2
} from 'lucide-react';
import { toast } from 'sonner';
import DropDownItem from "@/app/components/DropDownItem";
import ActionSheetModal from "@/app/components/ActionSheetModal";

const HISTORY_PAGE_SIZE = 10;
const ADMIN_ACTIVE_LIMIT = 100;

const isClosedList = (list: any) => list.status === 'completed' || list.status === 'archived';

const getCreatedMs = (list: any) =>
    list.createdAt?.toDate ? list.createdAt.toDate().getTime() : new Date(list.createdAt || 0).getTime();

function CardsContent() {
    const { t } = useTranslation();
    const searchParams = useSearchParams();
    const router = useRouter();
    const scope = (searchParams.get('scope') as 'mine' | 'managed') || 'mine';

    const { user, role, isElder, isServant, congregationId, isAdminRoleGlobal, canEditMaps, canDeleteMaps, circuitCongregationIds, loading: authLoading } = useAuth();
    const [lists, setLists] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
    const [hasMore, setHasMore] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [territoriesMap, setTerritoriesMap] = useState<Map<string, TerritorySummary>>(new Map());
    const currentServiceYear = getServiceYear();
    const [selectedServiceYear, setSelectedServiceYear] = useState<number>(currentServiceYear);
    const serviceYearOptions = Array.from({ length: 4 }, (_, idx) => currentServiceYear - idx);
    const requestIdRef = useRef(0);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [confirmModal, setConfirmModal] = useState<{
        title: string;
        message: string;
        onConfirm: () => void;
        variant: 'danger' | 'warning';
    } | null>(null);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [isSelectionMode, setIsSelectionMode] = useState(false);

    // Close menu on click outside
    useEffect(() => {
        const handleClickOutside = () => setOpenMenuId(null);
        if (openMenuId) {
            window.addEventListener('click', handleClickOutside);
        }
        return () => window.removeEventListener('click', handleClickOutside);
    }, [openMenuId]);

    // Restrição de quem enxerga o quê. Retorna null quando o usuário não tem o que listar.
    const getOwnerConstraints = useCallback((): QueryConstraint[] | null => {
        if (!user) return null;
        const canManage = isElder || isServant || isAdminRoleGlobal || canEditMaps || canDeleteMaps;
        if (scope === 'mine' || (scope === 'managed' && !canManage)) {
            return [where("assignedTo", "==", user.uid)];
        }
        if (scope !== 'managed') return null;
        if (congregationId) return [where("congregationId", "==", congregationId)];
        return role === 'ADMIN' ? [] : null;
    }, [user, scope, role, isElder, isServant, congregationId, isAdminRoleGlobal, canEditMaps, canDeleteMaps]);

    const toCards = useCallback((docs: QueryDocumentSnapshot<DocumentData>[]) => docs.map(d => {
        const item = d.data() as any;
        return {
            ...item,
            id: d.id,
            responsibleName: scope === 'mine' ? 'Você' : (item.assignedName || (item.assignedTo ? 'Usuário' : 'Não atribuído'))
        };
    }), [scope]);

    // Histórico (concluídos/arquivados) paginado dentro do Ano de Serviço selecionado
    const fetchHistoryPage = useCallback(async (owner: QueryConstraint[], cursor: QueryDocumentSnapshot<DocumentData> | null) => {
        const { start, end } = getServiceYearRange(selectedServiceYear);
        const constraints: QueryConstraint[] = [
            ...owner,
            where("status", "in", ["completed", "archived"]),
            where("createdAt", ">=", Timestamp.fromDate(start)),
            where("createdAt", "<=", Timestamp.fromDate(end)),
            orderBy("createdAt", "desc"),
        ];
        if (cursor) constraints.push(startAfter(cursor));
        constraints.push(limit(HISTORY_PAGE_SIZE + 1));

        const snap = await getDocs(query(collection(db, "shared_lists"), ...constraints));
        const pageDocs = snap.docs.slice(0, HISTORY_PAGE_SIZE);
        return {
            items: toCards(pageDocs),
            cursor: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
            hasMore: snap.docs.length > HISTORY_PAGE_SIZE,
        };
    }, [selectedServiceYear, toCards]);

    const fetchLists = useCallback(async () => {
        if (!user) return;
        const requestId = ++requestIdRef.current;
        setLoading(true);
        setLoadingMore(false);
        setHasMore(false);
        setLastDoc(null);

        try {
            const owner = getOwnerConstraints();
            if (!owner) {
                setLists([]);
                return;
            }

            // Cartões ativos aparecem sempre, independentemente do ano em que foram criados
            const activeConstraints: QueryConstraint[] = [...owner, where("status", "==", "active")];
            if (owner.length === 0) activeConstraints.push(limit(ADMIN_ACTIVE_LIMIT));

            const [activeSnap, history] = await Promise.all([
                getDocs(query(collection(db, "shared_lists"), ...activeConstraints)),
                scope === 'managed' ? fetchHistoryPage(owner, null) : Promise.resolve(null),
            ]);

            const active = toCards(activeSnap.docs).sort((a, b) => getCreatedMs(b) - getCreatedMs(a));
            const allLists = [...active, ...(history?.items ?? [])];
            const territories = await fetchTerritorySummaries(allLists);
            if (requestId !== requestIdRef.current) return;

            setTerritoriesMap(territories);
            setLists(allLists);
            setLastDoc(history?.cursor ?? null);
            setHasMore(history?.hasMore ?? false);
        } catch (e) {
            console.error("Error fetching lists:", e);
            if (requestId === requestIdRef.current) {
                setLists([]);
                toast.error("Erro ao carregar cartões.");
            }
        } finally {
            if (requestId === requestIdRef.current) setLoading(false);
        }
    }, [user, scope, getOwnerConstraints, fetchHistoryPage, toCards]);

    const loadMore = async () => {
        const owner = getOwnerConstraints();
        if (!owner || !lastDoc || loadingMore) return;
        const requestId = requestIdRef.current;
        setLoadingMore(true);
        try {
            const history = await fetchHistoryPage(owner, lastDoc);
            const territories = await fetchTerritorySummaries(history.items);
            if (requestId !== requestIdRef.current) return;

            setTerritoriesMap(prev => new Map([...Array.from(prev), ...Array.from(territories)]));
            setLists(prev => [...prev, ...history.items]);
            setLastDoc(history.cursor);
            setHasMore(history.hasMore);
        } catch (e) {
            console.error("Error loading more lists:", e);
            toast.error("Erro ao carregar mais cartões.");
        } finally {
            if (requestId === requestIdRef.current) setLoadingMore(false);
        }
    };

    useEffect(() => {
        if (!authLoading && user) {
            setSelectedIds([]);
            fetchLists();
        }
    }, [authLoading, user, fetchLists]);

    // Um card por mapa incluso; seleção e ações continuam valendo para o link (list.id)
    const cards = expandSharedListCards<any>(lists, territoriesMap);


    // Handlers
    const handleCopyLink = async (id: string, shareToken?: string | null) => {
        try {
            const shareUrl = `${getAppBaseUrl(Capacitor.isNativePlatform())}${sharePath(id, shareToken)}`;
            await navigator.clipboard.writeText(shareUrl);
            toast.success("Link copiado com sucesso!");
        } catch (err) {
            console.error("Error copying link:", err);
            toast.error("Erro ao copiar link.");
        }
    };

    const handleShareLink = async (id: string, title?: string, shareToken?: string | null) => {
        let shareUrl: string;
        try {
            shareUrl = `${getAppBaseUrl(Capacitor.isNativePlatform())}${sharePath(id, shareToken)}`;
        } catch (err) {
            console.error("Error building share link:", err);
            toast.error("Erro ao gerar link de compartilhamento.");
            return;
        }
        if (navigator.share) {
            try {
                await navigator.share({
                    title: title || 'Campo Branco - Cartão de Território',
                    text: 'Acesse o cartão de território do Campo Branco:',
                    url: shareUrl
                });
            } catch (err) {
                console.error("Error sharing:", err);
            }
        } else {
            handleCopyLink(id, shareToken);
        }
    };

    const handleOpenLink = (id: string, shareToken?: string | null) => {
        router.push(sharePath(id, shareToken));
    };

    const handleDeleteShare = async (id: string) => {
        setConfirmModal(null);
        setLoading(true);
        try {
            const res = await deleteSharedList(id);
            if (!res.success) {
                throw new Error(res.error || "Erro ao excluir.");
            }

            setLists(prev => prev.filter(item => item.id !== id));
            toast.success("Cartão excluído com sucesso.");
        } catch (err: any) {
            console.error("Error deleting share:", err);
            toast.error(err.message || "Erro ao excluir.");
        } finally {
            setLoading(false);
        }
    };

    const handleRemoveResponsible = async (id: string) => {
        setConfirmModal(null);
        try {
            const res = await removeCardResponsible(id);
            if (!res.success) {
                toast.error(res.error || "Erro ao remover responsável.");
                return;
            }

            logActivity({
                level: 'WARN',
                category: 'ASSIGNMENTS',
                action: 'SHARED_LIST_REVOKE',
                message: `SHARED_LIST_REVOKE: Responsável removido do cartão "${id}"`,
                targetId: id
            });

            setLists(prev => prev.map(item => item.id === id ? {
                ...item,
                assignedTo: null,
                assignedName: null,
                responsibleName: scope === 'mine' ? 'Você' : 'Não atribuído',
            } : item));
            toast.success("Responsável removido.");
        } catch (err: any) {
            console.error("Error removing responsible:", err);
            toast.error("Erro ao remover responsável.");
        }
    };

    const handleBulkDelete = async () => {
        setConfirmModal(null);
        setLoading(true);
        try {
            // Um por um: cada cartão desfaz a própria designação antes de sumir
            // Arquivados (S-13) e os que este usuário não exclui ficam
            const deletable = selectedIds.filter(id => lists.some(list =>
                list.id === id && canDeleteCard({ role, congregationId, circuitCongregationIds, canEditMaps, canDeleteMaps }, list)));
            for (const id of deletable) {
                const res = await deleteSharedList(id);
                if (!res.success) throw new Error(res.error || "Erro ao excluir cartões.");
            }

            setLists(prev => prev.filter(item => !deletable.includes(item.id)));
            toast.success(`${deletable.length} cartões excluídos.`);
            const kept = selectedIds.length - deletable.length;
            if (kept > 0) toast.info(`${kept} cartões mantidos: arquivados (S-13) não são excluídos.`);
            setSelectedIds([]);
            setIsSelectionMode(false);
        } catch (err: any) {
            console.error("Bulk delete error:", err);
            toast.error(err.message || "Erro ao excluir cartões.");
        } finally {
            setLoading(false);
        }
    };

    const handleBulkRemoveResponsible = async () => {
        setConfirmModal(null);
        setLoading(true);
        try {
            const removable = selectedIds.filter(id => lists.some(list =>
                list.id === id && canRemoveResponsible({ uid: user?.uid, role, congregationId, circuitCongregationIds }, list)));
            let removed = 0;
            for (const id of removable) {
                const res = await removeCardResponsible(id);
                if (res.success) removed++;
            }

            fetchLists();
            setSelectedIds([]);
            setIsSelectionMode(false);
            if (removed > 0) {
                toast.success(`Responsáveis removidos de ${removed} cartões.`);
            }
            const kept = selectedIds.length - removed;
            if (kept > 0) {
                toast.info(`${kept} cartões mantidos: cartões fechados preservam o responsável no S-13.`);
            }
        } catch (err) {
            console.error("Bulk remove responsible error:", err);
            toast.error("Erro ao remover responsáveis.");
        } finally {
            setLoading(false);
        }
    };

    const toggleIdSelection = (id: string) => {
        setSelectedIds(prev =>
            prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
        );
    };

    const toggleSelectAll = () => {
        if (selectedIds.length === lists.length) {
            setSelectedIds([]);
        } else {
            setSelectedIds(lists.map(l => l.id));
        }
    };

    const formatDate = (dateValue: any) => {
        if (!dateValue) return 'N/A';

        // Check if it's a Firestore Timestamp and has the toDate method
        const date = typeof dateValue.toDate === 'function' ? dateValue.toDate() : new Date(dateValue);

        // Still invalid date fallback
        if (isNaN(date.getTime())) return 'N/A';

        return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
    };

    return (
        <div className="bg-background min-h-screen font-sans pb-24 transition-colors duration-300">
            {/* Header */}
            <header className="px-6 py-4 bg-surface border-b border-surface-border flex items-center justify-between sticky top-0 z-40">
                <div className="flex items-center gap-4">
                    <Link href="/dashboard" className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors">
                        <ArrowLeft className="w-5 h-5 text-gray-600 dark:text-gray-400" />
                    </Link>
                    <div className="flex flex-col">
                        <h1 className="font-bold text-lg text-main leading-tight">
                            {scope === 'mine' ? 'Meus Cartões' : 'Cartões Enviados'}
                        </h1>
                        <span className="text-[10px] text-primary dark:text-blue-400 font-bold uppercase tracking-widest">
                            {scope === 'mine' ? 'Designações Pessoais' : 'Gestão de Territórios'}
                        </span>
                    </div>
                </div>

                {scope === 'managed' && (isElder || isServant || isAdminRoleGlobal || canEditMaps || canDeleteMaps) && !loading && lists.length > 0 && (
                    <button
                        onClick={() => {
                            setIsSelectionMode(!isSelectionMode);
                            if (isSelectionMode) setSelectedIds([]);
                        }}
                        className={`p-2 rounded-lg transition-all ${isSelectionMode ? 'bg-primary text-white shadow-lg' : 'bg-surface border border-surface-border text-muted hover:text-main'}`}
                    >
                        <ListChecks className="w-5 h-5" />
                    </button>
                )}
            </header>

            {/* Selection Toolbar */}
            {isSelectionMode && (
                <div className="bg-primary/5 dark:bg-blue-900/10 border-b border-primary/20 px-6 py-3 sticky top-[73px] z-30 animate-in slide-in-from-top-4 duration-300">
                    <div className="max-w-xl mx-auto flex items-center justify-between">
                        <div className="flex items-center gap-3">
                            <button
                                onClick={toggleSelectAll}
                                className="flex items-center gap-2 text-xs font-bold text-primary dark:text-blue-400"
                            >
                                {selectedIds.length === lists.length ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                                {selectedIds.length === lists.length ? 'Desmarcar Tudo' : 'Selecionar Tudo'}
                            </button>
                            <span className="text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded-full font-black">
                                {selectedIds.length} selecionado(s)
                            </span>
                        </div>

                        {selectedIds.length > 0 && (
                            <div className="flex items-center gap-2">
                                <button
                                    onClick={() => setConfirmModal({
                                        title: 'Remover Responsáveis?',
                                        message: `Deseja remover o responsável de ${selectedIds.length} cartões selecionados?`,
                                        variant: 'warning',
                                        onConfirm: handleBulkRemoveResponsible
                                    })}
                                    className="p-1.5 bg-orange-100 dark:bg-orange-900/30 text-orange-600 dark:text-orange-400 rounded-lg transition-colors border border-orange-200 dark:border-orange-800/30"
                                    title="Remover responsáveis em massa"
                                >
                                    <UserMinus className="w-4 h-4" />
                                </button>
                                <button
                                    onClick={() => setConfirmModal({
                                        title: 'Excluir Selecionados?',
                                        message: `Deseja excluir definitivamente os ${selectedIds.length} cartões selecionados?`,
                                        variant: 'danger',
                                        onConfirm: handleBulkDelete
                                    })}
                                    className="p-1.5 bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 rounded-lg transition-colors border border-red-200 dark:border-red-800/30"
                                    title="Excluir em massa"
                                >
                                    <Trash2 className="w-4 h-4" />
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            <main className="max-w-xl mx-auto px-6 py-8">
                {/* Icon Banner */}
                <div className="mb-6 bg-surface p-4 rounded-lg border border-surface-border flex items-center gap-3 shadow-sm">
                    <div className={`
                        p-2 rounded-lg
                        ${scope === 'mine' ? 'bg-primary-light dark:bg-blue-900/30 text-primary' : 'bg-purple-100 dark:bg-purple-900/30 text-purple-600'}
                    `}>
                        {scope === 'mine' ? <User className="w-5 h-5" /> : <MapIcon className="w-5 h-5" />}
                    </div>
                    <p className="text-sm text-gray-600 dark:text-muted font-medium leading-tight">
                        {scope === 'mine'
                            ? "Abaixo estão listado os cartões que você está trabalhando no momento."
                            : "Abaixo estão todos os cartões de território que foram enviados para os publicadores."
                        }
                    </p>
                </div>

                {scope === 'managed' && (
                    <div className="mb-4 flex items-center justify-between gap-3">
                        <span className="text-[10px] font-bold text-muted uppercase tracking-widest">Histórico por ano de serviço</span>
                        <select
                            aria-label="Ano de Serviço"
                            value={selectedServiceYear}
                            onChange={(e) => setSelectedServiceYear(Number(e.target.value))}
                            className="shrink-0 rounded-xl border border-surface-border bg-surface px-3 py-1.5 text-xs font-bold text-main focus:outline-none focus:ring-2 focus:ring-primary"
                        >
                            {serviceYearOptions.map((year) => (
                                <option key={year} value={year}>Ano {year}</option>
                            ))}
                        </select>
                    </div>
                )}

                {loading ? (
                    <div className="space-y-3" role="status" aria-busy="true">
                        <span className="sr-only">Carregando...</span>
                        {Array.from({ length: 4 }).map((_, idx) => (
                            <div key={idx} className="p-4 rounded-lg bg-surface border border-surface-border space-y-2.5">
                                <Skeleton className="h-4 w-3/5" />
                                <Skeleton className="h-3 w-1/3" />
                            </div>
                        ))}
                    </div>
                ) : cards.length === 0 ? (
                    <div className="text-center py-12 opacity-50 bg-surface rounded-lg border border-dashed border-surface-border">
                        <p className="text-sm text-muted">Nenhum cartão encontrado.</p>
                    </div>
                ) : (
                    <div className="space-y-3">
                        {cards.map((list) => (
                            <div
                                key={list.cardKey}
                                onClick={() => isSelectionMode && toggleIdSelection(list.id)}
                                className={`p-4 rounded-lg bg-surface border ${selectedIds.includes(list.id) ? 'border-primary border-2 shadow-md' : 'border-surface-border'} hover:border-blue-200 dark:hover:border-blue-800 transition-all group relative shadow-sm ${isSelectionMode ? 'cursor-pointer active:scale-[0.98]' : ''}`}
                            >
                                {isSelectionMode && (
                                    <div className="absolute right-4 top-4">
                                        {selectedIds.includes(list.id)
                                            ? <CheckCircle2 className="w-5 h-5 text-primary" />
                                            : <div className="w-5 h-5 rounded-full border-2 border-surface-border" />
                                        }
                                    </div>
                                )}
                                <div className="flex items-start justify-between mb-2">
                                    <div className="min-w-0">
                                        <h4 className="font-bold text-main text-sm truncate">
                                            {list.displayTitle || (list.context?.territoryName ? `${list.context.territoryName} - ${list.context.featuredDetails || 'Mapa'}` : (list.title || "Cartão de Território"))}
                                        </h4>
                                        <div className="flex items-center gap-1.5 mt-1">
                                            <User className="w-3 h-3 text-muted" />
                                            <span className="text-[10px] font-bold text-muted truncate">{list.responsibleName}</span>
                                        </div>
                                    </div>
                                    <div className="shrink-0 pt-1 flex items-center gap-2">
                                        {isClosedList(list) ? (
                                            <span className="bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 text-[9px] font-black px-2 py-0.5 rounded-lg uppercase tracking-wider">Concluído</span>
                                        ) : (
                                            <span className="bg-primary-light dark:bg-blue-900/30 text-primary-dark dark:text-blue-400 text-[9px] font-black px-2 py-0.5 rounded-lg uppercase tracking-wider">Ativo</span>
                                        )}
                                    </div>
                                </div>

                                <div className="flex items-center justify-between pt-2 border-t border-surface-border/50">
                                    <div className="flex items-center gap-4">
                                        <div className="flex items-center gap-1">
                                            <Calendar className="w-3 h-3 text-muted" />
                                            <span className="text-[10px] text-muted font-medium">Início: {formatDate(list.createdAt)}</span>
                                        </div>
                                        {isClosedList(list) ? (
                                            <div className="flex items-center gap-1">
                                                <CheckCircle2 className="w-3 h-3 text-green-500" />
                                                <span className="text-[10px] text-muted font-medium">Fim: {formatDate(list.returnedAt || list.updatedAt || list.createdAt)}</span>
                                            </div>
                                        ) : list.expiresAt && formatExpirationTime(list.expiresAt) && (
                                            <div className="flex items-center gap-1">
                                                <Clock className="w-3 h-3 text-orange-400" />
                                                <span className={`text-[10px] font-bold ${(list.expiresAt && (list.expiresAt.seconds * 1000 - Date.now()) < 5 * 24 * 60 * 60 * 1000)
                                                    ? 'text-red-500 dark:text-red-400'
                                                    : 'text-orange-500 dark:text-orange-400'
                                                    }`}>
                                                    {formatExpirationTime(list.expiresAt)}
                                                </span>
                                            </div>
                                        )}
                                    </div>

                                    <div className="relative">
                                        {!isSelectionMode && hasCardMenuOptions({ uid: user?.uid, role, congregationId, circuitCongregationIds, canEditMaps, canDeleteMaps }, list) && (
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setOpenMenuId(openMenuId === list.cardKey ? null : list.cardKey);
                                                }}
                                                className="p-1.5 text-muted hover:text-main hover:bg-surface rounded-lg transition-all shadow-sm"
                                            >
                                                <MoreVertical className="w-4 h-4" />
                                            </button>
                                        )}

                                        <ActionSheetModal
                                            isOpen={openMenuId === list.cardKey}
                                            onClose={() => setOpenMenuId(null)}
                                            title={list.displayTitle}
                                        >
                                            {canUseCardLink(list) && (
                                                <>
                                                    <DropDownItem
                                                        size="lg"
                                                        icon={ExternalLink}
                                                        label="Abrir Link"
                                                        variant="primary"
                                                        onClick={() => { handleOpenLink(list.id, list.shareToken); setOpenMenuId(null); }}
                                                    />
                                                    <DropDownItem
                                                        size="lg"
                                                        icon={Copy}
                                                        label="Copiar Link"
                                                        variant="neutral"
                                                        onClick={() => { handleCopyLink(list.id, list.shareToken); setOpenMenuId(null); }}
                                                    />
                                                    <DropDownItem
                                                        size="lg"
                                                        icon={Share2}
                                                        label="Enviar Link"
                                                        variant="neutral"
                                                        onClick={() => { handleShareLink(list.id, list.title, list.shareToken); setOpenMenuId(null); }}
                                                    />
                                                </>
                                            )}
                                            {canRemoveResponsible({ uid: user?.uid, role, congregationId, circuitCongregationIds }, list) && (
                                                <DropDownItem
                                                    size="lg"
                                                    icon={UserMinus}
                                                    label="Remover Responsável"
                                                    variant="orange"
                                                    onClick={() => {
                                                        setConfirmModal({
                                                            title: 'Remover Responsável?',
                                                            message: 'Tem certeza que deseja remover o responsável?',
                                                            variant: 'warning',
                                                            onConfirm: () => handleRemoveResponsible(list.id)
                                                        });
                                                        setOpenMenuId(null);
                                                    }}
                                                />
                                            )}
                                            {canDeleteCard({ role, congregationId, circuitCongregationIds, canEditMaps, canDeleteMaps }, list) && (
                                                <DropDownItem
                                                    size="lg"
                                                    icon={Trash2}
                                                    label="Excluir"
                                                    variant="danger"
                                                    onClick={() => {
                                                        setConfirmModal({
                                                            title: 'Excluir Cartão?',
                                                            message: 'Tem certeza que deseja excluir? O link deixará de funcionar.',
                                                            variant: 'danger',
                                                            onConfirm: () => handleDeleteShare(list.id)
                                                        });
                                                        setOpenMenuId(null);
                                                    }}
                                                />
                                            )}
                                        </ActionSheetModal>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {!loading && hasMore && (
                    <div className="pt-4 flex justify-center">
                        <button
                            type="button"
                            onClick={loadMore}
                            disabled={loadingMore}
                            className="px-5 py-2 rounded-full bg-surface border border-surface-border text-xs font-bold text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                        >
                            {loadingMore ? t('common.loading') : t('common.loadMore')}
                        </button>
                    </div>
                )}
            </main>

            {confirmModal && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
                    <div className="bg-surface rounded-xl w-full max-w-xs p-6 shadow-2xl animate-in zoom-in-95 duration-300 border border-surface-border">
                        <div className="flex flex-col items-center text-center">
                            <div className={`w-16 h-16 ${confirmModal.variant === 'danger' ? 'bg-red-100 dark:bg-red-900/20 text-red-600' : 'bg-orange-100 dark:bg-orange-900/20 text-orange-600'} rounded-full flex items-center justify-center mb-4`}>
                                {confirmModal.variant === 'danger' ? <Trash2 className="w-8 h-8" /> : <AlertCircle className="w-8 h-8" />}
                            </div>
                            <h2 className="text-lg font-bold text-main mb-2">{confirmModal.title}</h2>
                            <p className="text-sm text-muted mb-6">{confirmModal.message}</p>
                            <div className="flex flex-col w-full gap-2">
                                <button
                                    onClick={confirmModal.onConfirm}
                                    className={`w-full py-3 ${confirmModal.variant === 'danger' ? 'bg-red-600 hover:bg-red-700' : 'bg-orange-600 hover:bg-orange-700'} text-white rounded-lg font-bold text-sm transition-colors`}
                                >
                                    Confirmar
                                </button>
                                <button
                                    onClick={() => setConfirmModal(null)}
                                    className="w-full py-3 bg-background text-muted rounded-lg font-bold text-sm hover:bg-surface-highlight border border-surface-border transition-colors"
                                >
                                    Cancelar
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
            <BottomNav />
        </div>
    );
}

export default function CardsPage() {
    return (
        <Suspense fallback={<ListPageSkeleton showSearch={false} showBack={true} rightActions={0} contentMaxWidthClass="max-w-xl mx-auto" gridClassName="grid-cols-1 gap-3" cards={4} />}>
            <CardsContent />
        </Suspense>
    );
}
