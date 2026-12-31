"use client";

import ActionSheetModal from '@/app/components/ActionSheetModal';
import DropDownItem from '@/app/components/DropDownItem';

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/app/context/AuthContext';
import { useTranslation } from '@/app/context/I18nContext';
import { useRouter } from 'next/navigation';
import {
    Globe,
    Plus,
    Search,
    Loader2,
    ArrowLeft,
    Pencil,
    Trash2,
    Building2,
    X,
    UserCheck,
    User
} from 'lucide-react';
import { collection, getDocs, orderBy, query } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { isMasterEmail } from '@/lib/rbac';
import { saveCircuitMutation, deleteCircuitMutation } from '@/lib/contracts/mutations/circuitMutations';
import { toast } from 'sonner';
import BottomNav from '@/app/components/BottomNav';
import ConfirmationModal from '@/app/components/ConfirmationModal';

interface Circuit {
    id: string;
    code: string;
    region?: string | null;
    category?: string | null;
    overseerId?: string | null;
    overseerName?: string | null;
    overseerEmail?: string | null;
    createdAt?: string;
}

interface UserOption {
    id: string;
    name?: string;
    email: string;
    role?: string;
    circuitId?: string | null;
}

export default function AdminCircuitsPage() {
    const { user, loading: authLoading, isAdminRoleGlobal } = useAuth();
    const { t } = useTranslation();
    const router = useRouter();

    const [circuits, setCircuits] = useState<Circuit[]>([]);
    const [users, setUsers] = useState<UserOption[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');

    // Modal state
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [editingCircuit, setEditingCircuit] = useState<Circuit | null>(null);
    const [code, setCode] = useState('');
    const [region, setRegion] = useState('');
    const [category, setCategory] = useState('TRADITIONAL');
    const [selectedOverseerId, setSelectedOverseerId] = useState('');
    const [overseerSearch, setOverseerSearch] = useState('');
    const [showOverseerDropdown, setShowOverseerDropdown] = useState(false);
    const [isSaving, setIsSaving] = useState(false);

    // Delete modal state
    const [confirmDelete, setConfirmDelete] = useState<Circuit | null>(null);

    useEffect(() => {
        if (!authLoading) {
            if (!user) {
                router.push('/login');
            } else if (!isAdminRoleGlobal) {
                router.replace('/dashboard');
            }
        }
    }, [user, authLoading, isAdminRoleGlobal, router]);

    const fetchCircuits = useCallback(async () => {
        setLoading(true);
        try {
            const [circuitsSnap, usersSnap] = await Promise.all([
                getDocs(query(collection(db, 'circuits'), orderBy('code'))),
                getDocs(collection(db, 'users'))
            ]);

            const list = circuitsSnap.docs.map(doc => ({
                id: doc.id,
                ...doc.data()
            })) as Circuit[];
            setCircuits(list);

            const usersList = usersSnap.docs
                .map(doc => ({
                    id: doc.id,
                    ...(doc.data() as any)
                }))
                .filter((u: UserOption) => u.role !== 'ADMIN' && !isMasterEmail(u.email))
                .sort((a: UserOption, b: UserOption) =>
                    (a.name || a.email || '').localeCompare(b.name || b.email || '')
                ) as UserOption[];
            setUsers(usersList);
        } catch (error) {
            console.error('Error fetching circuits:', error);
            toast.error('Erro ao carregar circuitos.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (user && isAdminRoleGlobal) {
            fetchCircuits();
        }
    }, [user, isAdminRoleGlobal, fetchCircuits]);

    const resetForm = () => {
        setEditingCircuit(null);
        setCode('');
        setRegion('');
        setCategory('TRADITIONAL');
        setSelectedOverseerId('');
        setOverseerSearch('');
        setShowOverseerDropdown(false);
    };

    const handleOpenCreate = () => {
        resetForm();
        setIsModalOpen(true);
    };

    const handleOpenEdit = (circuit: Circuit) => {
        setEditingCircuit(circuit);
        setCode(circuit.code || '');
        setRegion(circuit.region || '');
        setCategory(circuit.category || 'TRADITIONAL');
        setSelectedOverseerId(circuit.overseerId || '');
        const matchedUser = users.find(u => u.id === circuit.overseerId);
        setOverseerSearch(
            matchedUser
                ? (matchedUser.name || matchedUser.email)
                : (circuit.overseerName || circuit.overseerEmail || '')
        );
        setShowOverseerDropdown(false);
        setIsModalOpen(true);
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmedCode = code.trim().toUpperCase();
        if (!/^[A-Z]{2}-\d{2}$/.test(trimmedCode)) {
            toast.error(t('admin.circuits.modal.codeInvalid'));
            return;
        }

        setIsSaving(true);
        try {
            const res = await saveCircuitMutation({
                id: editingCircuit?.id,
                code: trimmedCode,
                region: region.trim() || null,
                category,
                overseerId: selectedOverseerId || null
            });

            if (!res.success) {
                throw new Error(res.error || 'Erro ao salvar circuito');
            }

            toast.success('Circuito salvo com sucesso!');
            setIsModalOpen(false);
            resetForm();
            fetchCircuits();
        } catch (error: any) {
            console.error('Error saving circuit:', error);
            toast.error(error.message || 'Erro ao salvar circuito');
        } finally {
            setIsSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!confirmDelete) return;
        try {
            const res = await deleteCircuitMutation(confirmDelete.id);
            if (!res.success) {
                throw new Error(res.error || 'Erro ao excluir circuito');
            }
            toast.success('Circuito excluído.');
            setConfirmDelete(null);
            fetchCircuits();
        } catch (error: any) {
            console.error('Error deleting circuit:', error);
            toast.error(error.message || 'Erro ao excluir circuito');
        }
    };

    const filteredCircuits = circuits.filter(c => {
        const term = searchTerm.toLowerCase();
        return (
            c.code?.toLowerCase().includes(term) ||
            (c.region && c.region.toLowerCase().includes(term)) ||
            (c.overseerName && c.overseerName.toLowerCase().includes(term)) ||
            (c.overseerEmail && c.overseerEmail.toLowerCase().includes(term))
        );
    });

    const filteredUsers = users.filter(u => {
        const term = overseerSearch.trim().toLowerCase();
        if (!term) return true;
        return (
            (u.name && u.name.toLowerCase().includes(term)) ||
            (u.email && u.email.toLowerCase().includes(term))
        );
    });

    if (authLoading || !isAdminRoleGlobal) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-background">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-background pb-24">
            <header className="bg-surface border-b border-surface-border sticky top-0 z-20 px-4 py-3">
                <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                        <button
                            onClick={() => router.push('/settings')}
                            className="p-2 rounded-lg hover:bg-background text-muted hover:text-main transition-colors"
                            aria-label="Voltar"
                        >
                            <ArrowLeft className="w-5 h-5" />
                        </button>
                        <div className="min-w-0">
                            <h1 className="text-lg font-bold text-main">{t('admin.circuits.title')}</h1>
                            <p className="text-xs text-muted">{t('admin.circuits.subtitle')}</p>
                        </div>
                    </div>
                    <button
                        onClick={handleOpenCreate}
                        className="bg-primary hover:bg-primary-dark text-white font-bold py-2 px-3.5 rounded-lg text-xs flex items-center gap-1.5 shadow-sm transition-colors shrink-0"
                    >
                        <Plus className="w-4 h-4" />
                        <span>{t('admin.circuits.newButton')}</span>
                    </button>
                </div>
            </header>

            <main className="max-w-4xl mx-auto p-4 space-y-4">
                <div className="relative">
                    <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                        type="text"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder={t('admin.circuits.searchPlaceholder')}
                        className="w-full bg-surface border border-surface-border rounded-xl py-2.5 pl-10 pr-4 text-sm text-main placeholder-muted focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                    />
                </div>

                {loading ? (
                    <div className="flex justify-center py-12">
                        <Loader2 className="w-6 h-6 animate-spin text-primary" />
                    </div>
                ) : filteredCircuits.length === 0 ? (
                    <div className="bg-surface border border-surface-border rounded-xl p-8 text-center text-muted text-sm">
                        {t('admin.circuits.empty')}
                    </div>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {filteredCircuits.map((circuit) => {
                            const overseerDisplay = circuit.overseerName || circuit.overseerEmail;
                            return (
                                <div
                                    key={circuit.id}
                                    onClick={() => setOpenMenuId(circuit.id)}
                                    className="bg-surface border border-surface-border rounded-xl p-4 flex items-center justify-between gap-3 cursor-pointer hover:shadow-md transition-all"
                                >
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-10 h-10 rounded-lg bg-primary-light/40 dark:bg-primary-dark/30 text-primary flex items-center justify-center shrink-0">
                                            <Globe className="w-5 h-5" />
                                        </div>
                                        <div className="min-w-0">
                                            <span className="text-sm font-mono font-bold text-main">
                                                {circuit.code}
                                            </span>
                                            {circuit.region && (
                                                <p className="text-xs text-muted truncate mt-0.5">{circuit.region}</p>
                                            )}
                                            <div className="mt-1 flex items-center gap-1">
                                                {overseerDisplay ? (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-800/30 truncate max-w-[200px]">
                                                        <UserCheck className="w-3 h-3 shrink-0" />
                                                        <span className="truncate">{t('admin.circuits.overseerBadge', { name: overseerDisplay })}</span>
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-muted">
                                                        <User className="w-3 h-3 shrink-0" />
                                                        <span>{t('admin.circuits.noOverseer')}</span>
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                    <ActionSheetModal
                                        isOpen={openMenuId === circuit.id}
                                        onClose={() => setOpenMenuId(null)}
                                        title={circuit.code}
                                    >
                                        <DropDownItem
                                            size="lg"
                                            icon={Building2}
                                            label={t('admin.circuits.viewCongregations')}
                                            variant="primary"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuId(null);
                                                router.push(`/admin/congregations?circuit=${encodeURIComponent(circuit.code)}`);
                                            }}
                                        />
                                        <DropDownItem
                                            size="lg"
                                            icon={Pencil}
                                            label={t('admin.circuits.modal.editTitle')}
                                            variant="neutral"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuId(null);
                                                handleOpenEdit(circuit);
                                            }}
                                        />
                                        <DropDownItem
                                            size="lg"
                                            icon={Trash2}
                                            label={t('admin.circuits.deleteConfirm.title')}
                                            variant="danger"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuId(null);
                                                setConfirmDelete(circuit);
                                            }}
                                        />
                                    </ActionSheetModal>
                                </div>
                            );
                        })}
                    </div>
                )}
            </main>

            {isModalOpen && (
                <div className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
                    <div className="bg-surface border border-surface-border rounded-2xl w-full max-w-md max-h-[90vh] shadow-xl flex flex-col overflow-hidden">
                        <div className="flex items-center justify-between px-5 py-4 border-b border-surface-border shrink-0">
                            <h2 className="font-bold text-main">
                                {editingCircuit ? t('admin.circuits.modal.editTitle') : t('admin.circuits.modal.createTitle')}
                            </h2>
                            <button
                                onClick={() => setIsModalOpen(false)}
                                className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-background transition-colors"
                            >
                                <X className="w-4 h-4" />
                            </button>
                        </div>

                        <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto flex-1">
                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">
                                    {t('admin.circuits.modal.codeLabel')}
                                </label>
                                <input
                                    type="text"
                                    required
                                    disabled={!!editingCircuit}
                                    maxLength={5}
                                    value={code}
                                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                                    placeholder={t('admin.circuits.modal.codePlaceholder')}
                                    className="w-full bg-background border border-surface-border rounded-lg py-2.5 px-3.5 text-sm font-bold text-main placeholder-muted focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary disabled:opacity-60 disabled:cursor-not-allowed"
                                />
                                {editingCircuit && (
                                    <p className="text-[10px] text-muted italic ml-1">
                                        {t('admin.circuits.modal.codeReadOnlyHint')}
                                    </p>
                                )}
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">
                                    {t('admin.circuits.modal.regionLabel')}
                                </label>
                                <input
                                    type="text"
                                    value={region}
                                    onChange={(e) => setRegion(e.target.value)}
                                    placeholder={t('admin.circuits.modal.regionPlaceholder')}
                                    className="w-full bg-background border border-surface-border rounded-lg py-2.5 px-3.5 text-sm font-bold text-main placeholder-muted focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                                />
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">Tipo do Circuito</label>
                                <select
                                    value={category}
                                    onChange={(e) => setCategory(e.target.value)}
                                    className="w-full px-4 py-2.5 bg-background border border-surface-border rounded-lg text-sm font-medium focus:ring-2 focus:ring-primary/20 focus:border-primary outline-none text-main"
                                >
                                    <option value="TRADITIONAL">{t('settings.congregation.types.traditional')}</option>
                                    <option value="SIGN_LANGUAGE">{t('settings.congregation.types.signLanguage')}</option>
                                    <option value="FOREIGN_LANGUAGE">{t('settings.congregation.types.foreignLanguage')}</option>
                                </select>
                                <p className="text-[10px] text-muted ml-1">Define automaticamente o tipo de todas as congregações deste circuito.</p>
                            </div>

                            <div className="space-y-1.5 relative">
                                <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">
                                    {t('admin.circuits.modal.overseerLabel')}
                                </label>
                                <div className="relative">
                                    <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                    <input
                                        type="text"
                                        value={overseerSearch}
                                        onChange={(e) => {
                                            setOverseerSearch(e.target.value);
                                            setShowOverseerDropdown(true);
                                            if (!e.target.value) {
                                                setSelectedOverseerId('');
                                            }
                                        }}
                                        onFocus={() => setShowOverseerDropdown(true)}
                                        placeholder={t('admin.circuits.modal.overseerSearchPlaceholder')}
                                        className="w-full bg-background border border-surface-border rounded-lg py-2.5 pl-9 pr-8 text-sm font-bold text-main placeholder-muted focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
                                    />
                                    {(selectedOverseerId || overseerSearch) && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSelectedOverseerId('');
                                                setOverseerSearch('');
                                            }}
                                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-main p-0.5"
                                            aria-label={t('admin.circuits.modal.noOverseerOption')}
                                        >
                                            <X className="w-3.5 h-3.5" />
                                        </button>
                                    )}
                                </div>

                                {showOverseerDropdown && (
                                    <>
                                        <div className="fixed inset-0 z-10" onClick={() => setShowOverseerDropdown(false)} />
                                        <div className="absolute left-0 right-0 top-full mt-1 bg-surface border border-surface-border rounded-xl shadow-2xl z-20 max-h-52 overflow-y-auto">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSelectedOverseerId('');
                                                    setOverseerSearch('');
                                                    setShowOverseerDropdown(false);
                                                }}
                                                className="w-full text-left px-3.5 py-2.5 text-xs font-medium text-muted hover:bg-background border-b border-surface-border"
                                            >
                                                {t('admin.circuits.modal.noOverseerOption')}
                                            </button>
                                            {filteredUsers.map(u => {
                                                const isSelected = selectedOverseerId === u.id;
                                                const isTransfer = Boolean(u.circuitId && u.circuitId !== editingCircuit?.code);
                                                return (
                                                    <button
                                                        key={u.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedOverseerId(u.id);
                                                            setOverseerSearch(u.name || u.email);
                                                            setShowOverseerDropdown(false);
                                                        }}
                                                        className={`w-full text-left px-3.5 py-2.5 hover:bg-background transition-colors border-b border-surface-border/50 last:border-b-0 ${isSelected ? 'bg-primary/5 text-primary' : 'text-main'}`}
                                                    >
                                                        <div className="text-xs font-bold truncate">{u.name || u.email}</div>
                                                        <div className="text-[10px] text-muted truncate">{u.email}</div>
                                                        {isTransfer && (
                                                            <div className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                                                                {t('admin.circuits.modal.transferWarning', { code: u.circuitId || '' })}
                                                            </div>
                                                        )}
                                                    </button>
                                                );
                                            })}
                                            {filteredUsers.length === 0 && (
                                                <p className="px-3.5 py-3 text-xs text-muted text-center">
                                                    {t('admin.circuits.modal.noUserFound')}
                                                </p>
                                            )}
                                        </div>
                                    </>
                                )}
                            </div>

                            <div className="flex justify-end gap-2 pt-2">
                                <button
                                    type="button"
                                    onClick={() => setIsModalOpen(false)}
                                    className="px-4 py-2 rounded-lg text-xs font-bold text-muted hover:text-main hover:bg-background transition-colors"
                                >
                                    {t('admin.circuits.modal.cancel')}
                                </button>
                                <button
                                    type="submit"
                                    disabled={isSaving}
                                    className="bg-primary hover:bg-primary-dark disabled:opacity-50 text-white font-bold py-2 px-4 rounded-lg text-xs flex items-center gap-2 transition-colors"
                                >
                                    {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                    <span>{t('admin.circuits.modal.save')}</span>
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            <ConfirmationModal
                isOpen={!!confirmDelete}
                onClose={() => setConfirmDelete(null)}
                onConfirm={handleDelete}
                title={t('admin.circuits.deleteConfirm.title')}
                message={t('admin.circuits.deleteConfirm.message', { name: confirmDelete?.code || '' })}
                confirmText={t('admin.circuits.deleteConfirm.confirm')}
                variant="danger"
            />

            <BottomNav />
        </div>
    );
}
