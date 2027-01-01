"use client";

import { useState, useEffect, Suspense, useCallback } from 'react';
import { openExternalUrl } from '@/lib/open-external-url';
import {
    Plus,
    X,
    Map as MapIcon,
    Search,
    MapPin,
    ArrowRight,
    Loader2,
    Trash2,
    Store,
    List,
    Clock,
    User,
    CheckCircle2,
    Pencil,
    MoreVertical,
    Navigation,
    LogOut,
    AlertCircle
} from 'lucide-react';
import dynamic from 'next/dynamic';

import { ListPageSkeleton, MapSkeleton, Skeleton } from '@/app/components/Skeleton';
import { sanitizeUrl } from '@/lib/validation';

const MapView = dynamic(() => import('@/app/components/MapView'), {
    loading: () => <MapSkeleton />,
    ssr: false
});
const BottomNav = dynamic(() => import('@/app/components/BottomNav'), { ssr: false });
const NewPointModal = dynamic(() => import('@/app/components/Witnessing/NewPointModal'));
const EditPointModal = dynamic(() => import('@/app/components/Witnessing/EditPointModal'));
import AssignedUserBadge from '@/app/components/AssignedUserBadge';
import ConfirmationModal from '@/app/components/ConfirmationModal';
import DropDownItem from '@/app/components/DropDownItem';
import ActionSheetModal from '@/app/components/ActionSheetModal';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { collection, query, where, orderBy, onSnapshot, doc, getDoc, updateDoc, deleteField, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import Link from 'next/link';
import { useAuth } from '@/app/context/AuthContext';
import { useSearchParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useTranslation } from '@/app/context/I18nContext';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { checkInWitnessingPoint, deleteWitnessingPoint } from '@/lib/services/witnessing';

interface WitnessingPoint {
    id: string;
    name: string;
    address: string;
    cityId: string; // camelCase no Firestore
    congregationId: string; // camelCase no Firestore
    lat?: number;
    lng?: number;
    googleMapsLink?: string;
    wazeLink?: string;
    status: 'AVAILABLE' | 'OCCUPIED';
    schedule?: string;
    activeUsers?: { uid?: string; name: string; timestamp?: number }[]; // uid pode ser vazio em migrações
}

function WitnessingPointListContent() {
    const { t } = useTranslation();
    const searchParams = useSearchParams();
    const router = useRouter();
    const congregationId = searchParams.get('congregationId');
    const cityId = searchParams.get('cityId');
    const { user, isAdmin, isAdminRoleGlobal, isElder, isServant, loading: authLoading, profileName, congregationId: userCongregationId, canCreateWitnessing, canEditWitnessing, canDeleteWitnessing, termType } = useAuth();
    const [points, setPoints] = useState<WitnessingPoint[]>([]);

    const [loading, setLoading] = useState(true);
    const [hasError, setHasError] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [isHeaderMenuOpen, setIsHeaderMenuOpen] = useState(false);
    const [cityName, setCityName] = useState('');

    // Modal State
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [editingPoint, setEditingPoint] = useState<WitnessingPoint | null>(null);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);

    const [confirmModal, setConfirmModal] = useState<{
        isOpen: boolean;
        title: string;
        message: string;
        onConfirm: () => void;
        variant?: 'danger' | 'info';
    }>({ isOpen: false, title: '', message: '', onConfirm: () => { } });

    // Busca o nome da cidade no Firestore
    useEffect(() => {
        if (cityId) {
            getDoc(doc(db, 'cities', cityId))
                .then((snap) => {
                    if (snap.exists()) setCityName(snap.data().name);
                });
        }
    }, [cityId]);

    // Timeout de segurança para evitar carregamento infinito
    useEffect(() => {
        if (!loading) return;

        const timer = setTimeout(() => {
            if (loading) {
                console.warn("Witnessing points fetch timed out");
                setHasError(true);
                setLoading(false);
            }
        }, 12000); // 12 segundos de tolerância

        return () => clearTimeout(timer);
    }, [loading]);

    // Migra automaticamente dados legados de publicadores para activeUsers
    const migrarPublicadoresLegados = useCallback(async (docId: string, data: any) => {
        if (!Array.isArray(data.currentPublishers)) return;

        const legacyPublishers = data.currentPublishers
            .filter((name: any) => typeof name === 'string' && name.trim().length > 0)
            .map((name: string) => name.trim());

        const activeUsers = Array.isArray(data.activeUsers) ? data.activeUsers : [];
        const precisaGerarActive = activeUsers.length === 0 && legacyPublishers.length > 0;
        const activeFromLegacy = precisaGerarActive
            ? legacyPublishers.map((name: string) => ({ name }))
            : activeUsers;

        const updates: Record<string, any> = {
            currentPublishers: deleteField(),
            updatedAt: serverTimestamp()
        };

        if (precisaGerarActive) {
            updates.activeUsers = activeFromLegacy;
            updates.status = activeFromLegacy.length > 0 ? 'OCCUPIED' : 'AVAILABLE';
        }

        try {
            await updateDoc(doc(db, 'witnessing_points', docId), updates);
        } catch (error) {
            console.warn('Falha ao migrar publicadores legados:', error);
        }
    }, []);

    const normalizarPonto = useCallback((docId: string, data: any): WitnessingPoint => {
        const legacyPublishers = Array.isArray(data.currentPublishers) ? data.currentPublishers : [];
        const activeUsers = Array.isArray(data.activeUsers) ? data.activeUsers : [];
        const precisaGerarActive = activeUsers.length === 0 && legacyPublishers.length > 0;

        const activeUsersNormalizados = precisaGerarActive
            ? legacyPublishers
                .filter((name: any) => typeof name === 'string' && name.trim().length > 0)
                .map((name: string) => ({ name: name.trim() }))
            : activeUsers;

        const statusNormalizado = precisaGerarActive
            ? (activeUsersNormalizados.length > 0 ? 'OCCUPIED' : 'AVAILABLE')
            : (data.status || (activeUsersNormalizados.length > 0 ? 'OCCUPIED' : 'AVAILABLE'));

        void migrarPublicadoresLegados(docId, data);

        return {
            id: docId,
            ...data,
            activeUsers: activeUsersNormalizados,
            status: statusNormalizado
        } as WitnessingPoint;
    }, [migrarPublicadoresLegados]);

    // fetchPoints: buscada manualmente para atualizações pontuais (ex: após criar/editar)
    const fetchPoints = useCallback(async () => {
        if (!congregationId) {
            setLoading(false);
            return;
        }

        try {
            const snap = await (async () => {
                const q = cityId 
                    ? query(
                        collection(db, 'witnessing_points'),
                        where('congregationId', '==', congregationId),
                        where('cityId', '==', cityId),
                        orderBy('name')
                    )
                    : query(
                        collection(db, 'witnessing_points'),
                        where('congregationId', '==', congregationId),
                        orderBy('name')
                    );
                const { getDocs } = await import('firebase/firestore');
                return getDocs(q);
            })();
            setPoints(snap.docs.map(d => normalizarPonto(d.id, d.data())));
        } catch (error) {
            console.error("Error fetching points:", error);
        } finally {
            setLoading(false);
        }
    }, [congregationId, cityId, normalizarPonto]);

    useEffect(() => {
        if (authLoading) return;

        // Verificacao de seguranca
        if (userCongregationId && congregationId && congregationId !== userCongregationId) {
            router.replace(`/witnessing/city?congregationId=${userCongregationId}${cityId ? `&cityId=${cityId}` : ''}`);
            return;
        }

        if (!congregationId && userCongregationId) {
            router.replace(`/witnessing/city?congregationId=${userCongregationId}${cityId ? `&cityId=${cityId}` : ''}`);
            return;
        }

        if (!congregationId) {
            setLoading(false);
            return;
        }

        if (!cityId) {
            setCityName(t('witnessing.allCities'));
        }

        fetchPoints();

        const pointsQuery = cityId 
            ? query(
                collection(db, 'witnessing_points'),
                where('congregationId', '==', congregationId),
                where('cityId', '==', cityId),
                orderBy('name')
            )
            : query(
                collection(db, 'witnessing_points'),
                where('congregationId', '==', congregationId),
                orderBy('name')
            );

        const unsubscribe = onSnapshot(pointsQuery, (snap) => {
            setPoints(snap.docs.map(d => normalizarPonto(d.id, d.data())));
            setLoading(false);
        }, (err) => {
            console.error("Witnessing points snapshot error:", err);
        });

        return () => { unsubscribe(); };
    }, [congregationId, cityId, fetchPoints, authLoading, userCongregationId, router, normalizarPonto, t]);

    // Limpeza de check-ins expirados (máximo 5 horas)
    useEffect(() => {
        const checkExpired = async () => {
            const now = Date.now();
            const FIVE_HOURS = 5 * 60 * 60 * 1000;

            for (const point of points) {
                if (!point.activeUsers) continue;

                const validUsers = point.activeUsers.filter(u => {
                    if (!u.timestamp) return true;
                    return (now - u.timestamp) < FIVE_HOURS;
                });

                if (validUsers.length !== point.activeUsers.length) {
                    const newStatus = validUsers.length > 0 ? 'OCCUPIED' : 'AVAILABLE';

                    try {
                        // Nome correto da coleção no Firestore é 'witnessing_points'
                        await updateDoc(doc(db, 'witnessing_points', point.id), {
                            activeUsers: validUsers,
                            status: newStatus
                        });
                        console.log(`Limpeza de usuários expirados no ponto: ${point.name}`);
                    } catch (error) {
                        console.error("Erro ao limpar ponto expirado:", error);
                    }
                }
            }
        };

        if (points.length > 0) checkExpired();
    }, [points]);

    // Fecha o menu ao clicar fora
    useEffect(() => {
        const handleClickOutside = () => setOpenMenuId(null);
        if (openMenuId) {
            window.addEventListener('click', handleClickOutside);
        }
        return () => window.removeEventListener('click', handleClickOutside);
    }, [openMenuId]);

    const handleDeletePoint = async (id: string, name: string) => {
        setConfirmModal({
            isOpen: true,
            title: t('witnessing.deletePointTitle'),
            message: t('witnessing.deletePointMessage', { name }),
            variant: 'danger',
            onConfirm: async () => {
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
                try {
                    const result = await deleteWitnessingPoint(id);
                    if (!result.success) throw new Error(result.error);
                    toast.success(t('witnessing.deletePointSuccess'));
                } catch (error) {
                    console.error("Error deleting point:", error);
                    toast.error(t('witnessing.deletePointError'));
                }
            }
        });
    };

    const handleOpenPointMap = (point: WitnessingPoint) => {
        // Se houver link direto do Maps, usa ele prioritariamente
        if (point.googleMapsLink) {
            const safeUrl = sanitizeUrl(point.googleMapsLink);
            if (safeUrl) {
                void openExternalUrl(safeUrl);
                return;
            }
        }

        const query = point.address;
        const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
        const isAndroid = /Android/i.test(navigator.userAgent);

        let url = '';
        if (isIOS) {
            url = `maps://?q=${encodeURIComponent(query)}`;
        } else if (isAndroid) {
            url = `geo:0,0?q=${encodeURIComponent(query)}`;
        } else {
            url = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
        }

        void openExternalUrl(url);
    };

    const handleEditClick = (point: WitnessingPoint) => {
        setEditingPoint(point);
        setIsEditModalOpen(true);
    };

    // Verifica se o usuario ja esta ativo no ponto (uid ou nome)
    const usuarioEstaAtivo = (usuarios: WitnessingPoint['activeUsers'], userId: string, userName: string) => {
        return (usuarios || []).some(u => u.uid === userId || (u as any).id === userId || u.name === userName);
    };

    // 1. Checagem inicial
    const handleCheckInClick = async (point: WitnessingPoint) => {
        if (!user) {
            console.warn("Check-in attempt without authenticated user");
            toast.error(t('witnessing.loginRequired'));
            return;
        }

        const userName = profileName || user.displayName || user.email?.split('@')[0] || t('witnessing.publisherFallback');
        const userId = user.uid;

        // Verifica se o usuario ja esta neste ponto
        const isCheckedInHere = usuarioEstaAtivo(point.activeUsers, userId, userName);

        if (isCheckedInHere) {
            await executeCheckInOut(point, true);
        } else {
            // Verifica se está em OUTRO ponto
            const otherPoint = points.find(p =>
                p.id !== point.id && usuarioEstaAtivo(p.activeUsers, userId, userName)
            );

            if (otherPoint) {
                // TROCA AUTOMÁTICA: Sai do outro e entra neste
                console.log(`Auto-switching from ${otherPoint.name} to ${point.name}`);

                const otherActiveBuffer = [...(otherPoint.activeUsers || [])];
                const otherActive = otherActiveBuffer.filter(u => {
                    const isThisUser = (u.uid && u.uid === userId) || ((u as any).id && (u as any).id === userId) || (u.name && u.name === userName);
                    return !isThisUser;
                });
                const otherStatus = otherActive.length > 0 ? 'OCCUPIED' : 'AVAILABLE';

                try {
                    // Checkout do ponto anterior via serviço (cliente)
                    await checkInWitnessingPoint(otherPoint.id, {
                        activeUsers: otherActive,
                        status: otherStatus
                    });

                    await executeCheckInOut(point, false);
                } catch (err) {
                    console.error("Error auto-switching:", err);
                    toast.error(t('witnessing.autoSwitchError'));
                }
            } else {
                // Checkin normal
                await executeCheckInOut(point, false);
            }
        }
    };

    const executeCheckInOut = async (point: WitnessingPoint, isCheckingOut: boolean) => {
        if (!user) return;
        const userName = profileName || user.displayName || user.email?.split('@')[0] || t('witnessing.publisherFallback');
        const userId = user.uid;

        let newActiveUsers = [...(point.activeUsers || [])];

        if (isCheckingOut) {
            // Filtro robusto: remove por uid, id legado ou nome
            newActiveUsers = newActiveUsers.filter(u => {
                const isThisUser = (u.uid && u.uid === userId) || ((u as any).id && (u as any).id === userId) || (u.name && u.name === userName);
                return !isThisUser;
            });
        } else {
            if (!newActiveUsers.some(u => u.uid === userId)) {
                newActiveUsers.push({ uid: userId, name: userName, timestamp: Date.now() });
            }
        }

        const newStatus = newActiveUsers.length > 0 ? 'OCCUPIED' : 'AVAILABLE';

        try {
            const updates = {
                activeUsers: newActiveUsers,
                status: newStatus
            };

            const result = await checkInWitnessingPoint(point.id, updates);

            if (!result.success) {
                throw new Error(result.error || 'Erro ao processar check-in');
            }
        } catch (error: any) {
            toast.error(t('witnessing.saveError', { msg: error.message }));
        }
    };

    const filteredPoints = points.filter(p =>
        p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.address.toLowerCase().includes(searchTerm.toLowerCase())
    );

    if (authLoading) return <ListPageSkeleton showBack={true} rightActions={1} />;

    if (!congregationId) {
        return <div className="p-8 text-center text-muted">{t('witnessing.invalidParams')}</div>;
    }

    return (
        <div className="bg-background min-h-screen pb-24 font-sans text-main">
            {/* Header */}
            <header className="bg-surface sticky top-0 z-30 px-3 sm:px-6 py-4 border-b border-surface-border flex justify-between items-center shadow-sm">
                <div className="flex items-center gap-3">
                    <Link href={`/witnessing/congregation?congregationId=${congregationId}`} className="bg-gray-100 dark:bg-gray-800 p-2 rounded-lg text-muted hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors">
                        <ArrowRight className="w-5 h-5 rotate-180" />
                    </Link>
                    <div>
                        <h1 className="font-bold text-lg text-main tracking-tight leading-tight">{t('witnessing.pointsTitle')}</h1>
                        <p className="text-[10px] text-muted font-bold uppercase tracking-widest">
                            {cityId ? cityName : (termType === 'neighborhood' ? t('witnessing.allNeighborhoods') : t('witnessing.allCities'))}
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    {!cityId ? (
                        <>
                            <div className="hidden md:flex bg-gray-100 dark:bg-slate-800 p-1 rounded-lg items-center border border-gray-200 dark:border-slate-700">
                                <Link
                                    href={`/witnessing/congregation?congregationId=${congregationId}`}
                                    className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-bold transition-all text-gray-500 hover:text-gray-900 dark:hover:text-gray-300"
                                >
                                    <Store className="w-3.5 h-3.5" />
                                    <span>{termType === 'neighborhood' ? t('witnessing.neighborhoods') : t('witnessing.cities')}</span>
                                </Link>
                                <button
                                    disabled
                                    className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-bold transition-all bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-400 shadow-sm"
                                >
                                    <MapIcon className="w-3.5 h-3.5" />
                                    <span>{t('witnessing.all')}</span>
                                </button>
                            </div>
                            <div className="md:hidden">
                                <button
                                    onClick={() => setIsHeaderMenuOpen(true)}
                                    className="p-2 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
                                    aria-label="Opções"
                                >
                                    <MoreVertical className="w-5 h-5" />
                                </button>
                                <ActionSheetModal
                                    isOpen={isHeaderMenuOpen}
                                    onClose={() => setIsHeaderMenuOpen(false)}
                                    title={t('witnessing.selectForPublic')}
                                >
                                    <Link
                                        href={`/witnessing/congregation?congregationId=${congregationId}`}
                                        onClick={() => setIsHeaderMenuOpen(false)}
                                        className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-main hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-colors"
                                    >
                                        <Store className="w-4 h-4 text-amber-500" />
                                        <span>{termType === 'neighborhood' ? t('witnessing.neighborhoods') : t('witnessing.cities')}</span>
                                    </Link>
                                </ActionSheetModal>
                            </div>
                        </>
                    ) : (
                        canCreateWitnessing && (
                            <button
                                onClick={() => setIsCreateModalOpen(true)}
                                className="bg-primary hover:bg-primary-dark dark:bg-primary dark:hover:bg-primary-dark text-white p-2 rounded-lg shadow-lg transition-all active:scale-95"
                            >
                                <Plus className="w-5 h-5" />
                            </button>
                        )
                    )}
                </div>
            </header>


            {/* Scrollable Content */}
            <div className="pb-20">
                {/* Search & List */}
                <div className="px-3 sm:px-6 pt-4 sm:pt-6 space-y-4">
                    <div className="relative group">
                        <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted w-5 h-5 group-focus-within:text-amber-500 transition-colors" />
                        <input
                            type="text"
                            placeholder={t('witnessing.searchPoint')}
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="w-full bg-surface border-0 text-main text-sm font-medium rounded-lg py-4 pl-12 pr-4 shadow-sm focus:ring-2 focus:ring-amber-500/20 focus:outline-none transition-all placeholder:text-muted"
                        />
                    </div>

                    {loading ? (
                        <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 pb-6" role="status" aria-busy="true">
                            <span className="sr-only">{t('witnessing.loading')}</span>
                            {Array.from({ length: 4 }).map((_, idx) => (
                                <div key={idx} className="bg-surface rounded-lg p-4 border border-surface-border space-y-2.5">
                                    <Skeleton className="h-4 w-2/3" />
                                    <Skeleton className="h-3 w-1/2" />
                                </div>
                            ))}
                        </div>
                    ) : hasError ? (
                        <div className="bg-surface p-6 rounded-lg shadow-sm border border-surface-border flex flex-col items-center justify-center text-center">
                            <AlertCircle className="w-8 h-8 text-orange-400 mb-2" />
                            <p className="text-sm font-bold text-main">{t('witnessing.loadingSlow')}</p>
                            <p className="text-[10px] text-muted mb-4 px-4 text-pretty leading-relaxed">{t('witnessing.connectionInstability')}</p>
                            <button
                                onClick={() => {
                                    setHasError(false);
                                    setLoading(true);
                                    fetchPoints();
                                }}
                                className="bg-primary hover:bg-primary-dark text-white text-xs font-bold py-2 px-6 rounded-full transition-colors flex items-center gap-2"
                            >
                                {t('witnessing.tryAgain')}
                            </button>
                        </div>
                    ) : filteredPoints.length === 0 ? (
                        <div className="text-center py-12 opacity-50">
                            <Store className="w-12 h-12 mx-auto mb-3 text-muted" />
                            <p className="text-muted font-medium">{t('witnessing.noPointFound')}</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-4 pb-6">
                            {filteredPoints.map(point => {
                                const isOccupied = point.status === 'OCCUPIED';

                                // Determina o nome e status de check-in do usuário atual
                                const currentUserName = profileName || user?.displayName || user?.email?.split('@')[0] || t('witnessing.publisherFallback');
                                const userIsCheckedIn = usuarioEstaAtivo(point.activeUsers, user?.uid || '', currentUserName);

                                return (
                                    <div
                                        key={point.id}
                                        className={`bg-surface rounded-lg p-4 border border-surface-border shadow-sm transition-all`}
                                    >
                                        <div className="flex items-start justify-between mb-3">
                                            <div className="flex items-start gap-3 w-full pr-2">
                                                <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 mt-1 ${isOccupied ? 'bg-red-50 dark:bg-red-900/30 text-red-500 dark:text-red-400' : 'bg-green-50 dark:bg-green-900/30 text-green-500 dark:text-green-400'}`}>
                                                    <Store className="w-5 h-5" />
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <h3 className="font-bold text-main text-base break-words leading-tight mb-1">{point.name}</h3>
                                                    <p className="text-xs text-muted flex items-start gap-1 break-words leading-relaxed text-wrap">
                                                        <MapPin className="w-3 h-3 shrink-0 mt-0.5" />
                                                        <span className="break-words">{point.address}</span>
                                                    </p>
                                                </div>
                                            </div>
                                            {/* Navigation & Actions Menu */}
                                            <div className="relative">
                                                <button
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        setOpenMenuId(openMenuId === point.id ? null : point.id);
                                                    }}
                                                    className="p-2 text-muted hover:text-main hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-all"
                                                >
                                                    <MoreVertical className="w-5 h-5" />
                                                </button>

                                                <ActionSheetModal
                                                    isOpen={openMenuId === point.id}
                                                    onClose={() => setOpenMenuId(null)}
                                                    title={point.name}
                                                >
                                                    {point.googleMapsLink && (
                                                        <DropDownItem
                                                            size="lg"
                                                            icon={() => <img src="/icons/google-maps.svg" alt="Google Maps" className="w-5 h-5 object-contain" />}
                                                            label="Google Maps"
                                                            variant="neutral"
                                                            onClick={() => {
                                                                const safeUrl = sanitizeUrl(point.googleMapsLink);
                                                                if (safeUrl) void openExternalUrl(safeUrl);
                                                                setOpenMenuId(null);
                                                            }}
                                                        />
                                                    )}
                                                    {point.wazeLink && (
                                                        <DropDownItem
                                                            size="lg"
                                                            icon={() => <img src="/icons/waze.svg" alt="Waze" className="w-5 h-5 object-contain" />}
                                                            label="Waze"
                                                            variant="neutral"
                                                            onClick={() => {
                                                                const safeUrl = sanitizeUrl(point.wazeLink);
                                                                if (safeUrl) void openExternalUrl(safeUrl);
                                                                setOpenMenuId(null);
                                                            }}
                                                        />
                                                    )}
                                                    {!point.googleMapsLink && !point.wazeLink && (
                                                        <DropDownItem
                                                            size="lg"
                                                            icon={Navigation}
                                                            label={t('witnessing.navigate')}
                                                            variant="neutral"
                                                            onClick={() => {
                                                                handleOpenPointMap(point);
                                                                setOpenMenuId(null);
                                                            }}
                                                        />
                                                    )}
                                                    {canEditWitnessing && (
                                                        <DropDownItem
                                                            size="lg"
                                                            icon={Pencil}
                                                            label={t('witnessing.edit')}
                                                            variant="primary"
                                                            onClick={() => {
                                                                handleEditClick(point);
                                                                setOpenMenuId(null);
                                                            }}
                                                        />
                                                    )}
                                                    {canDeleteWitnessing && (
                                                        <DropDownItem
                                                            size="lg"
                                                            icon={Trash2}
                                                            label={t('witnessing.delete')}
                                                            variant="danger"
                                                            onClick={() => {
                                                                handleDeletePoint(point.id, point.name);
                                                                setOpenMenuId(null);
                                                            }}
                                                        />
                                                    )}
                                                </ActionSheetModal>
                                            </div>
                                        </div>

                                        {point.schedule && (
                                            <div className="flex items-center gap-2 mb-3 text-xs font-medium text-muted bg-gray-50 dark:bg-gray-800 p-2 rounded-lg">
                                                <Clock className="w-3.5 h-3.5" />
                                                {point.schedule}
                                            </div>
                                        )}

                                        <div className="flex items-center justify-between mt-4 pt-3 border-t border-surface-border">
                                            <div className="flex flex-wrap gap-2 items-center">
                                                {point.activeUsers && point.activeUsers.length > 0 ? (
                                                    point.activeUsers.map((pub: any, i: number) => (
                                                        <div key={`active-${i}`} className="bg-gray-100 dark:bg-gray-800 px-3 py-1.5 rounded-full border border-gray-200 dark:border-gray-700 flex items-center justify-center">
                                                            <span className="text-xs font-bold text-main uppercase tracking-wide">
                                                                {pub.uid ? (
                                                                    <AssignedUserBadge userId={pub.uid} fallbackName={pub.name} />
                                                                ) : (
                                                                    pub.name ? pub.name.split(' ')[0] : t('witnessing.publisherFallback')
                                                                )}
                                                            </span>
                                                        </div>
                                                    ))
                                                ) : (
                                                    <span className="text-xs text-muted italic">{t('witnessing.available')}</span>
                                                )}
                                            </div>

                                            <button
                                                onClick={() => handleCheckInClick(point)}
                                                className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 ${userIsCheckedIn
                                                    ? 'bg-red-500 text-white shadow-lg active:scale-95 hover:bg-red-600'
                                                    : 'bg-green-50 dark:bg-green-900/30 text-green-600 dark:text-green-400 hover:bg-green-100 dark:hover:bg-green-900/50'
                                                    }`}
                                            >
                                                {userIsCheckedIn ? (
                                                    <>
                                                        <LogOut className="w-3.5 h-3.5" />
                                                        Check-out
                                                    </>
                                                ) : (
                                                    <>
                                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                                        Check-in
                                                    </>
                                                )}
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Map View */}
                <div className="h-96 w-full relative border-t border-surface-border">
                    <MapView
                        disableGeocoding={true}
                        showLegend={false}
                        items={filteredPoints.map(p => ({
                            id: p.id,
                            lat: p.lat || 0,
                            lng: p.lng || 0,
                            title: p.name,
                            variant: 'store',
                            subtitle: p.activeUsers && p.activeUsers.length > 0
                                ? t('witnessing.occupiedBy', { users: p.activeUsers.map(u => u.name || t('witnessing.publisherFallback')).join(', ') })
                                : t('witnessing.free'),
                            status: p.status === 'OCCUPIED' ? 'OCUPADO' : 'LIVRE',
                            fullAddress: `${p.address}, ${cityName}`
                        }))}
                    />
                </div>
            </div>

            <BottomNav />

            {/* Create Modal */}
            <NewPointModal
                isOpen={isCreateModalOpen}
                onClose={() => setIsCreateModalOpen(false)}
                cityId={cityId || ''}
                congregationId={congregationId || ''}
                cityName={cityName}
                onSuccess={fetchPoints}
            />

            {/* Edit Modal */}
            <EditPointModal
                isOpen={isEditModalOpen}
                onClose={() => {
                    setIsEditModalOpen(false);
                    setEditingPoint(null);
                }}
                point={editingPoint}
                cityName={cityName}
                onSuccess={fetchPoints}
            />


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

export default function WitnessingPointList() {
    return (
        <Suspense fallback={<ListPageSkeleton showBack={true} rightActions={1} />}>
            <WitnessingPointListContent />
        </Suspense>
    );
}
