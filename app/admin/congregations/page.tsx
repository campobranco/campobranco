"use client";

import { useState, useEffect, useCallback } from 'react';
import {
    Plus,
    Search,
    Building2,
    Loader2,
    Trash2,
    ArrowRight,
    MapPin,
    Users,
    MoreVertical,
    Pencil,
    X,
    Database,
    ChevronLeft,
    AlertCircle,
    LogIn,
    LogOut
} from 'lucide-react';
import { db } from '@/lib/firebase';
import {
    collection,
    doc,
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
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import BottomNav from '@/app/components/BottomNav';
import ConfirmationModal from '@/app/components/ConfirmationModal';
import { ListPageSkeleton, Skeleton } from '@/app/components/Skeleton';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { getCongregations, saveCongregation, deleteCongregation, migrateCongregation } from '@/lib/services/admin';
import DropDownItem from '@/app/components/DropDownItem';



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
}

const CATEGORY_LABELS: Record<string, string> = {
    'TRADITIONAL': 'Tradicional',
    'SIGN_LANGUAGE': 'Língua de sinais',
    'FOREIGN_LANGUAGE': 'Língua estrangeira'
};

export default function CongregationsPage() {
    const { t } = useTranslation();
    const { user, isAdminRoleGlobal, isCircuitOverseer, circuitId: userCircuitId, loading: authLoading, congregationId: userCongId } = useAuth();
    const [confirmModal, setConfirmModal] = useState<{
        title: string;
        message: string;
        onConfirm: () => void;
        variant: 'danger' | 'info';
    } | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);
    const router = useRouter();
    const [congregations, setCongregations] = useState<Congregation[]>([]);
    const [circuits, setCircuits] = useState<CircuitOption[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [editingCongregation, setEditingCongregation] = useState<Congregation | null>(null);

    // Form states
    const [newName, setNewName] = useState('');
    const [newCity, setNewCity] = useState('');
    const [newCategory, setNewCategory] = useState('');
    const [newTermType, setNewTermType] = useState<'city' | 'neighborhood'>('city');
    const [customId, setCustomId] = useState('');
    const [newCode, setNewCode] = useState('');
    const [newCircuitCode, setNewCircuitCode] = useState('');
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
            const res = await getCongregations();
            if (!res.success) throw new Error(res.error || 'Erro ao carregar');
            setCongregations(res.congregations || []);
        } catch (error) {
            console.error("Error fetching congregations:", error);
            toast.error("Erro ao carregar congregações");
        } finally {
            setLoading(false);
        }
    }, [user]);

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
                        region: d.data().region || null
                    })));
                })
                .catch(err => console.error('Error fetching circuits:', err));
        }
    }, [authLoading, isAdminRoleGlobal, isCircuitOverseer, router, fetchCongregations]);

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
            const trimmedCircuitCode = newCircuitCode.trim().toUpperCase();
            if (!/^[A-Z]{2}-\d{2}$/.test(trimmedCircuitCode)) {
                toast.error(t('admin.congregations.modal.circuitCodeInvalid'));
                return;
            }

            // Chamada para a API client-side
            const result = await saveCongregation({
                id: editingCongregation?.id,
                name: newName.trim(),
                city: newCity.trim() || null,
                category: newCategory.trim() || null,
                termType: newTermType,
                customId: customId.trim() || null,
                code: trimmedCode,
                circuitCode: trimmedCircuitCode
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
            toast.error(`Erro: ${error.message || "Erro ao salvar congregação."}`);
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (id: string, force: boolean = false) => {
        if (!id) return;
        setConfirmModal(null);
        setLoading(true);
        try {
            const resData = await deleteCongregation(id, force);

            if (!resData.success) {
                if (resData.code === 'HAS_RELATIONS') {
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

            toast.success(force ? "Limpeza total e exclusão concluídas!" : "Congregação excluída com sucesso!");
            fetchCongregations(); // Recarrega a lista após excluir
        } catch (error: any) {
            console.error("Error deleting:", error);
            toast.error(error.message || "Erro ao excluir congregação.");
        } finally {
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
        setNewCategory('');
        setNewTermType('city');
        setCustomId('');
        setNewCode('');
        setNewCircuitCode('');
        setCircuitSearch('');
        setShowCircuitDropdown(false);
    };

    const scopedCongregations = congregations.filter(c =>
        isAdminRoleGlobal || (isCircuitOverseer && !!userCircuitId && c.circuitCode === userCircuitId)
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
            <header className="bg-surface border-b border-surface-border sticky top-0 z-40 px-6 py-4">
                <div className="max-w-5xl mx-auto flex items-center justify-between">
                    <div className="flex items-center gap-4">
                        <Link href="/settings" className="p-2 hover:bg-background rounded-lg transition-colors text-muted hover:text-main">
                            <ChevronLeft className="w-6 h-6" />
                        </Link>
                        <div>
                            <h1 className="text-xl font-bold text-main tracking-tight">{t('admin.congregations.title')}</h1>
                            <p className="text-xs text-muted font-medium">
                                {isCircuitOverseer && !isAdminRoleGlobal && userCircuitId
                                    ? t('admin.congregations.circuitFilterBadge', { code: userCircuitId })
                                    : t('admin.congregations.subtitle')}
                            </p>
                        </div>
                    </div>
                    {isAdminRoleGlobal && (
                        <button
                            onClick={() => {
                                setEditingCongregation(null);
                                resetForm();
                                setIsCreateModalOpen(true);
                            }}
                            className="bg-primary hover:bg-primary-dark text-white font-bold py-2 px-4 rounded-lg flex items-center gap-2 shadow-lg shadow-primary-light/500/30 transition-all active:scale-95"
                        >
                            <Plus className="w-4 h-4" />
                            {t('admin.congregations.newButton')}
                        </button>
                    )}
                </div>
            </header>

            <main className="max-w-5xl mx-auto px-6 py-8 space-y-6">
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

                {!loading && categories.length > 0 && (
                    <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none">
                        <button
                            onClick={() => setCategoryFilter('Todas')}
                            className={`px-4 py-2 rounded-md text-xs font-bold whitespace-nowrap transition-all border ${categoryFilter === 'Todas' ? 'bg-primary text-white border-primary shadow-md shadow-primary-light/500/20' : 'bg-surface text-muted border-surface-border hover:border-primary-light/500'}`}
                        >
                            {t('admin.congregations.allTypes')}
                        </button>
                        {categories.sort().map(cat => (
                            <button
                                key={cat}
                                onClick={() => setCategoryFilter(cat)}
                                className={`px-4 py-2 rounded-md text-xs font-bold whitespace-nowrap transition-all border ${categoryFilter === cat ? 'bg-primary text-white border-primary shadow-md shadow-primary-light/500/20' : 'bg-surface text-muted border-surface-border hover:border-primary-light/500'}`}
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
                                : t('admin.congregations.empty')}
                        </p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4">
                        {filtered.map((cong) => (
                            <div key={cong.id} className="bg-surface rounded-lg p-5 border border-surface-border shadow-sm hover:shadow-md transition-all flex items-center justify-between group">
                                {userCongId === cong.id ? (
                                    <Link href={`/my-maps/city?congregationId=${cong.id}`} className="flex items-center gap-4 flex-1 min-w-0">
                                        <div className="w-12 h-12 rounded-lg bg-primary-light/50 dark:bg-blue-900/20 flex items-center justify-center text-primary dark:text-blue-400 group-hover:scale-110 transition-transform">
                                            <Building2 className="w-6 h-6" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 mb-0.5">
                                                <h3 className="font-bold text-main truncate">{cong.name}</h3>
                                                {isAdminRoleGlobal && (
                                                    <span className="text-[9px] font-mono bg-background border border-surface-border text-muted px-1.5 py-0.5 rounded uppercase leading-none">
                                                        ID: {cong.id.length > 8 ? `${cong.id.substring(0, 8)}...` : cong.id}
                                                    </span>
                                                )}
                                            </div>
                                            <p className="text-[10px] text-muted truncate">
                                                {cong.city ? `${cong.city} • ` : ''}
                                                {cong.code ? `#${cong.code} • ` : ''}
                                                {cong.circuitCode ? `${cong.circuitCode} • ` : ''}
                                                {t('admin.congregations.modeLabel')}: {cong.termType === 'neighborhood' ? t('settings.congregation.grouping.neighborhoods') : t('settings.congregations.grouping.cities')}
                                            </p>
                                            {cong.category && (
                                                <div className="mt-1.5">
                                                    <span className="px-1.5 py-0.5 bg-primary-light/50 dark:bg-blue-900/20 text-primary dark:text-blue-400 rounded-md text-[8px] font-black uppercase tracking-tighter border border-primary-light dark:border-blue-800/30">
                                                        {cong.category === 'TRADITIONAL' || cong.category === 'Tradicional'
                                                            ? t('settings.congregation.types.traditional')
                                                            : cong.category === 'SIGN_LANGUAGE' || cong.category === 'Língua de Sinais'
                                                                ? t('settings.congregation.types.signLanguage')
                                                                : cong.category === 'FOREIGN_LANGUAGE' || cong.category === 'Língua Estrangeira'
                                                                    ? t('settings.congregation.types.foreignLanguage')
                                                                    : CATEGORY_LABELS[cong.category] || cong.category}
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    </Link>
                                ) : (
                                    <div className="flex items-center gap-4 flex-1 min-w-0 opacity-70">
                                        <div className="w-12 h-12 rounded-lg bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-muted">
                                            <Building2 className="w-6 h-6" />
                                        </div>
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2 mb-0.5">
                                                <h3 className="font-bold text-muted truncate">{cong.name}</h3>
                                            </div>
                                            <p className="text-[9px] text-orange-500 font-bold uppercase tracking-tight">
                                                {t('admin.congregations.enterHint')}
                                            </p>
                                        </div>
                                    </div>
                                )}
                                <div className="relative">
                                    <button
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenMenuId(openMenuId === cong.id ? null : cong.id);
                                        }}
                                        className="p-2 text-muted hover:text-main hover:bg-background rounded-lg transition-colors"
                                    >
                                        <MoreVertical className="w-5 h-5" />
                                    </button>

                                    {openMenuId === cong.id && (
                                        <>
                                            <div
                                                className="fixed inset-0 z-40"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    setOpenMenuId(null);
                                                }}
                                            ></div>
                                            <div className="absolute right-0 top-full mt-1 w-48 bg-surface border border-surface-border rounded-xl shadow-2xl z-50 p-1 animate-in fade-in zoom-in-95 duration-200 origin-top-right">
                                                {isAdminRoleGlobal && (
                                                    <DropDownItem
                                                        icon={Pencil}
                                                        label={t('admin.congregations.actions.edit')}
                                                        variant="neutral"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setOpenMenuId(null);
                                                            setEditingCongregation(cong);
                                                            setNewName(cong.name);
                                                            setNewCity(cong.city || '');
                                                            setNewCategory(cong.category || 'TRADITIONAL');
                                                            setNewTermType(cong.termType || 'city');
                                                            setCustomId(cong.id);
                                                            setNewCode(cong.code || '');
                                                            setNewCircuitCode(cong.circuitCode || '');
                                                            const matchedCircuit = circuits.find(c => c.code === cong.circuitCode);
                                                            setCircuitSearch(matchedCircuit ? (matchedCircuit.region ? `${matchedCircuit.code} — ${matchedCircuit.region}` : matchedCircuit.code) : (cong.circuitCode || ''));
                                                            setShowCircuitDropdown(false);
                                                            setIsCreateModalOpen(true);
                                                        }}
                                                    />
                                                )}

                                                {userCongId === cong.id ? (
                                                    <DropDownItem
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

                                                {isAdminRoleGlobal && (
                                                    <>
                                                        <div className="h-px bg-surface-border my-1"></div>

                                                        <DropDownItem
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
                                                    </>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </main>

            {isCreateModalOpen && (
                <div className="fixed inset-0 z-[60] overflow-y-auto bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
                    <div className="flex min-h-full items-center justify-center p-4 pb-24 text-center sm:p-6">
                        <div className="relative w-full max-w-md transform rounded-xl bg-surface p-8 text-left shadow-2xl transition-all border border-surface-border animate-in zoom-in-95 duration-300">
                            <div className="flex justify-between items-start mb-6">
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
                                            value={circuitSearch}
                                            onChange={e => {
                                                const val = e.target.value;
                                                setCircuitSearch(val);
                                                setShowCircuitDropdown(true);
                                                if (!val.trim()) {
                                                    setNewCircuitCode('');
                                                } else if (newCircuitCode && !val.toUpperCase().startsWith(newCircuitCode)) {
                                                    setNewCircuitCode('');
                                                }
                                            }}
                                            onFocus={() => setShowCircuitDropdown(true)}
                                            placeholder={t('admin.circuits.searchPlaceholder')}
                                            className="w-full bg-background border border-surface-border rounded-lg py-3 pl-10 pr-9 text-sm font-bold focus:ring-2 focus:ring-primary-light/500/20 focus:border-primary-light/500 transition-all text-main placeholder-muted"
                                        />
                                        {(circuitSearch || newCircuitCode) && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setNewCircuitCode('');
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
                                        required
                                        value={newCategory}
                                        onChange={(e) => setNewCategory(e.target.value)}
                                        className="w-full bg-background border border-surface-border rounded-lg py-3 px-4 text-sm font-bold focus:ring-2 focus:ring-primary-light/500/20 focus:border-primary-light/500 transition-all text-main appearance-none"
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
                                        value={customId}
                                        onChange={e => setCustomId(e.target.value.toLowerCase().replace(/\s+/g, '-'))}
                                        className="w-full bg-background border border-surface-border rounded-lg py-3 px-4 text-sm font-bold focus:ring-2 focus:ring-primary-light/500/20 focus:border-primary-light/500 transition-all text-main placeholder-muted"
                                        placeholder={t('admin.congregations.modal.customIdPlaceholder')}
                                    />
                                    <p className="text-[10px] text-muted italic">{t('admin.congregations.modal.customIdHint')}</p>
                                    {editingCongregation && (
                                        <p className="text-[10px] text-orange-500 font-bold mt-1">
                                            {t('admin.congregations.modal.customIdWarning')}
                                        </p>
                                    )}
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
