"use client";

import { useState, useEffect, Suspense, Fragment, useCallback } from 'react';
import {
    Plus,
    LayoutGrid,
    Table2,
    Link as LinkIcon,
    Link2,
    X,
    Map as MapIcon,
    Search,
    MapPin,
    ArrowRight,
    Loader2,
    Trash2,
    LogOut,
    Building2,
    List,
    History,
    MoreVertical,
    Pencil,
    AlertCircle,
    Navigation
} from 'lucide-react';
import { toast } from 'sonner';
import dynamic from 'next/dynamic';
import { sanitizeUrl } from '@/lib/validation';

import RoleBasedSwitcher from '@/app/components/RoleBasedSwitcher';
import { ListPageSkeleton, Skeleton } from '@/app/components/Skeleton';
import CSVActionButtons from '@/app/components/CSVActionButtons';
const BottomNav = dynamic(() => import('@/app/components/BottomNav'), { ssr: false });
import ConfirmationModal from '@/app/components/ConfirmationModal';
const TerritoryHistoryModal = dynamic(() => import('@/app/components/TerritoryHistoryModal'));
const TerritoryAssignmentsModal = dynamic(() => import('@/app/components/TerritoryAssignmentsModal'));
import AssignedUserBadge from '@/app/components/AssignedUserBadge';
import DropDownItem from '@/app/components/DropDownItem';
import ActionSheetModal from '@/app/components/ActionSheetModal';
import {
    doc,
    getDoc,
    getDocs,
    collection,
    query,
    where,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    addDoc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    updateDoc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    deleteDoc,
    serverTimestamp,
    onSnapshot
} from "firebase/firestore";
import { db } from '@/lib/firebase';
import Link from 'next/link';
import { useAuth } from '@/app/context/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { formatRelativeDate } from '@/lib/dateUtils';
import { useTranslation } from '@/app/context/I18nContext';
import { getServiceYearRange, getServiceYear } from '@/lib/serviceYearUtils';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { getTerritories, createTerritory, updateTerritory, deleteTerritory } from '@/lib/services/territories';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { getAddresses } from '@/lib/services/addresses';

interface Territory {
    id: string;
    name: string;
    notes?: string;
    description?: string;
    cityId: string;
    congregationId: string;
    createdAt?: string;
    lat?: number;
    lng?: number;
    status?: 'LIVRE' | 'OCUPADO';
}

