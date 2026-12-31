"use client";

import { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import {
    Plus,
    Search,
    Building2,
    Trash2,
    Users,
    MoreVertical,
    Pencil,
    X,
    Database,
    ChevronLeft,
    LogIn,
    LogOut
} from 'lucide-react';
import { db } from '@/lib/firebase';
import {
    collection,
    doc,
    getDoc,
    getDocs,
    orderBy,
    query,
    // TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
    // eslint-disable-next-line no-restricted-imports
    updateDoc,
} from 'firebase/firestore';
import Link from 'next/link';
import { useAuth } from '@/app/context/AuthContext';
import { useTranslation } from '@/app/context/I18nContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { categoryForCircuitCode, normalizeCongregationCategory, parseCircuitParam, visibleCongregations } from '@/lib/utils/circuitFilter';
import { toast } from 'sonner';
import { isFirestoreAssertionError } from '@/lib/utils/firestoreErrors';
import BottomNav from '@/app/components/BottomNav';
import ConfirmationModal from '@/app/components/ConfirmationModal';
import { ListPageSkeleton, Skeleton } from '@/app/components/Skeleton';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { getCongregations, saveCongregation, deleteCongregation, migrateCongregation } from '@/lib/services/admin';
import DropDownItem from '@/app/components/DropDownItem';
import ActionSheetModal from '@/app/components/ActionSheetModal';



interface Congregation {
    id: string;
    name: string;
    city?: string;
    termType?: 'city' | 'neighborhood';
    category?: string;
    code?: string;
    circuitCode?: string;
    createdAt?: any;
}

interface CircuitOption {
    id: string;
    code: string;
    region?: string | null;
    category?: string | null;
}

const CATEGORY_LABELS: Record<string, string> = {
    'TRADITIONAL': 'Tradicional',
    'SIGN_LANGUAGE': 'Língua de sinais',
    'FOREIGN_LANGUAGE': 'Língua estrangeira'
};

function CongregationsContent() {
    const { t } = useTranslation();
    const { user, isAdminRoleGlobal, isCircuitOverseer, circuitId: userCircuitId, loading: authLoading, congregationId: userCongId } = useAuth();
    const [confirmModal, setConfirmModal] = useState<{
        title: string;
        message: string;
        onConfirm: () => void;
        variant: 'danger' | 'info';
    } | null>(null);
    const router = useRouter();
    const circuitFilter = parseCircuitParam(useSearchParams().get('circuit'));
    const [congregations, setCongregations] = useState<Congregation[]>([]);
    const [circuits, setCircuits] = useState<CircuitOption[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [isHeaderMenuOpen, setIsHeaderMenuOpen] = useState(false);
    const [editingCongregation, setEditingCongregation] = useState<Congregation | null>(null);
    const deletingRef = useRef(false);

    // Form states
    const [newName, setNewName] = useState('');
    const [newCity, setNewCity] = useState('');
    const [newTermType, setNewTermType] = useState<'city' | 'neighborhood'>('city');
    const [customId, setCustomId] = useState('');
    const [newCode, setNewCode] = useState('');
    const [newCircuitCode, setNewCircuitCode] = useState('');
    const [newStartDate, setNewStartDate] = useState('2024-09-01');
    const [circuitSearch, setCircuitSearch] = useState('');
    const [showCircuitDropdown, setShowCircuitDropdown] = useState(false);
    const [categoryFilter, setCategoryFilter] = useState('Todas');

    // View state
    const [currentView, setCurrentView] = useState('grid');
    useEffect(() => {
        if (typeof window !== 'undefined') {
            const params = new URLSearchParams(window.location.search);
            setCurrentView(params.get('view') || 'grid');
        }
    }, []);

    // Carrega a lista de congregações via API server-side (Firebase Admin SDK)
    // Evita problemas com índices e regras de segurança do Firestore client-side
    const fetchCongregations = useCallback(async () => {
        if (!user) return;
        try {
            setLoading(true);
            const res = await getCongregations(isCircuitOverseer && !userCongId ? userCircuitId : null);
            if (!res.success) throw new Error(res.error || 'Erro ao carregar');
            setCongregations(res.congregations || []);
        } catch (error) {
            console.error("Error fetching congregations:", error);
            toast.error(isFirestoreAssertionError(error) ? t('admin.congregations.reloadRequired') : "Erro ao carregar congregações");
        } finally {
            setLoading(false);
        }
    }, [user, isCircuitOverseer, userCongId, userCircuitId, t]);

    useEffect(() => {
        if (authLoading) return;

        if (!isAdminRoleGlobal && !isCircuitOverseer) {
            router.push('/dashboard');
            return;
        }

        fetchCongregations();

        if (isAdminRoleGlobal) {
            getDocs(query(collection(db, 'circuits'), orderBy('code')))
                .then(snap => {
                    setCircuits(snap.docs.map(d => ({
                        id: d.id,
                        code: d.data().code || d.id,
                        region: d.data().region || null,
                        category: d.data().category || null
                    })));
                })
                .catch(err => console.error('Error fetching circuits:', err));
        } else if (isCircuitOverseer && userCircuitId) {
            // SC lê só o próprio circuito (firestore.rules: read se role SC e
            // resource.code == circuitId dele); query na coleção inteira falharia.
            // O id do documento é o próprio código (saveCircuit: finalId = code).
            getDoc(doc(db, 'circuits', userCircuitId))
                .then(snap => {
                    if (!snap.exists()) return;
                    setCircuits([{
                        id: snap.id,
                        code: snap.data().code || snap.id,
                        region: snap.data().region || null,
                        category: snap.data().category || null
                    }]);
                })
                .catch(err => console.error('Error fetching circuit:', err));
        }
    }, [authLoading, isAdminRoleGlobal, isCircuitOverseer, userCircuitId, router, fetchCongregations]);

    const handleCreateCongregation = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newName.trim()) return;

        try {
            setLoading(true);

            // Se houver mudança de ID em uma congregação existente, aciona migração
            if (editingCongregation) {
                const oldId = editingCongregation.id;
                const newId = customId.trim();

                if (newId && newId !== oldId) {
                    setConfirmModal({
                        title: 'Mudança de ID Detectada',
                        message: 'O sistema irá migrar AUTOMATICAMENTE todos os dados vinculados para o novo ID. Deseja continuar?',
                        variant: 'info',
                        onConfirm: async () => {
                            setConfirmModal(null);
                            setLoading(true);
                            try {
                                const resMigrate = await migrateCongregation(oldId, newId);

                                if (!resMigrate.success) throw new Error(resMigrate.error);

                                toast.success("Migração concluída com sucesso!");
                                setIsCreateModalOpen(false);
                            } catch (e: any) {
                                toast.error("Erro na migração: " + e.message);
                            } finally {
                                setLoading(false);
                            }
                        }
                    });
                    return;
                }
            }

            const trimmedCode = newCode.trim();
            if (!/^\d{6}$/.test(trimmedCode)) {
                toast.error(t('admin.congregations.modal.codeInvalid'));
                return;
            }
            const effectiveCircuitCode = (!isAdminRoleGlobal && isCircuitOverseer && userCircuitId)
                ? userCircuitId
                : newCircuitCode;
            const trimmedCircuitCode = effectiveCircuitCode.trim().toUpperCase();
            if (!/^[A-Z]{2}-\d{2}$/.test(trimmedCircuitCode)) {
                toast.error(t('admin.congregations.modal.circuitCodeInvalid'));
                return;
            }

            if (!newStartDate) {
                toast.error('Informe a data de início da congregação.');
                return;
            }

            // Tipo segue exatamente o circuito; circuito sem categoria válida
            // não vira Tradicional silencioso: barra com erro claro.
            let category = categoryForCircuitCode(circuits, trimmedCircuitCode);
            if (!category) {
                const circuitSnap = await getDoc(doc(db, 'circuits', trimmedCircuitCode)).catch(() => null);
                category = normalizeCongregationCategory(circuitSnap?.data()?.category);
            }
            if (!category) {
                toast.error(t('admin.congregations.modal.typeRequired'));
                return;
            }

            // Chamada para a API client-side
            const result = await saveCongregation({
                id: editingCongregation?.id,
                name: newName.trim(),
                city: newCity.trim() || null,
                category,
                termType: newTermType,
                customId: customId.trim() || null,
                code: trimmedCode,
                circuitCode: trimmedCircuitCode,
                startDate: newStartDate || '2024-09-01',
                syncMembers: isAdminRoleGlobal
            });

            if (!result.success) {
                throw new Error(result.error || 'Erro ao salvar congregação');
            }

            toast.success('Congregação salva com sucesso!');
            setIsCreateModalOpen(false);
            setEditingCongregation(null);
            resetForm();
            fetchCongregations(); // Recarrega a lista após salvar
        } catch (error: any) {
            console.error("Error saving congregation:", error);
            toast.error(isFirestoreAssertionError(error) ? t('admin.congregations.reloadRequired') : `Erro: ${error.message || "Erro ao salvar congregação."}`);
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (id: string, force: boolean = false) => {
        if (!id || deletingRef.current) return;
        deletingRef.current = true;
        setConfirmModal(null);
        setLoading(true);
        try {
            const resData = await deleteCongregation(id, force);

            if (!resData.success) {
                // Exclusão forçada, com dados dentro, continua só do ADMIN
                if (resData.code === 'HAS_RELATIONS' && isAdminRoleGlobal) {
                    setConfirmModal({
                        title: 'Limpeza Total Necessária',
                        message: resData.error || '',
                        variant: 'danger',
                        onConfirm: () => handleDelete(id, true) // Chama novamente com force=true
                    });
                    return;
                }
                throw new Error(resData.error || 'Erro ao excluir congregação');
            }

            if (resData.alreadyDeleted) {
                toast.success(t('admin.congregations.alreadyDeleted'));
            } else {
                toast.success(force ? "Limpeza total e exclusão concluídas!" : "Congregação excluída com sucesso!");
            }
            // Sai da tela na hora, sem depender do recarregamento
            setCongregations(prev => prev.filter(c => c.id !== id));
            await fetchCongregations();
        } catch (error: any) {
            console.error("Error deleting:", error);
            toast.error(isFirestoreAssertionError(error) ? t('admin.congregations.reloadRequired') : error.message || "Erro ao excluir congregação.");
        } finally {
            deletingRef.current = false;
            setLoading(false);
        }
    };

    const handleEnterCongregation = async (congId: string) => {
        if (!user) return;
        try {
            setLoading(true);
            await updateDoc(doc(db, 'users', user.uid), {
                congregationId: congId,
                updatedAt: new Date().toISOString()
            });
            toast.success("Congregação selecionada!");
            // Forçamos o recarregamento do perfil no AuthContext via reload
            setTimeout(() => window.location.reload(), 500);
        } catch (e) {
            console.error("Erro ao entrar:", e);
            toast.error("Falha ao selecionar congregação.");
        } finally {
            setLoading(false);
        }
    };

    const handleLeaveCongregation = async () => {
        if (!user) return;
        try {
            setLoading(true);
            await updateDoc(doc(db, 'users', user.uid), {
                congregationId: null,
                updatedAt: new Date().toISOString()
            });
            toast.success("Você saiu da congregação.");
            setTimeout(() => window.location.reload(), 500);
        } catch (e) {
            console.error("Erro ao sair:", e);
            toast.error("Falha ao sair da congregação.");
        } finally {
            setLoading(false);
        }
    };

    const resetForm = () => {
        setNewName('');
        setNewCity('');
        setNewTermType('city');
        setCustomId('');
        setNewCode('');
        setNewCircuitCode('');
        setNewStartDate('2024-09-01');
        setCircuitSearch('');
        setShowCircuitDropdown(false);
    };

    const openCreateModal = () => {
        setEditingCongregation(null);
        resetForm();
        if (isAdminRoleGlobal && circuitFilter) {
            const matchedCircuit = circuits.find(c => c.code === circuitFilter);
            setNewCircuitCode(circuitFilter);
            setCircuitSearch(matchedCircuit?.region ? `${matchedCircuit.code} — ${matchedCircuit.region}` : circuitFilter);
        }
        setIsCreateModalOpen(true);
    };

    // Tipo exibido (bloqueado) e salvo: exatamente o do circuito selecionado
    // (o do SC, o escolhido no dropdown ou o da congregação em edição).
    const selectedCircuitCategory = categoryForCircuitCode(
        circuits,
        (!isAdminRoleGlobal && isCircuitOverseer && userCircuitId) ? userCircuitId : newCircuitCode
    ) || '';

    const scopedCongregations = visibleCongregations(
        congregations,
        { isAdmin: isAdminRoleGlobal, isCircuitOverseer, userCircuitId },
        circuitFilter
    );

    const categories = Array.from(new Set(scopedCongregations.map(c => c.category).filter(Boolean))) as string[];

    const filtered = scopedCongregations.filter(c => {
        const matchesSearch = c.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
            c.city?.toLowerCase().includes(searchTerm.toLowerCase()) ||
            c.category?.toLowerCase().includes(searchTerm.toLowerCase());
        const matchesCategory = categoryFilter === 'Todas' || c.category === categoryFilter;
        return matchesSearch && matchesCategory;
    });

    if (authLoading) return <ListPageSkeleton showBack={true} showBottomNav={true} rightActions={1} headerMaxWidthClass="max-w-5xl mx-auto" contentMaxWidthClass="max-w-5xl mx-auto" cards={6} />;

    return (
        <div className="min-h-screen bg-background pb-32 font-sans text-main">
            <header className="bg-surface border-b border-surface-border sticky top-0 z-40 px-4 sm:px-6 py-3 sm:py-4">
                <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 sm:gap-4 min-w-0 flex-1">
                        <Link href="/settings" className="p-2 -ml-2 sm:ml-0 hover:bg-background rounded-lg transition-colors text-muted hover:text-main shrink-0">
                            <ChevronLeft className="w-6 h-6" />
                        </Link>
                        <div>
                            <h1 className="text-lg sm:text-xl font-bold text-main tracking-tight">{t('admin.congregations.title')}</h1>
                            <p className="text-xs text-muted font-medium">
                                {circuitFilter || (isCircuitOverseer && !isAdminRoleGlobal && userCircuitId)
                                    ? t('admin.congregations.circuitFilterBadge', { code: (circuitFilter || userCircuitId)! })
                                    : t('admin.congregations.subtitle')}
                            </p>
                        </div>
                    </div>
                    {(isAdminRoleGlobal || isCircuitOverseer) && (
                        <>
                            <button
                                onClick={openCreateModal}
                                className="hidden sm:flex bg-primary hover:bg-primary-dark text-white font-bold py-2 px-4 rounded-lg items-center gap-2 text-sm whitespace-nowrap shrink-0 shadow-lg shadow-primary-light/500/30 transition-all active:scale-95"
                            >
                                <Plus className="w-4 h-4 shrink-0" />
                                {t('admin.congregations.newButton')}
                            </button>

                            <div className="relative sm:hidden shrink-0">
                                <button
                                    onClick={() => setIsHeaderMenuOpen((prev) => !prev)}
                                    aria-label={t('admin.congregations.newButton')}
                                    className="p-2 hover:bg-background rounded-lg text-muted hover:text-main transition-colors"
                                >
                                    <MoreVertical className="w-5 h-5" />
                                </button>
                                <ActionSheetModal
                                    isOpen={isHeaderMenuOpen}
                                    onClose={() => setIsHeaderMenuOpen(false)}
                                    title={t('admin.congregations.title')}
                                >
                                    <DropDownItem
                                        size="lg"
                                        onClick={() => {
                                            setIsHeaderMenuOpen(false);
                                            openCreateModal();
                                        }}
                                        icon={Plus}
                                        label={t('admin.congregations.newButton')}
                                        variant="primary"
                                    />
                                </ActionSheetModal>
                            </div>
                        </>
                    )}
                </div>
            </header>

            <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5 sm:space-y-6">
                <div className="relative group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted w-5 h-5 group-focus-within:text-primary-light/500 transition-colors" />
                    <input
                        type="text"
                        placeholder={t('admin.congregations.searchPlaceholder')}
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full bg-surface border border-surface-border text-main text-sm font-medium rounded-lg py-4 pl-12 pr-4 shadow-sm focus:ring-2 focus:ring-primary-light/500/20 focus:outline-none transition-all placeholder:text-muted"
                    />
                </div>

                {circuitFilter && (
                    <button
                        type="button"
                        onClick={() => router.replace('/admin/congregations')}
                        className="inline-flex items-center gap-2 px-3 py-2 rounded-md text-xs font-bold bg-surface text-main border border-primary-light/500 hover:bg-background transition-colors"
                    >
                        <span>{t('admin.congregations.circuitFilterBadge', { code: circuitFilter })}</span>
                        <span className="flex items-center gap-1 text-muted">
                            <X className="w-3.5 h-3.5" /> {t('admin.congregations.clearCircuitFilter')}
                        </span>
                    </button>
                )}

                {!loading && categories.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 sm:gap-2">
                        <button
                            onClick={() => setCategoryFilter('Todas')}
                            className={`px-2.5 sm:px-4 py-2 rounded-md text-[11px] sm:text-xs font-bold whitespace-nowrap transition-all border ${categoryFilter === 'Todas' ? 'bg-primary text-white border-primary shadow-md shadow-primary-light/500/20' : 'bg-surface text-muted border-surface-border hover:border-primary-light/500'}`}
                        >
                            {t('admin.congregations.allTypes')}
                        </button>
                        {categories.sort().map(cat => (
                            <button
                                key={cat}
                                onClick={() => setCategoryFilter(cat)}
                                className={`px-2.5 sm:px-4 py-2 rounded-md text-[11px] sm:text-xs font-bold whitespace-nowrap transition-all border ${categoryFilter === cat ? 'bg-primary text-white border-primary shadow-md shadow-primary-light/500/20' : 'bg-surface text-muted border-surface-border hover:border-primary-light/500'}`}
                            >
                                {cat === 'TRADITIONAL' || cat === 'Tradicional'
                                    ? t('settings.congregation.types.traditional')
                                    : cat === 'SIGN_LANGUAGE' || cat === 'Língua de Sinais'
                                        ? t('settings.congregation.types.signLanguage')
                                        : cat === 'FOREIGN_LANGUAGE' || cat === 'Língua Estrangeira'
                                            ? t('settings.congregation.types.foreignLanguage')
                                            : CATEGORY_LABELS[cat] || cat}
                            </button>
                        ))}
                    </div>
                )}

                {loading ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4" role="status" aria-busy="true">
                        <span className="sr-only">{t('common.loading')}</span>
                        {Array.from({ length: 4 }).map((_, idx) => (
                            <div key={idx} className="bg-surface rounded-lg p-5 border border-surface-border flex items-center gap-4">
                                <Skeleton className="w-12 h-12 rounded-lg shrink-0" />
                                <div className="space-y-2 flex-1">
                                    <Skeleton className="h-4 w-3/5" />
                                    <Skeleton className="h-3 w-2/5" />
                                </div>
                            </div>
                        ))}
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="text-center py-12 opacity-50">
                        <Building2 className="w-16 h-16 mx-auto mb-4 text-muted" />
                        <p className="text-muted font-medium">
                            {isCircuitOverseer && !isAdminRoleGlobal && !userCircuitId
                                ? t('admin.congregations.noCircuitAssigned')
                                : circuitFilter && scopedCongregations.length === 0
                                    ? t('admin.congregations.emptyCircuit', { code: circuitFilter })
                                    : t('admin.congregations.empty')}
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4">
                        {filtered.map((cong) => {
                            const categoryLabel = !cong.category
                                ? null
                                : cong.category === 'TRADITIONAL' || cong.category === 'Tradicional'
                                    ? t('settings.congregation.types.traditional')
                                    : cong.category === 'SIGN_LANGUAGE' || cong.category === 'Língua de Sinais'
                                        ? t('settings.congregation.types.signLanguage')
                                        : cong.category === 'FOREIGN_LANGUAGE' || cong.category === 'Língua Estrangeira'
                                            ? t('settings.congregation.types.foreignLanguage')
                                            : CATEGORY_LABELS[cong.category] || cong.category;

                            const cardContent = (
                                <>
                                    <div className={`w-12 h-12 rounded-lg flex items-center justify-center shrink-0 ${userCongId === cong.id ? 'bg-primary-light/50 dark:bg-blue-900/20 text-primary dark:text-blue-400 group-hover:scale-110 transition-transform' : 'bg-gray-100 dark:bg-gray-800 text-muted'}`}>
                                        <Building2 className="w-6 h-6" />
                                    </div>
                                    <div className="min-w-0 flex-1 space-y-1">
                                        {cong.circuitCode && (
                                            <p className="text-[10px] font-bold text-primary dark:text-blue-400 uppercase tracking-wider">
                                                {cong.circuitCode}
                                            </p>
                                        )}
                                        <h3 className={`font-bold leading-snug ${userCongId === cong.id ? 'text-main' : 'text-muted'}`}>
                                            {cong.name}
                                        </h3>
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            {cong.code && (
                                                <span className="text-[10px] font-mono font-semibold text-muted bg-background border border-surface-border px-1.5 py-0.5 rounded">
                                                    #{cong.code}
                                                </span>
                                            )}
                                            {categoryLabel && (
                                                <span className="px-1.5 py-0.5 bg-primary-light/50 dark:bg-blue-900/20 text-primary dark:text-blue-400 rounded-md text-[9px] font-black uppercase tracking-tight border border-primary-light dark:border-blue-800/30">
                                                    {categoryLabel}
                                                </span>
                                            )}
                                        </div>
                                        {userCongId !== cong.id && (
                                            <p className="text-[9px] text-orange-500 font-bold uppercase tracking-tight pt-0.5">
                                                {t('admin.congregations.enterHint')}
                                            </p>
                                        )}
                                    </div>
                                </>
                            );

                            return (
                            <div
                                key={cong.id}
                                onClick={() => setOpenMenuId(openMenuId === cong.id ? null : cong.id)}
                                className="bg-surface rounded-lg p-4 sm:p-5 border border-surface-border shadow-sm hover:shadow-md transition-all flex items-center justify-between gap-2 group cursor-pointer"
                            >
                                <div className={`flex items-center gap-3 sm:gap-4 flex-1 min-w-0 ${userCongId !== cong.id ? 'opacity-80' : ''}`}>
                                    {cardContent}
                                </div>
                                <div className="relative" onClick={(e) => e.stopPropagation()}>

                                    <ActionSheetModal
                                        isOpen={openMenuId === cong.id}
                                        onClose={() => setOpenMenuId(null)}
                                        title={cong.name}
                                    >
                                        {userCongId === cong.id ? (
                                            <DropDownItem
                                                size="lg"
                                                icon={LogOut}
                                                label={t('admin.congregations.actions.leave')}
                                                variant="orange"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setOpenMenuId(null);
                                                    handleLeaveCongregation();
                                                }}
                                            />
                                        ) : (
                                            <DropDownItem
                                                size="lg"
                                                icon={LogIn}
                                                label={t('admin.congregations.actions.enter')}
                                                variant="primary"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setOpenMenuId(null);
                                                    handleEnterCongregation(cong.id);
                                                }}
                                            />
                                        )}

                                        {(isAdminRoleGlobal || isCircuitOverseer) && (
                                            <DropDownItem
                                                size="lg"
                                                icon={Pencil}
                                                label={t('admin.congregations.actions.edit')}
                                                variant="neutral"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setOpenMenuId(null);
                                                    setEditingCongregation(cong);
                                                    setNewName(cong.name);
                                                    setNewCity(cong.city || '');
                                                    setNewTermType(cong.termType || 'city');
                                                    setCustomId(cong.id);
                                                    setNewCode(cong.code || '');
                                                    setNewCircuitCode(cong.circuitCode || '');
                                                    setNewStartDate((cong as any).startDate || '2024-09-01');
                                                    const matchedCircuit = circuits.find(c => c.code === cong.circuitCode);
                                                    setCircuitSearch(matchedCircuit ? (matchedCircuit.region ? `${matchedCircuit.code} — ${matchedCircuit.region}` : matchedCircuit.code) : (cong.circuitCode || ''));
                                                    setShowCircuitDropdown(false);
                                                    setIsCreateModalOpen(true);
                                                }}
                                            />
                                        )}

                                        {(isAdminRoleGlobal || isCircuitOverseer) && (
                                            <DropDownItem
                                                size="lg"
                                                icon={Trash2}
                                                label={t('admin.congregations.actions.delete')}
                                                variant="danger"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setOpenMenuId(null);
                                                    setConfirmModal({
                                                        title: t('admin.congregations.deleteConfirm.title'),
                                                        message: t('admin.congregations.deleteConfirm.message', { name: cong.name }),
                                                        variant: 'danger',
                                                        onConfirm: () => handleDelete(cong.id)
                                                    });
                                                }}
                                            />
                                        )}
                                    </ActionSheetModal>
                                </div>
                            </div>
                            );
                        })}
                    </div>
                )}
            </main>

            {isCreateModalOpen && (
                <div className="fixed inset-0 z-[60] overflow-y-auto bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
                    <div className="flex min-h-full items-center justify-center p-2 pb-20 text-center sm:p-6">
                        <div className="relative w-full max-w-md transform rounded-xl bg-surface p-4 sm:p-8 text-left shadow-2xl transition-all border border-surface-border animate-in zoom-in-95 duration-300">
                            <div className="flex justify-between items-start mb-4 sm:mb-6">
                                <h2 className="text-2xl font-bold text-main tracking-tight">{editingCongregation ? t('admin.congregations.modal.editTitle') : t('admin.congregations.modal.createTitle')}</h2>
                                <button onClick={() => setIsCreateModalOpen(false)} className="p-2 hover:bg-background rounded-full transition-colors">
                                    <X className="w-6 h-6 text-muted" />
                                </button>
                            </div>

                            <form onSubmit={handleCreateCongregation} className="space-y-4">
                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">{t('admin.congregations.modal.codeLabel')}</label>
                                    <input
                                        required
                                        type="text"
                                        inputMode="numeric"
                                        maxLength={6}
                                        value={newCode}
                                        onChange={e => setNewCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                                        className="w-full bg-background border border-surface-border rounded-lg py-3 px-4 text-sm font-bold focus:ring-2 focus:ring-primary-light/500/20 focus:border-primary-light/500 transition-all text-main placeholder-muted"
                                        placeholder={t('admin.congregations.modal.codePlaceholder')}
                                    />
                                </div>
                                <div className="space-y-1.5 relative">
                                    <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">{t('admin.congregations.modal.circuitCodeLabel')}</label>
                                    <div className="relative">
                                        <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                                        <input
                                            required
                                            type="text"
                                            disabled={!isAdminRoleGlobal}
                                            value={circuitSearch || (!isAdminRoleGlobal ? (userCircuitId || '') : '')}
                                            onChange={e => {
                                                if (!isAdminRoleGlobal) return;
                                                const val = e.target.value;
                                                setCircuitSearch(val);
                                                setShowCircuitDropdown(true);
                                                if (!val.trim()) {
                                                    setNewCircuitCode('');
        setNewStartDate('2024-09-01');
                                                } else if (newCircuitCode && !val.toUpperCase().startsWith(newCircuitCode)) {
                                                    setNewCircuitCode('');
        setNewStartDate('2024-09-01');
                                                }
                                            }}
                                            onFocus={() => { if (isAdminRoleGlobal) setShowCircuitDropdown(true); }}
                                            placeholder={t('admin.circuits.searchPlaceholder')}
                                            className={`w-full bg-background border border-surface-border rounded-lg py-3 pl-10 pr-9 text-sm font-bold focus:ring-2 focus:ring-primary-light/500/20 focus:border-primary-light/500 transition-all text-main placeholder-muted ${!isAdminRoleGlobal ? 'opacity-70 cursor-not-allowed' : ''}`}
                                        />
                                        {isAdminRoleGlobal && (circuitSearch || newCircuitCode) && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setNewCircuitCode('');
        setNewStartDate('2024-09-01');
                                                    setCircuitSearch('');
                                                    setShowCircuitDropdown(true);
                                                }}
                                                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-main p-0.5"
                                                aria-label={t('admin.congregations.noCircuitOption')}
                                            >
                                                <X className="w-4 h-4" />
                                            </button>
                                        )}
                                    </div>
                                    {showCircuitDropdown && (
                                        <>
                                            <div className="fixed inset-0 z-10" onClick={() => setShowCircuitDropdown(false)} />
                                            <div className="absolute left-0 right-0 top-full mt-1 bg-surface border border-surface-border rounded-xl shadow-2xl z-20 max-h-52 overflow-y-auto">
                                                {circuits
                                                    .filter(c => {
                                                        const term = circuitSearch.trim().toLowerCase();
                                                        if (!term) return true;
                                                        return c.code.toLowerCase().includes(term) || (c.region && c.region.toLowerCase().includes(term));
                                                    })
                                                    .map(c => (
                                                        <button
                                                            key={c.id}
                                                            type="button"
                                                            onClick={() => {
                                                                setNewCircuitCode(c.code);
                                                                setCircuitSearch(c.region ? `${c.code} — ${c.region}` : c.code);
                                                                setShowCircuitDropdown(false);
                                                            }}
                                                            className={`w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-background transition-colors border-b border-surface-border/50 last:border-b-0 ${newCircuitCode === c.code ? 'bg-primary/5 text-primary' : 'text-main'}`}
                                                        >
                                                            {c.code}{c.region ? ` — ${c.region}` : ''}
                                                        </button>
                                                    ))}
                                                {circuits.filter(c => {
                                                    const term = circuitSearch.trim().toLowerCase();
                                                    if (!term) return true;
                                                    return c.code.toLowerCase().includes(term) || (c.region && c.region.toLowerCase().includes(term));
                                                }).length === 0 && (
                                                    <p className="px-4 py-3 text-xs text-muted text-center">{t('admin.circuits.empty')}</p>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">{t('admin.congregations.modal.nameLabel')}</label>
                                    <input
                                        required
                                        type="text"
                                        value={newName}
                                        onChange={(e) => setNewName(e.target.value)}
                                        className="w-full bg-background border border-surface-border rounded-lg py-3 px-4 text-sm font-bold focus:ring-2 focus:ring-primary-light/500/20 focus:border-primary-light/500 transition-all text-main placeholder-muted"
                                        placeholder={t('admin.congregations.modal.namePlaceholder')}
                                    />
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">{t('admin.congregations.modal.cityLabel')}</label>
                                    <input
                                        type="text"
                                        value={newCity}
                                        onChange={(e) => setNewCity(e.target.value)}
                                        className="w-full bg-background border border-surface-border rounded-lg py-3 px-4 text-sm font-bold focus:ring-2 focus:ring-primary-light/500/20 focus:border-primary-light/500 transition-all text-main placeholder-muted"
                                        placeholder={t('admin.congregations.modal.cityPlaceholder')}
                                    />
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">{t('admin.congregations.modal.typeLabel')}</label>
                                    <select
                                        disabled
                                        value={selectedCircuitCategory}
                                        className="w-full bg-background border border-surface-border rounded-lg py-3 px-4 text-sm font-bold text-main appearance-none opacity-70 cursor-not-allowed"
                                    >
                                        <option value="" disabled>{t('admin.congregations.modal.typePlaceholder')}</option>
                                        <option value="TRADITIONAL">{t('settings.congregation.types.traditional')}</option>
                                        <option value="SIGN_LANGUAGE">{t('settings.congregation.types.signLanguage')}</option>
                                        <option value="FOREIGN_LANGUAGE">{t('settings.congregation.types.foreignLanguage')}</option>
                                    </select>
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">{t('admin.congregations.modal.orgModeLabel')}</label>
                                    <div className="flex gap-2 p-1 bg-background border border-surface-border rounded-lg">
                                        <button
                                            type="button"
                                            onClick={() => setNewTermType('city')}
                                            className={`flex-1 py-2 px-4 rounded-md text-xs font-bold transition-all ${newTermType === 'city' ? 'bg-primary text-white shadow-md' : 'text-muted hover:text-main'}`}
                                        >
                                            {t('settings.congregation.grouping.cities')}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setNewTermType('neighborhood')}
                                            className={`flex-1 py-2 px-4 rounded-md text-xs font-bold transition-all ${newTermType === 'neighborhood' ? 'bg-primary text-white shadow-md' : 'text-muted hover:text-main'}`}
                                        >
                                            {t('settings.congregation.grouping.neighborhoods')}
                                        </button>
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">{t('admin.congregations.modal.customIdLabel')}</label>
                                    <input
                                        type="text"
                                        disabled={!isAdminRoleGlobal}
                                        value={customId}
                                        onChange={e => setCustomId(e.target.value.toLowerCase().replace(/\s+/g, '-'))}
                                        className={`w-full bg-background border border-surface-border rounded-lg py-3 px-4 text-sm font-bold focus:ring-2 focus:ring-primary-light/500/20 focus:border-primary-light/500 transition-all text-main placeholder-muted ${!isAdminRoleGlobal ? 'opacity-70 cursor-not-allowed' : ''}`}
                                        placeholder={t('admin.congregations.modal.customIdPlaceholder')}
                                    />
                                    <p className="text-[10px] text-muted italic">{t('admin.congregations.modal.customIdHint')}</p>
                                    {editingCongregation && (
                                        <p className="text-[10px] text-orange-500 font-bold mt-1">
                                            {t('admin.congregations.modal.customIdWarning')}
                                        </p>
                                    )}
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">Data de Início</label>
                                    <input
                                        required
                                        type="date"
                                        value={newStartDate}
                                        onChange={e => setNewStartDate(e.target.value)}
                                        className="w-full bg-background border border-surface-border rounded-lg py-3 px-4 text-sm font-bold focus:ring-2 focus:ring-primary-light/500/20 focus:border-primary-light/500 transition-all text-main"
                                    />
                                    <p className="text-[10px] text-muted italic">Define o início do histórico nos Relatórios e S-13.</p>
                                </div>

                                <div className="pt-4 flex gap-3">
                                    <button
                                        type="button"
                                        onClick={() => setIsCreateModalOpen(false)}
                                        className="flex-1 bg-background hover:bg-surface-highlight text-muted hover:text-main border border-surface-border font-bold py-3.5 rounded-lg transition-all active:scale-95"
                                    >
                                        {t('common.cancel')}
                                    </button>
                                    <button
                                        type="submit"
                                        className="flex-1 bg-primary hover:bg-primary-dark text-white font-bold py-3.5 rounded-lg shadow-lg shadow-primary-light/500/30 transition-all active:scale-95"
                                    >
                                        {editingCongregation ? t('common.save') : t('admin.congregations.modal.createButton')}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>
            )}

            <ConfirmationModal
                isOpen={!!confirmModal}
                onClose={() => setConfirmModal(null)}
                onConfirm={() => confirmModal?.onConfirm()}
                title={confirmModal?.title || ''}
                message={confirmModal?.message || ''}
                confirmText={t('admin.congregations.deleteConfirm.confirm')}
                variant={confirmModal?.variant || 'danger'}
                isLoading={loading}
            />
            <BottomNav />
        </div>
    );
}

export default function CongregationsPage() {
    return (
        <Suspense fallback={<ListPageSkeleton showBack={true} showBottomNav={true} rightActions={1} headerMaxWidthClass="max-w-5xl mx-auto" contentMaxWidthClass="max-w-5xl mx-auto" cards={6} />}>
            <CongregationsContent />
        </Suspense>
    );
}