function TerritoryListContent() {
    const { t } = useTranslation();
    const searchParams = useSearchParams();
    const congregationId = searchParams.get('congregationId');
    const cityId = searchParams.get('cityId');
    const { user, isAdmin, isAdminRoleGlobal, isElder, isServant, loading: authLoading, canManageMaps, canOpenMaps, canGenerateLinks, canCreateMaps, canEditMaps, canDeleteMaps, congregationType } = useAuth();
    const router = useRouter();
    const [currentView, setCurrentView] = useState(searchParams.get('view') || 'grid');
    const [error, setError] = useState<string | null>(null);

    // State
    const [territories, setTerritories] = useState<Territory[]>([]);
    const [localTermType, setLocalTermType] = useState<'city' | 'neighborhood'>('city');
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [cityName, setCityName] = useState('');

    // Create State
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [newTerritoryName, setNewTerritoryName] = useState('');
    const [newTerritoryDesc, setNewTerritoryDesc] = useState('');
    const [newTerritoryLat, setNewTerritoryLat] = useState('');
    const [newTerritoryLng, setNewTerritoryLng] = useState('');

    // Edit State
    const [editingTerritory, setEditingTerritory] = useState<Territory | null>(null);
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [editName, setEditName] = useState('');
    const [editDescription, setEditDescription] = useState('');

    // Delete State
    const [territoryToDelete, setTerritoryToDelete] = useState<{ id: string, name: string } | null>(null);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

    // Multi-select state
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [isSelectionMode, setIsSelectionMode] = useState(false);
    const [isShareModalOpen, setIsShareModalOpen] = useState(false);
    const [shareExpiration, setShareExpiration] = useState('24h');

    // Data State
    const [addressCounts, setAddressCounts] = useState<Record<string, number>>({});
    const [completedAddressCounts, setCompletedAddressCounts] = useState<Record<string, number>>({});
    const [territoryCompletedCount, setTerritoryCompletedCount] = useState<Record<string, number>>({});
    const [territoryLastCompletedAt, setTerritoryLastCompletedAt] = useState<Record<string, string>>({});
    const [territorySearchIndex, setTerritorySearchIndex] = useState<Record<string, string>>({});
    const [allAddresses, setAllAddresses] = useState<any[]>([]);

    // History & Assignments
    const [selectedTerritoryForHistory, setSelectedTerritoryForHistory] = useState<{ id: string, name: string } | null>(null);
    const [territoryAssignments, setTerritoryAssignments] = useState<Record<string, any[]>>({});
    const [sharingStatusMap, setSharingStatusMap] = useState<Record<string, boolean>>({});
    const [lastCompletionDates, setLastCompletionDates] = useState<Record<string, Date>>({});
    const [selectedTerritoryForAssignments, setSelectedTerritoryForAssignments] = useState<{ id: string, name: string, assignments: any[] } | null>(null);

    // UI
    const [activeMenu, setActiveMenu] = useState<string | null>(null);
    const [menuPosition, setMenuPosition] = useState<{ top: number; right: number } | null>(null);
    const [searchInItems, setSearchInItems] = useState(false);


    // Close menu on click outside
    useEffect(() => {
        const handleClickOutside = () => setActiveMenu(null);
        if (activeMenu) {
            window.addEventListener('click', handleClickOutside);
        }
        return () => window.removeEventListener('click', handleClickOutside);
    }, [activeMenu]);

    // Redirect unauthenticated users before any Firestore reads
    useEffect(() => {
        if (!authLoading && !user) {
            router.replace('/login');
        }
    }, [authLoading, user, router]);

    // Fetch City Name
    useEffect(() => {
        if (authLoading || !user) return;
        if (!cityId) return;
        const fetchCity = async () => {
            const cityRef = doc(db, 'cities', cityId);
            const citySnap = await getDoc(cityRef);
            if (citySnap.exists()) {
                const data = citySnap.data();
                setCityName(data.name);
            }
        };
        fetchCity();
    }, [authLoading, user, cityId]);

    // Fetch Congregation Settings
    useEffect(() => {
        if (authLoading || !user) return;
        if (!congregationId) return;
        const fetchSettings = async () => {
            const congRef = doc(db, 'congregations', congregationId);
            const congSnap = await getDoc(congRef);
            if (congSnap.exists()) {
                const data = congSnap.data();
                setLocalTermType(data.termType as any || 'city');
            }
        };
        fetchSettings();
    }, [authLoading, user, congregationId]);

    // Fetch Territories
    const fetchTerritories = useCallback(async () => {
        if (authLoading || !user) {
            setLoading(false);
            return;
        }
        if (!congregationId || !cityId) {
            setLoading(false);
            return;
        }
        setError(null);
        try {
            const data = await getTerritories(congregationId, cityId);

            if (!data.success) {
                throw new Error(data.error || 'Erro ao buscar territórios');
            }

            // Client-side numeric sort for names like "1", "2", "10"
            const sorted = (data.territories || []).sort((a: any, b: any) => a.name.localeCompare(b.name, undefined, { numeric: true }));
            setTerritories(sorted as Territory[]);

            // Populate counts immediately from service data (which already includes counts)
            const counts: Record<string, number> = {};

            sorted.forEach((t: any) => {
                counts[t.id] = t.addressCount || 0;
            });

            setAddressCounts(prev => ({ ...prev, ...counts }));
        } catch (error: any) {
            console.error("Error fetching territories:", error);
            setError(error?.message || "Erro desconhecido ao carregar territórios.");
        } finally {
            setLoading(false);
        }
    }, [authLoading, user, congregationId, cityId]);

    useEffect(() => {
        if (authLoading) return;
        if (!user) {
            setLoading(false);
            return;
        }
        fetchTerritories();

        if (congregationId && cityId) {
            const territoriesRef = collection(db, 'territories');
            const q = query(
                territoriesRef,
                where('cityId', '==', cityId),
                where('congregationId', '==', congregationId)
            );

            let isInitialSnapshot = true;
            const unsubscribe = onSnapshot(q, () => {
                if (isInitialSnapshot) {
                    isInitialSnapshot = false;
                    return;
                }
                fetchTerritories();
            }, (err: any) => {
                console.error("Territory listener error:", err);
                if (err.code === 'permission-denied') {
                    setError("Permissão negada ao monitorar territórios. Verifique seu vínculo com a congregação.");
                }
            });

            return () => unsubscribe();
        }
    }, [congregationId, cityId, fetchTerritories, authLoading, user]);

    // Fetch Addresses (for counts and search)
    const fetchAddresses = useCallback(async () => {
        if (authLoading || !user) return;
        if (!congregationId || !cityId) return;
        try {
            const resData = await getAddresses(congregationId, cityId);

            if (!resData.success) {
                throw new Error(resData.error || 'Erro ao buscar endereços');
            }

            const { addresses: dataFromService } = resData;
            const addressesToProcess = dataFromService || [];

            const counts: Record<string, number> = {};
            const completedCounts: Record<string, number> = {};
            const searchIndex: Record<string, string> = {};

            addressesToProcess.forEach((addr: any) => {
                if (addr.territoryId && addr.isActive !== false) {
                    counts[addr.territoryId] = (counts[addr.territoryId] || 0) + 1;
                    if ((addr.visitStatus && addr.visitStatus !== 'none') || addr.lastVisitedAt) {
                        completedCounts[addr.territoryId] = (completedCounts[addr.territoryId] || 0) + 1;
                    }

                    const searchString = `${addr.street || ''} ${addr.observations || ''}`.toLowerCase();
                    searchIndex[addr.territoryId] = (searchIndex[addr.territoryId] || '') + ' ' + searchString;
                }
            });

            setAddressCounts(counts);
            setCompletedAddressCounts(completedCounts);
            setTerritorySearchIndex(searchIndex);
            setAllAddresses(addressesToProcess);
        } catch (error) {
            console.error("Error fetching addresses:", error);
        }
    }, [authLoading, user, congregationId, cityId]);

    useEffect(() => {
        if (authLoading || !user) return;
        // Fetch addresses if searchInItems is used OR if we are in table view
        if ((searchInItems && searchTerm) || currentView === 'table') {
            fetchAddresses();
        }
    }, [authLoading, user, congregationId, cityId, searchInItems, searchTerm, currentView, fetchTerritories, fetchAddresses]);

    // Sincronizar currentView com os parâmetros da URL
    useEffect(() => {
        const viewFromUrl = searchParams.get('view') || 'grid';
        if (viewFromUrl !== currentView) {
            setCurrentView(viewFromUrl);
        }
    }, [searchParams, currentView]);

    // Fetch Shared Lists (Assignments)
    useEffect(() => {
        if (authLoading || !user) return;
        if (!congregationId) return;

        const fetchshared_lists = async () => {
            try {
                const listsRef = collection(db, 'shared_lists');
                const q = query(listsRef, where('congregationId', '==', congregationId));
                const querySnapshot = await getDocs(q);

                const assignmentsMap: Record<string, any[]> = {};
                const sharedMap: Record<string, boolean> = {};
                const completedCountMap: Record<string, number> = {};
                const lastCompletedRawMap: Record<string, number> = {};

                const now = new Date();
                const serviceYearStartYear = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
                const serviceYearStartMs = new Date(serviceYearStartYear, 8, 1, 0, 0, 0, 0).getTime();
                const serviceYearEndMs = new Date(serviceYearStartYear + 1, 7, 31, 23, 59, 59, 999).getTime();

                querySnapshot.docs.forEach((docSnap) => {
                    const list = docSnap.data();
                    const listId = docSnap.id;

                    if ((list.type === 'territory' || list.type === 'LIST_CARDS') && list.items && Array.isArray(list.items)) {
                        // Active
                        if (list.status !== 'completed' && list.status !== 'archived') {
                            list.items.forEach((tId: string) => {
                                sharedMap[tId] = true;
                                const assignedName = list.assignedName;
                                const assignedTo = list.assignedTo;
                                if (assignedName && assignedTo) {
                                    if (!assignmentsMap[tId]) assignmentsMap[tId] = [];
                                    assignmentsMap[tId].push({
                                        id: listId,
                                        listTitle: list.title,
                                        assignedName,
                                        assignedTo,
                                        assignedAt: list.assignedAt
                                    });
                                }
                            });
                        } else if (list.status === 'completed') {
                            const rawDate = list.returnedAt || list.completedAt || list.updatedAt;
                            const ms = rawDate?.toDate ? rawDate.toDate().getTime() : (rawDate ? new Date(rawDate).getTime() : 0);
                            const isInCurrentServiceYear = ms >= serviceYearStartMs && ms <= serviceYearEndMs;
                            list.items.forEach((tId: string) => {
                                if (isInCurrentServiceYear) {
                                    completedCountMap[tId] = (completedCountMap[tId] || 0) + 1;
                                }
                                if (ms && ms > (lastCompletedRawMap[tId] || 0)) {
                                    lastCompletedRawMap[tId] = ms;
                                }
                            });
                        }
                    }
                });

                const lastCompletedFormatted: Record<string, string> = {};
                Object.entries(lastCompletedRawMap).forEach(([tId, ms]) => {
                    if (ms > 0) {
                        lastCompletedFormatted[tId] = new Date(ms).toLocaleDateString('pt-BR', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                        });
                    }
                });

                setTerritoryAssignments(assignmentsMap);
                setSharingStatusMap(sharedMap);
                setTerritoryCompletedCount(completedCountMap);
                setTerritoryLastCompletedAt(lastCompletedFormatted);
            } catch (error) {
                console.error("Error fetching shared lists:", error);
            }
        };

        fetchshared_lists();
    }, [authLoading, user, congregationId]);


    const handleCreateTerritory = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newTerritoryName.trim() || !cityId || !congregationId) return;

        try {
            const resData = await createTerritory({
                name: newTerritoryName.trim(),
                description: newTerritoryDesc.trim(),
                notes: newTerritoryDesc.trim(),
                cityId: cityId,
                congregationId: congregationId,
                // Adicionando lat/lng se necessário, mas o serviço atual prioriza campos padrão
            } as any);

            if (!resData.success) {
                throw new Error(resData.error || 'Erro ao criar território');
            }

            setNewTerritoryName('');
            setNewTerritoryDesc('');
            setNewTerritoryLat('');
            setNewTerritoryLng('');
            setIsCreateModalOpen(false);
            fetchTerritories();
            toast.success("Território criado com sucesso!");
        } catch (error) {
            console.error("Error creating territory:", error);
            toast.error("Erro ao criar território.");
        }
    };

    const handleUpdateTerritory = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingTerritory || !editName.trim()) return;

        try {
            const resData = await updateTerritory(editingTerritory.id, {
                name: editName,
                description: editDescription.trim(),
                notes: editDescription.trim()
            });

            if (!resData.success) {
                throw new Error(resData.error || 'Erro ao atualizar território');
            }

            toast.success("Território atualizado com sucesso!");
            fetchTerritories();
            setIsEditModalOpen(false);
            setEditingTerritory(null);
        } catch (error) {
            console.error("Error updating territory:", error);
            toast.error("Erro ao atualizar território.");
        }
    };

    const handleDeleteTerritory = (id: string, name: string) => {
        setTerritoryToDelete({ id, name });
        setIsDeleteDialogOpen(true);
    };

    const confirmDeleteTerritory = async () => {
        if (!territoryToDelete) return;
        const { id } = territoryToDelete;
        setIsDeleteDialogOpen(false);
        setLoading(true);
        try {
            const resData = await deleteTerritory(id);
            if (!resData.success) {
                throw new Error(resData.error || 'Erro ao excluir território');
            } else {
                toast.success("Território e endereços vinculados excluídos!");
            }

            fetchTerritories();
            fetchAddresses();
        } catch (error: any) {
            console.error("Error deleting territory:", error);
            toast.error("Erro ao excluir: " + error.message);
        } finally {
            setLoading(false);
            setTerritoryToDelete(null);
        }
    };

    const toggleSelection = (id: string) => {
        const newSelected = new Set(selectedIds);
        if (newSelected.has(id)) {
            newSelected.delete(id);
        } else {
            newSelected.add(id);
        }
        setSelectedIds(newSelected);
        setIsSelectionMode(newSelected.size > 0);
    };

    // Simplified sharing: navigates to the setup page with selected IDs
    const handleConfirmShare = async () => {
        if (selectedIds.size === 0) return;

        const ids = Array.from(selectedIds).join(',');
        const currentUrl = window.location.pathname + window.location.search;
        router.push(`/share-setup?ids=${ids}&returnUrl=${encodeURIComponent(currentUrl)}`);
    };

    const filteredTerritories = territories.filter(t => {
        const matchesName = t.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
            t.notes?.toLowerCase().includes(searchTerm.toLowerCase());

        if (searchInItems && searchTerm) {
            const searchStr = territorySearchIndex[t.id] || '';
            const inAddresses = searchStr.includes(searchTerm.toLowerCase());
            return matchesName || inAddresses;
        }

        return matchesName;
    });

    if (authLoading || loading) return <ListPageSkeleton showBack={true} rightActions={2} />;

    if (!user) {
        return null;
    }

    // Role Guard: Only authorized users can see this page
    if (user && !canOpenMaps) {
        router.replace('/dashboard');
        return null;
    }

    if (!congregationId || !cityId) {
        return <div className="min-h-screen flex items-center justify-center bg-background text-muted">{t('myMaps.territory.incompleteInfo')}</div>;
    }

    // View state

    return (
        <div className="bg-background min-h-screen pb-24 font-sans text-main transition-colors duration-300">
            {/* ... Header ... */}
            <header className="bg-surface sticky top-0 z-30 px-3 sm:px-6 py-4 border-b border-surface-border flex justify-between items-center shadow-sm dark:shadow-none transition-colors">
                <div className="flex items-center gap-3">
                    <Link href={`/my-maps/city?congregationId=${congregationId}`} className="bg-gray-100 dark:bg-gray-800 p-2 rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors" title={t('myMaps.territory.backTo', { target: localTermType === 'neighborhood' ? t('myMaps.city.neighborhoods') : t('myMaps.city.cities') })}>
                        <ArrowRight className="w-5 h-5 rotate-180" />
                    </Link>
                    <div className="flex flex-col">
                        <span className="font-bold text-lg text-main tracking-tight leading-none">{cityName}</span>
                        <span className="text-[10px] text-muted font-bold uppercase tracking-wider">{localTermType === 'neighborhood' ? t('myMaps.territory.neighborhood') : t('myMaps.territory.city')}</span>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <div className="hidden md:flex items-center gap-2">
                        {canCreateMaps && (
                            <>
                                <CSVActionButtons
                                    congregationId={congregationId}
                                    cityId={cityId}
                                    onImportSuccess={fetchTerritories}
                                />
                                <button
                                    onClick={() => setIsCreateModalOpen(true)}
                                    className="bg-gray-900 border-gray-900 border hover:bg-black dark:bg-surface-highlight dark:hover:bg-slate-800 text-white dark:text-main dark:border-surface-border p-2 rounded-lg shadow-lg transition-all active:scale-95"
                                >
                                    <Plus className="w-5 h-5" />
                                </button>
                            </>
                        )}
                    </div>
                    <div className="md:hidden relative" onClick={(e) => e.stopPropagation()}>
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                setMenuPosition({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
                                setActiveMenu(activeMenu === '__header__' ? null : '__header__');
                            }}
                            className={`p-2 rounded-lg transition-colors ${activeMenu === '__header__' ? 'bg-primary-100 text-primary-600 dark:bg-primary-900/50' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700'}`}
                            aria-label="Opções"
                        >
                            <MoreVertical className="w-5 h-5" />
                        </button>
                        <ActionSheetModal
                            isOpen={activeMenu === '__header__'}
                            onClose={() => setActiveMenu(null)}
                            title={cityName || 'Opções'}
                        >
                            {canCreateMaps && (
                                <button
                                    onClick={() => {
                                        setActiveMenu(null);
                                        setIsCreateModalOpen(true);
                                    }}
                                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-main hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-colors"
                                >
                                    <Plus className="w-4 h-4 text-primary" />
                                    <span>{t('myMaps.territory.newTerritoryTitle')}</span>
                                </button>
                            )}
                        </ActionSheetModal>
                    </div>
                </div>
            </header>


            <div className="px-3 sm:px-6 pt-4 sm:pt-6 space-y-4">
                {error && (
                    <div className={`border p-4 rounded-lg flex items-start gap-3 animate-in zoom-in-95 ${error.includes('building') ? 'bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800' : 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800'}`}>
                        {error.includes('building') ? (
                            <Loader2 className="w-5 h-5 text-blue-500 shrink-0 mt-0.5 animate-spin" />
                        ) : (
                            <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                        )}
                        <div>
                            {(() => {
                                const isBuilding = error.includes('building');
                                const isQuotaError = error.toLowerCase().includes('quota') || error.toLowerCase().includes('resource-exhausted');
                                return (
                                    <>
                                        <h3 className={`font-bold text-sm ${isBuilding ? 'text-blue-800 dark:text-blue-400' : 'text-red-800 dark:text-red-400'}`}>
                                            {isBuilding ? 'Preparando Banco de Dados' : isQuotaError ? t('reports.quotaExceededTitle') : 'Erro de Dados'}
                                        </h3>
                                        <p className={`text-xs mt-1 break-words ${isBuilding ? 'text-blue-600 dark:text-blue-500' : 'text-red-600 dark:text-red-500'}`}>
                                            {isQuotaError ? t('reports.quotaExceededDesc') : error?.includes('https://') ? (
                                    <>
                                        {error.includes('building') ? 'O Firebase está criando um índice necessário para esta consulta. Isso pode levar alguns minutos.' : error.split('https://')[0]}
                                        <a
                                            href={`https://${error.split('https://')[1]}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className={`underline font-extrabold transition-colors block mt-2 p-2 rounded border ${error.includes('building') ? 'bg-blue-500/10 border-blue-500/20 hover:text-blue-800' : 'bg-red-500/10 border-red-500/20 hover:text-red-800'}`}
                                        >
                                            {error.includes('building') ? 'Ver progresso no Firebase Console' : 'Clique aqui para criar o índice no Firebase Console'}
                                        </a>
                                    </>
                                ) : error}
                            </p>
                            {!isBuilding && !isQuotaError && (
                                <p className="text-red-500 dark:text-red-400 text-[10px] mt-2 leading-relaxed">
                                    Isso pode ocorrer se o esquema do banco de dados estiver incompleto ou se uma consulta exigir um índice composto que ainda não foi criado no Firebase Console.
                                </p>
                            )}
                                    </>
                                );
                            })()}
                        </div>
                    </div>
                )}
                <div className="relative group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted w-5 h-5 group-focus-within:text-primary transition-colors" />
                    <input
                        type="text"
                        placeholder={t('myMaps.territory.searchTerritory')}
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full bg-surface border border-transparent dark:border-surface-border text-main text-sm font-medium rounded-lg py-4 pl-12 pr-4 shadow-sm dark:shadow-none focus:ring-2 focus:ring-primary/20 focus:outline-none transition-all placeholder:text-muted"
                    />
                </div>

                {loading ? (
                    <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4" role="status" aria-busy="true">
                        <span className="sr-only">{t('myMaps.territory.loading')}</span>
                        {Array.from({ length: 4 }).map((_, idx) => (
                            <div key={idx} className="bg-surface border border-surface-border rounded-lg p-4 space-y-2.5">
                                <Skeleton className="h-4 w-1/2" />
                                <Skeleton className="h-3 w-1/3" />
                            </div>
                        ))}
                    </div>
                ) : filteredTerritories.length === 0 ? (
                    <div className="text-center py-12 opacity-50">
                        <MapIcon className="w-12 h-12 mx-auto mb-3 text-gray-300" />
                        <p className="text-gray-400 font-medium">{t('myMaps.territory.noTerritoryFound')}</p>
                    </div>
                ) : currentView === 'table' ? (
                    <div className="w-full overflow-x-auto pb-4">
                        <div className="bg-surface rounded-lg border border-surface-border shadow-sm min-w-full">
                            <table className="w-full text-left text-sm">
                                <thead className="bg-surface-highlight border-b border-surface-border text-muted uppercase tracking-wider text-[10px] font-bold">
                                    <tr>
                                        <th className="px-6 py-4 w-[100px] text-left">{t('myMaps.territory.optionsCol')}</th>
                                        <th className="px-6 py-4 text-left">{t('myMaps.territory.nameCol')}</th>
                                        <th className="px-6 py-4 text-left">{t('myMaps.territory.statusCol')}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-surface-border">
                                    {filteredTerritories.map(t => {
                                        const assignments = territoryAssignments[t.id] || [];
                                        const territory_addresses = allAddresses.filter(a => a.territoryId === t.id);
                                        return (
                                            <Fragment key={t.id}>
                                                <tr className="hover:bg-surface-highlight/50 transition-colors group bg-surface">
                                                    <td className="px-6 py-4">
                                                        <div className="flex items-center justify-start gap-2">
                                                            {canGenerateLinks && (
                                                                <input
                                                                    type="checkbox"
                                                                    checked={selectedIds.has(t.id)}
                                                                    onChange={() => toggleSelection(t.id)}
                                                                    className="w-5 h-5 rounded-md border-gray-300 dark:border-gray-600 bg-surface dark:bg-surface text-primary focus:ring-primary transition-all cursor-pointer"
                                                                />
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <div className="flex items-center gap-3">
                                                            <div className="w-10 h-10 bg-surface dark:bg-surface-highlight rounded-lg flex items-center justify-center text-muted shrink-0 shadow-sm border border-surface-border">
                                                                <MapIcon className="w-5 h-5" />
                                                            </div>
                                                            <div className="flex flex-col items-start min-w-0">
                                                                 <div className="flex items-baseline gap-2 min-w-0 flex-wrap">
                                                                     <div className="font-bold text-main text-lg leading-tight shrink-0">{t.name}</div>
                                                                     {(t.notes || t.description) && (
                                                                         <div className="text-sm text-muted font-normal line-clamp-1 max-w-md" title={t.notes || t.description}>
                                                                             - {t.notes || t.description}
                                                                         </div>
                                                                     )}
                                                                 </div>
                                                                <div className="text-xs text-muted font-medium mt-1">
                                                                    {territory_addresses.length > 0 ? (
                                                                        <span className="flex items-center gap-1">
                                                                            <MapPin className="w-3 h-3" />
                                                                            {territory_addresses.length} endereço{territory_addresses.length !== 1 ? 's' : ''}
                                                                        </span>
                                                                    ) : (
                                                                        <span className="text-muted/50">Sem endereços</span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <div onClick={e => e.stopPropagation()}>
                                                            {t.status === 'OCUPADO' || assignments.length > 0 ? (
                                                                <button onClick={() => assignments.length > 0 && setSelectedTerritoryForAssignments({ id: t.id, name: t.name, assignments })} className="flex flex-col items-end">
                                                                    <div className="text-[10px] font-bold text-primary-600 bg-primary-50 border border-primary-100 dark:bg-primary-900/30 dark:border-primary-800 dark:text-primary-400 px-2 py-1 rounded-lg uppercase tracking-wider whitespace-nowrap hover:bg-primary-100 dark:hover:bg-primary-900/50 transition-colors flex items-center gap-1">
                                                                        {assignments.length > 0 ? (
                                                                            <>
                                                                                <AssignedUserBadge userId={assignments[0].assignedTo} fallbackName={assignments[0].assignedName} />
                                                                                {assignments.length > 1 && <span className="ml-0.5 bg-primary-200 dark:bg-primary-800 text-primary-800 dark:text-primary-200 px-1 rounded-full text-[9px]">+{assignments.length - 1}</span>}
                                                                            </>
                                                                        ) : (
                                                                            <span>Ocupado</span>
                                                                        )}
                                                                    </div>
                                                                </button>
                                                            ) : (
                                                                <span className="text-[10px] font-bold text-green-600 bg-green-50 border border-green-100 dark:bg-green-900/30 dark:border-green-800 dark:text-green-400 px-2 py-1 rounded-lg uppercase tracking-wider whitespace-nowrap">Livre</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                                {territory_addresses.length > 0 && (
                                                    <tr>
                                                        <td colSpan={3} className="p-0 border-b border-surface-border">
                                                            <div className="w-full">
                                                                <table className="w-full text-xs bg-surface border-x border-b border-surface-border shadow-sm first:border-t-0">
                                                                    <tbody className="divide-y divide-surface-border">
                                                                        {territory_addresses.map(addr => (
                                                                            <tr key={addr.id} className="hover:bg-surface-highlight/30 transition-colors group/addr">
                                                                                <td className="px-6 py-3 w-[50px]">
                                                                                    {canGenerateLinks && (
                                                                                        <input
                                                                                            type="checkbox"
                                                                                            checked={selectedIds.has(addr.id)}
                                                                                            onChange={() => toggleSelection(addr.id)}
                                                                                            className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 bg-surface dark:bg-surface text-primary focus:ring-primary transition-all cursor-pointer"
                                                                                        />
                                                                                    )}
                                                                                </td>
                                                                                <td className="px-6 py-3 relative">
                                                                                    <div className="flex items-center justify-between gap-4">
                                                                                        <div className="flex items-center gap-2 min-w-0">
                                                                                            <div className="w-6 h-6 bg-surface-highlight rounded flex items-center justify-center shrink-0">
                                                                                                <MapPin className="w-3 h-3 text-muted" />
                                                                                            </div>
                                                                                            <div className="min-w-0">
                                                                                                <div className="font-medium text-main truncate" title={addr.street}>
                                                                                                    {addr.street}
                                                                                                </div>
                                                                                                {addr.complement && <div className="text-muted text-xs">{addr.complement}</div>}
                                                                                                {addr.neighborhood && <div className="text-muted text-xs">{addr.neighborhood}</div>}
                                                                                            </div>
                                                                                        </div>
                                                                                        <div className="flex items-center gap-2 shrink-0">
                                                                                            {/* Ícones de ação - Menu completo */}
                                                                                            <div className="flex items-center gap-1">
                                                                                                {canManageMaps ? (
                                                                                                    <>
                                                                                                        <button
                                                                                                            onClick={(e) => {
                                                                                                                e.stopPropagation();
                                                                                                                setActiveMenu(activeMenu === `addr-${addr.id}` ? null : `addr-${addr.id}`);
                                                                                                            }}
                                                                                                            className={`p-1.5 rounded transition-colors ${activeMenu === `addr-${addr.id}` ? 'bg-primary-light/50 dark:bg-primary-dark/30 text-primary-dark dark:text-primary-light' : 'text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'}`}
                                                                                                        >
                                                                                                            <MoreVertical className="w-3 h-3" />
                                                                                                        </button>
                                                                                                        <ActionSheetModal
                                                                            isOpen={activeMenu === `addr-${addr.id}`}
                                                                            onClose={() => setActiveMenu(null)}
                                                                            title={addr.street || 'Endereço'}
                                                                        >
                                                                            {addr.googleMapsLink && (
                                                                                <DropDownItem
                                                                                    size="lg"
                                                                                    icon="/icons/google-maps.svg"
                                                                                    label="Google Maps"
                                                                                    variant="primary"
                                                                                    onClick={() => {
                                                                                        const safeUrl = sanitizeUrl(addr.googleMapsLink);
                                                                                        if (safeUrl) window.open(safeUrl, '_blank');
                                                                                        setActiveMenu(null);
                                                                                    }}
                                                                                />
                                                                            )}
                                                                            {addr.wazeLink && (
                                                                                <DropDownItem
                                                                                    size="lg"
                                                                                    icon={Navigation}
                                                                                    label="Waze"
                                                                                    variant="warning"
                                                                                    onClick={() => {
                                                                                        const safeUrl = sanitizeUrl(addr.wazeLink);
                                                                                        if (safeUrl) window.open(safeUrl, '_blank');
                                                                                        setActiveMenu(null);
                                                                                    }}
                                                                                />
                                                                            )}
                                                                            <DropDownItem
                                                                                size="lg"
                                                                                icon={History}
                                                                                label="Histórico"
                                                                                variant="indigo"
                                                                                onClick={() => {
                                                                                    setActiveMenu(null);
                                                                                    toast.info("Histórico do endereço em desenvolvimento");
                                                                                }}
                                                                            />
                                                                            {canEditMaps && (
                                                                                <DropDownItem
                                                                                    size="lg"
                                                                                    icon={Pencil}
                                                                                    label="Editar"
                                                                                    variant="neutral"
                                                                                    onClick={() => {
                                                                                        setActiveMenu(null);
                                                                                        router.push(`/my-maps/address?congregationId=${congregationId}&cityId=${cityId}&territoryId=${t.id}&edit=${addr.id}`);
                                                                                    }}
                                                                                />
                                                                            )}
                                                                            {canDeleteMaps && (
                                                                                <DropDownItem
                                                                                    size="lg"
                                                                                    icon={Trash2}
                                                                                    label="Excluir"
                                                                                    variant="danger"
                                                                                    onClick={() => {
                                                                                        setActiveMenu(null);
                                                                                        toast.info("Exclusão de endereço em desenvolvimento");
                                                                                    }}
                                                                                />
                                                                            )}
                                                                        </ActionSheetModal>
                                                                                                    </>
                                                                                                ) : (
                                                                                                    // Para publicadores, apenas ícones simples
                                                                                                    <>
                                                                                                        {addr.googleMapsLink && (
                                                                                                            <a
                                                                                                                href={sanitizeUrl(addr.googleMapsLink) || '#'}
                                                                                                                target="_blank"
                                                                                                                rel="noopener noreferrer"
                                                                                                                className="p-1.5 bg-surface rounded hover:bg-surface-highlight transition-colors"
                                                                                                                title="Google Maps"
                                                                                                            >
                                                                                                                <MapIcon className="w-3 h-3" />
                                                                                                            </a>
                                                                                                        )}
                                                                                                        {addr.wazeLink && (
                                                                                                            <a
                                                                                                                href={sanitizeUrl(addr.wazeLink) || '#'}
                                                                                                                target="_blank"
                                                                                                                rel="noopener noreferrer"
                                                                                                                className="p-1.5 bg-surface rounded hover:bg-surface-highlight transition-colors"
                                                                                                                title="Waze"
                                                                                                            >
                                                                                                                <Navigation className="w-3 h-3" />
                                                                                                            </a>
                                                                                                        )}
                                                                                                    </>
                                                                                                )}
                                                                                            </div>
                                                                                        </div>
                                                                                    </div>
                                                                                </td>
                                                                            </tr>
                                                                        ))}
                                                                    </tbody>
                                                                </table>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                )}
                                            </Fragment>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4">
                        {filteredTerritories.map(terr => {
                            const isSelected = selectedIds.has(terr.id);
                            const assignments = territoryAssignments[terr.id] || [];
                            const hasSharing = sharingStatusMap[terr.id];
                            // const historyDate = lastCompletionDates[terr.id];
                            // const isOutdated = historyDate && historyDate < getServiceYearRange(getServiceYear()).start;

                            return (
                                                                <div
                                    key={terr.id}
                                    className={`group bg-surface rounded-lg p-3 border border-surface-border shadow-sm hover:shadow-md transition-all relative ${isSelected ? 'ring-2 ring-primary bg-primary-light/10' : ''}`}
                                >
                                    <div className="flex items-start gap-3">
                                        {canGenerateLinks && (
                                            <div onClick={(e) => e.stopPropagation()} className="pt-1">
                                                <input
                                                    type="checkbox"
                                                    checked={isSelected}
                                                    onChange={() => toggleSelection(terr.id)}
                                                    className="w-5 h-5 rounded-md border-gray-300 dark:border-gray-600 bg-surface dark:bg-surface text-primary focus:ring-primary transition-all cursor-pointer"
                                                />
                                            </div>
                                        )}

                                        <Link
                                            href={`/my-maps/address?congregationId=${congregationId}&cityId=${cityId}&territoryId=${terr.id}`}
                                            className="flex-1 min-w-0 flex flex-col gap-2"
                                        >
                                            {(() => {
                                                const totalAddr = addressCounts[terr.id] || 0;
                                                const doneAddr = completedAddressCounts[terr.id] || 0;
                                                const percent = totalAddr > 0 ? Math.min(100, Math.round((doneAddr / totalAddr) * 100)) : 0;
                                                const timesCompleted = territoryCompletedCount[terr.id] || 0;
                                                const lastCompleted = territoryLastCompletedAt[terr.id];
                                                const desc = terr.notes || terr.description || t('myMaps.territory.noDescription');

                                                let isOver6Months = false;
                                                if (lastCompleted) {
                                                    const parts = lastCompleted.split('/');
                                                    if (parts.length === 3) {
                                                        const d = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]));
                                                        const sixMonthsAgo = new Date();
                                                        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
                                                        if (!isNaN(d.getTime()) && d < sixMonthsAgo) {
                                                            isOver6Months = true;
                                                        }
                                                    }
                                                }
                                                const isNeverWorked = !lastCompleted;

                                                return (
                                                    <>
                                                        <div className="flex items-center gap-2.5">
                                                            <div className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 ${terr.status === 'OCUPADO' ? 'bg-primary-light/50 dark:bg-primary-dark/20 text-primary dark:text-primary-light' : timesCompleted > 0 ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400' : isNeverWorked ? 'bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400' : isOver6Months ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400' : 'bg-gray-50 dark:bg-gray-800 text-gray-400 dark:text-gray-500'}`}>
                                                                <MapIcon className="w-3.5 h-3.5" />
                                                            </div>
                                                            <div className="min-w-0 flex-1">
                                                                <div className="flex items-baseline gap-1.5 flex-wrap">
                                                                    <h3 className="font-bold text-main text-sm leading-tight shrink-0">{terr.name}</h3>
                                                                    <span className="text-xs text-muted font-medium leading-snug">{desc}</span>
                                                                </div>
                                                                {lastCompleted && (
                                                                    <p className="text-[10px] text-muted font-medium mt-0.5">
                                                                        {t('myMaps.territory.lastCompletion', { date: lastCompleted })}
                                                                    </p>
                                                                )}
                                                            </div>
                                                        </div>

                                                        <div className="space-y-1">
                                                            <div className="flex items-center gap-2">
                                                                <div className={`flex-1 ${percent === 0 ? 'bg-gray-200 dark:bg-gray-700' : 'bg-emerald-50 dark:bg-emerald-900/10'} rounded-full h-1.5 overflow-hidden flex relative border border-transparent ${percent === 0 ? 'dark:border-gray-600' : ''}`}>
                                                                    <div className="h-full bg-emerald-500 transition-all duration-500 rounded-full shadow-[0_0_10px_rgba(16,185,129,0.3)]" style={{ width: `${percent}%` }} />
                                                                </div>
                                                                <span className={`text-[10px] font-bold whitespace-nowrap shrink-0 ${percent === 100 ? 'text-green-700 dark:text-green-400' : 'text-primary dark:text-primary-light'}`}>
                                                                    {percent}%
                                                                </span>
                                                            </div>
                                                            <div className="flex items-center justify-between gap-2 text-[10px] pt-0.5">
                                                                <div className="flex items-center gap-2">
                                                                    <span className="text-muted font-medium">
                                                                        {doneAddr}/{totalAddr} {totalAddr === 1 ? t('myMaps.territory.addressSingular') : t('myMaps.territory.addressPlural')}
                                                                    </span>
                                                                    {timesCompleted > 0 ? (
                                                                        <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                                                            {t('myMaps.territory.completedTimes', { count: timesCompleted })}
                                                                        </span>
                                                                    ) : isNeverWorked ? (
                                                                        <span className="text-red-600 dark:text-red-400 font-bold">
                                                                            {t('myMaps.territory.neverWorked')}
                                                                        </span>
                                                                    ) : isOver6Months ? (
                                                                        <span className="text-amber-600 dark:text-amber-400 font-bold">
                                                                            {t('myMaps.territory.stalled')}
                                                                        </span>
                                                                    ) : null}
                                                                </div>
                                                                <div onClick={e => { e.preventDefault(); e.stopPropagation(); }}>
                                                                    {assignments.length > 0 ? (
                                                                        <button type="button" onClick={() => setSelectedTerritoryForAssignments({ id: terr.id, name: terr.name, assignments })} className="flex flex-col items-end">
                                                                            <div className="text-[10px] font-bold text-primary-600 bg-primary-50 border border-primary-100 dark:bg-primary-900/30 dark:border-primary-800 dark:text-primary-400 px-2 py-0.5 rounded-md uppercase tracking-wider whitespace-nowrap hover:bg-primary-100 dark:hover:bg-primary-900/50 transition-colors flex items-center gap-1">
                                                                                <AssignedUserBadge userId={assignments[0].assignedTo} fallbackName={assignments[0].assignedName} />
                                                                                {assignments.length > 1 && <span className="ml-0.5 bg-primary-200 dark:bg-primary-800 text-primary-800 dark:text-primary-200 px-1 rounded-full text-[9px]">+{assignments.length - 1}</span>}
                                                                            </div>
                                                                        </button>
                                                                    ) : terr.status === 'OCUPADO' ? (
                                                                        <span
                                                                            title="Inconsistência: território marcado como OCUPADO sem designação ativa"
                                                                            className="text-[10px] font-bold text-red-600 bg-red-50 border border-red-200 dark:bg-red-900/30 dark:border-red-800 dark:text-red-400 px-2 py-0.5 rounded-md uppercase tracking-wider whitespace-nowrap"
                                                                        >
                                                                            SEM RESPONSÁVEL
                                                                        </span>
                                                                    ) : hasSharing ? (
                                                                        <span className="text-[10px] font-bold text-orange-600 bg-orange-50 border border-orange-100 dark:bg-orange-900/30 dark:border-orange-800 dark:text-orange-400 px-2 py-0.5 rounded-md uppercase tracking-wider whitespace-nowrap">{t('myMaps.territory.shared')}</span>
                                                                    ) : (
                                                                        <span className="text-[10px] font-bold text-green-600 bg-green-50 border border-green-100 dark:bg-green-900/30 dark:border-green-800 dark:text-green-400 px-2 py-0.5 rounded-md uppercase tracking-wider whitespace-nowrap">{t('myMaps.territory.free')}</span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </>
                                                );
                                            })()}
                                        </Link>

                                        <div className="flex flex-col items-end gap-2 shrink-0">
                                            {canManageMaps && (
                                                <div className="relative" onClick={(e) => e.stopPropagation()}>
                                                    <button 
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                                            const BOTTOM_NAV_HEIGHT = 80;
                                                            const MENU_HEIGHT = 180;
                                                            const spaceBelow = window.innerHeight - rect.bottom - BOTTOM_NAV_HEIGHT;
                                                            const top = spaceBelow >= MENU_HEIGHT ? rect.bottom + 4 : rect.top - MENU_HEIGHT - 4;
                                                            setMenuPosition({ top, right: window.innerWidth - rect.right });
                                                            setActiveMenu(activeMenu === terr.id ? null : terr.id);
                                                        }} 
                                                        className={`p-1.5 rounded-lg transition-colors ${activeMenu === terr.id ? 'bg-primary-100 text-primary-600 dark:bg-primary-900/50' : 'text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800'}`}
                                                    >
                                                        <MoreVertical className="w-4.5 h-4.5" />
                                                    </button>
                                                    <ActionSheetModal
                                                        isOpen={activeMenu === terr.id}
                                                        onClose={() => setActiveMenu(null)}
                                                        title={`${terr.name}${(terr.notes || terr.description) ? ` - ${terr.notes || terr.description}` : ''}`}
                                                    >
                                                        <DropDownItem
                                                            size="lg"
                                                            icon={ArrowRight}
                                                            label={t('myMaps.territory.openTerritory')}
                                                            variant="primary"
                                                            onClick={() => router.push(`/my-maps/address?congregationId=${congregationId}&cityId=${cityId}&territoryId=${terr.id}`)}
                                                        />
                                                        <DropDownItem
                                                            size="lg"
                                                            icon={History}
                                                            label={t('myMaps.territory.viewHistory')}
                                                            variant="indigo"
                                                            onClick={() => { setSelectedTerritoryForHistory({ id: terr.id, name: terr.name }); setActiveMenu(null); }}
                                                        />
                                                        {canEditMaps && (
                                                            <DropDownItem
                                                                size="lg"
                                                                icon={Pencil}
                                                                label={t('myMaps.territory.editSettings')}
                                                                variant="neutral"
                                                                onClick={() => {
                                                                    setEditingTerritory(terr);
                                                                    setEditName(terr.name);
                                                                    setEditDescription(terr.notes || terr.description || '');
                                                                    setIsEditModalOpen(true);
                                                                    setActiveMenu(null);
                                                                }}
                                                            />
                                                        )}
                                                        {canDeleteMaps && (
                                                            <DropDownItem
                                                                size="lg"
                                                                icon={Trash2}
                                                                label={t('myMaps.territory.deleteTerritory')}
                                                                variant="danger"
                                                                onClick={() => { handleDeleteTerritory(terr.id, terr.name); setActiveMenu(null); }}
                                                            />
                                                        )}
                                                    </ActionSheetModal>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}

                {/* Floating Action Bar (Admin/Leaders) - for sharing multiple maps selection */}
                {canGenerateLinks && selectedIds.size > 0 && (
                    <div className="fixed bottom-24 left-6 right-6 z-40 bg-gray-900 text-white rounded-lg p-4 flex items-center justify-between shadow-lg">
                        <div className="flex items-center gap-3">
                            <span className="bg-primary px-3 py-1 rounded-lg text-xs font-bold">{selectedIds.size}</span>
                            <span className="text-sm">{t('myMaps.territory.selectedCount')}</span>
                        </div>
                        <div className="flex gap-2">
                            <button
                                onClick={handleConfirmShare} // Call handler directly for now
                                className="bg-white text-gray-900 px-4 py-2 rounded-lg text-xs font-bold flex gap-2 active:scale-95 transition-transform"
                            >
                                <LinkIcon className="w-4 h-4" /> LINK
                            </button>
                        </div>
                    </div>
                )}


            </div>

            {/* Create Modal */}
            {
                isCreateModalOpen && (
                    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
                        <div className="bg-white dark:bg-slate-900 rounded-lg w-full max-w-sm p-6 shadow-2xl animate-in zoom-in-95 duration-300 border border-transparent dark:border-slate-800">
                            <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-6 flex items-center gap-2">
                                <Plus className="w-6 h-6 text-primary" />
                                {t('myMaps.territory.newTerritoryTitle')}
                            </h2>
                            <form onSubmit={handleCreateTerritory} className="space-y-4">
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">{t('myMaps.territory.mapNumberLabel')}</label>
                                    <input
                                        type="text"
                                        value={newTerritoryName}
                                        onChange={(e) => setNewTerritoryName(e.target.value)}
                                        className="w-full bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg p-4 font-bold text-lg text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 outline-none placeholder:text-gray-400"
                                        placeholder={t('myMaps.territory.mapNumberPlaceholder')}
                                        autoFocus
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">{t('myMaps.territory.descriptionLabel')}</label>
                                    <textarea
                                        rows={3}
                                        value={newTerritoryDesc}
                                        onChange={(e) => setNewTerritoryDesc(e.target.value)}
                                        className="w-full bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg p-4 font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 outline-none resize-none placeholder:text-gray-400"
                                        placeholder={t('myMaps.territory.descriptionPlaceholder')}
                                    />
                                </div>
                                <div className="flex gap-3 pt-2">
                                    <button type="button" onClick={() => setIsCreateModalOpen(false)} className="flex-1 py-3 bg-gray-100 dark:bg-slate-700 rounded-lg font-bold text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-600 transition-colors">{t('myMaps.territory.cancel')}</button>
                                    <button type="submit" className="flex-1 py-3 bg-primary text-white rounded-lg font-bold shadow-lg shadow-emerald-500/20 hover:bg-primary-dark transition-colors">{t('myMaps.territory.create')}</button>
                                </div>
                            </form>
                        </div>
                    </div>
                )
            }

            {/* Edit Modal */}
            {
                isEditModalOpen && (
                    <div className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
                        <div className="bg-white dark:bg-slate-900 rounded-lg w-full max-w-sm p-6 shadow-2xl animate-in zoom-in-95 duration-300 border border-transparent dark:border-slate-800">
                            <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-6 flex items-center gap-2">
                                <List className="w-6 h-6 text-primary" />
                                {t('myMaps.territory.editTerritoryTitle')}
                            </h2>
                            <form onSubmit={handleUpdateTerritory} className="space-y-4">
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">{t('myMaps.territory.mapNumberLabel')}</label>
                                    <input
                                        type="text"
                                        value={editName}
                                        onChange={(e) => setEditName(e.target.value)}
                                        className="w-full bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg p-4 font-bold text-lg text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 outline-none placeholder:text-gray-400"
                                        placeholder={t('myMaps.territory.mapNumberPlaceholder')}
                                        autoFocus
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">{t('myMaps.territory.descriptionLabel')}</label>
                                    <textarea
                                        rows={3}
                                        value={editDescription}
                                        onChange={(e) => setEditDescription(e.target.value)}
                                        className="w-full bg-gray-50 dark:bg-slate-800 border border-gray-200 dark:border-slate-700 rounded-lg p-4 font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-primary/20 outline-none resize-none placeholder:text-gray-400"
                                        placeholder={t('myMaps.territory.descriptionPlaceholder')}
                                    />
                                </div>
                                <div className="flex gap-3 pt-2">
                                    <button type="button" onClick={() => setIsEditModalOpen(false)} className="flex-1 py-3 bg-gray-100 dark:bg-slate-700 rounded-lg font-bold text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-slate-600 transition-colors">{t('myMaps.territory.cancel')}</button>
                                    <button type="submit" className="flex-1 py-3 bg-primary text-white rounded-lg font-bold shadow-lg shadow-emerald-500/20 hover:bg-primary-dark transition-colors">{t('myMaps.territory.save')}</button>
                                </div>
                            </form>
                        </div>
                    </div>
                )
            }

            {/* Custom Delete Confirmation Modal */}
            {isDeleteDialogOpen && territoryToDelete && (
                <div className="fixed inset-0 z-[1100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 w-full max-w-sm shadow-2xl relative animate-in zoom-in-95 duration-200 border border-transparent dark:border-slate-800">
                        <div className="mb-6">
                            <h3 className="text-xl font-bold text-main tracking-tight">{t('myMaps.territory.deleteTerritoryTitle', { name: territoryToDelete.name })}</h3>
                            <div className="mt-3 p-3 bg-red-50 dark:bg-red-900/10 rounded-xl border border-red-100 dark:border-red-900/30 flex gap-3">
                                <AlertCircle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
                                <p className="text-xs text-red-700 dark:text-red-400 font-medium leading-relaxed">
                                    <span className="font-bold">{t('myMaps.territory.attention')}</span> {t('myMaps.territory.deleteTerritoryWarning')}
                                </p>
                            </div>
                        </div>

                        <div className="flex gap-3 mt-6">
                            <button
                                onClick={() => setIsDeleteDialogOpen(false)}
                                className="flex-1 bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 font-bold py-3.5 rounded-xl hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors text-sm"
                            >
                                {t('myMaps.territory.cancel')}
                            </button>
                            <button
                                onClick={confirmDeleteTerritory}
                                className="flex-1 font-bold py-3.5 rounded-xl transition-all shadow-lg active:scale-95 text-sm text-white bg-red-500 hover:bg-red-600 shadow-red-500/20"
                            >
                                {t('myMaps.territory.deletePermanently')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {selectedTerritoryForHistory && (
                <TerritoryHistoryModal
                    territoryId={selectedTerritoryForHistory.id}
                    territoryName={selectedTerritoryForHistory.name}
                    congregationId={congregationId}
                    onClose={() => setSelectedTerritoryForHistory(null)}
                />
            )}

            <BottomNav />

        </div>
    );
}

export default function TerritoryListPage() {
    return <Suspense fallback={<ListPageSkeleton showBack={true} rightActions={2} />}><TerritoryListContent /></Suspense>;
}
