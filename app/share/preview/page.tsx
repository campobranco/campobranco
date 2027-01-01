"use client";

import { useEffect, useState, Suspense, useCallback } from 'react';
import { sanitizeUrl } from '@/lib/validation';
import { resolveNavigationLinks } from '@/lib/map-links';
import {
    Map as MapIcon,
    MapPin,
    ChevronRight,
    ThumbsUp,
    ThumbsDown,
    Home,
    Hand,
    ArrowLeft,
    FileText,
    History as HistoryIcon,
    Navigation,
    Lock,
    ChevronUp,
    ChevronDown,
    Calendar,
    Repeat,
    AlertTriangle,
    User,
    GraduationCap
} from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/app/context/AuthContext';
import { CheckCircle2 } from 'lucide-react';
import VisitReportModal from '@/app/components/VisitReportModal';
import ActionSheetModal from '@/app/components/ActionSheetModal';
import DropDownItem from '@/app/components/DropDownItem';
import VisitHistoryModal from '@/app/components/VisitHistoryModal';
import LoginRequestModal from '@/app/components/LoginRequestModal';
import MapView from '@/app/components/MapView';
import BottomNav from '@/app/components/BottomNav';
import MapAppSelectModal from '@/app/components/MapAppSelectModal';
import { toast } from 'sonner';
import { RETURNED_CARD_MESSAGE } from '@/lib/utils/returnedCard';
import { cardVisitStatus } from '@/lib/utils/doNotVisit';
import { marksFeedback, studentSafeStatus } from '@/lib/domain/addressMarks';
import { useTranslation } from '@/app/context/I18nContext';

// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { getSharedListWithData, pickLatestVisitByAddress } from '@/lib/services/shared_lists';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { reportVisit, deleteVisitByAddressAndShare, saveVisitMarks } from '@/lib/services/visits';
import { removeStudentMutation } from '@/lib/contracts/mutations/visitMutations';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { getReferencePoints } from '@/lib/services/reference_points';
import { resolveCityCenterCoordinates } from '@/lib/contracts/queries/geocodingQueries';
import {
    sharedMapCenterCandidates,
    resolveSharedMapCenter,
    firstMarkerCenter,
    hasSharedMapContent,
} from '@/lib/domain/sharedMapCenter';
import { SharePreviewPageSkeleton } from '@/app/components/Skeleton';

interface PreviewItem {
    id: string;
    name?: string;
    street?: string;
    number?: string;
    status?: string;
    residentName?: string;
    // Nome registrado na última visita; ausente quando não há visita
    publisherName?: string;
    googleMapsLink?: string;
    wazeLink?: string;
    lat?: number;
    lng?: number;
    completed?: boolean;
    complement?: string;
    peopleCount?: number;
    gender?: 'HOMEM' | 'MULHER' | 'CASAL';
    isDeaf?: boolean;
    isMinor?: boolean;
    isStudent?: boolean;
    isNeurodivergent?: boolean;
    isRevisiting?: boolean;
    visitStatus?: string;
    congregationId?: string;
    territoryId?: string;
    cityId?: string;
    isActive?: boolean;
    observations?: string;
    lastVisitedAt?: any; // Firestore Timestamp or serialized object
    inactivatedAt?: string;
    sortOrder?: number;
}

function SharedPreviewContent() {
    const router = useRouter();
    const { t } = useTranslation();
    const searchParams = useSearchParams();
    const type = searchParams.get('type');
    const id = searchParams.get('id');
    const shareId = searchParams.get('shareId');
    const shareToken = searchParams.get('t');
    const { user, loading: authLoading, profileName, congregationType: userCongregationType } = useAuth();

    const [loading, setLoading] = useState(true);
    const [title, setTitle] = useState('');
    const [subtitle, setSubtitle] = useState('');
    const [cityName, setCityName] = useState('');
    const [cityMapCenter, setCityMapCenter] = useState<{ lat: number; lng: number } | null>(null);
    const [items, setItems] = useState<PreviewItem[]>([]);
    const [cardStatus, setCardStatus] = useState<string | null>(null);
    const [territoryReturned, setTerritoryReturned] = useState(false);
    const [referencePoints, setReferencePoints] = useState<any[]>([]);
    const [visits, setVisits] = useState<any[]>([]);
    const [error, setError] = useState('');

    // Modals State
    const [selectedAddressForReport, setSelectedAddressForReport] = useState<PreviewItem | null>(null);
    const [selectedAddressForHistory, setSelectedAddressForHistory] = useState<string | null>(null);
    const [showLoginRequest, setShowLoginRequest] = useState(false);
    const [loginRequestMessage, setLoginRequestMessage] = useState<string | undefined>(undefined);
    const [isInactiveExpanded, setIsInactiveExpanded] = useState(false);
    const [activeDropdownId, setActiveDropdownId] = useState<string | null>(null);
    const [mapAppSelect, setMapAppSelect] = useState<{ isOpen: boolean; address: PreviewItem } | null>(null);
    const [listCongregationType, setListCongregationType] = useState<'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE' | null>(null);
    const congregationType = listCongregationType || userCongregationType || null;
    const isTraditional = congregationType === 'TRADITIONAL';

    const fetchData = useCallback(async () => {
        setLoading(true);
        if (!shareId || !id) {
            setError("Link incompleto.");
            setLoading(false);
            return;
        }

        try {
            console.log(`Buscando detalhes do preview (${id}) via serviço...`);
            // 1. Fetch Consolidated Data from Client Service
            const resData = await getSharedListWithData(shareId, shareToken ?? null);

            const res = resData as any;
            if (!res.success) {
                if (res.status === 404 || res.error?.includes('not found')) setError("Lista compartilhada não encontrada.");
                else if (res.status === 403) setError("Link expirado ou sem acesso.");
                else setError(res.error || "Erro ao carregar link.");
                setLoading(false);
                return;
            }

            const { list: listData, items: fetchedItems, visits: visitsData, congregationType: fetchedType } = res;

            setCardStatus(listData.status || null);
            setListCongregationType((fetchedType || null) as any);
            setVisits(visitsData || []);

            // 2. Identify "Main Data" (The Territory or City being previewed)
            // The items from the API contain all snapshots. One of them is our main territory/city.
            const mainDataRaw = fetchedItems.find((item: any) => (item.itemId || item.id) === id);

            if (!mainDataRaw) {
                setError("Item não encontrado.");
                setLoading(false);
                return;
            }
            const mainData = { ...(mainDataRaw.data || mainDataRaw), id: mainDataRaw.itemId || mainDataRaw.id };
            setTerritoryReturned(type === 'territory' && mainData.visitStatus === 'completed');

            // 3. Process Addresses
            // Filter snapshots to get only relevant addresses for this territory/city
            // Endereços em snapshots devem conter territoryId ou cityId
            const addressesData = fetchedItems.filter((item: any) => {
                const sourceData = item.data || item;
                return type === 'city'
                    ? sourceData.cityId === id
                    : sourceData.territoryId === id;
            });

            const addresses: PreviewItem[] = addressesData.map((a: any) => {
                const sourceData = a.data || a;
                return {
                    id: a.itemId || a.id,
                    street: sourceData.street,
                    number: sourceData.number,
                    complement: sourceData.complement,
                    residentName: sourceData.residentName,
                    googleMapsLink: sourceData.googleMapsLink,
                    wazeLink: sourceData.wazeLink,
                    lat: sourceData.lat,
                    lng: sourceData.lng,
                    isActive: sourceData.isActive !== false,
                    gender: sourceData.gender,
                    isDeaf: sourceData.isDeaf,
                    isMinor: sourceData.isMinor,
                    isStudent: sourceData.isStudent,
                    isNeurodivergent: sourceData.isNeurodivergent,
                    isRevisiting: sourceData.isRevisiting,
                    observations: sourceData.observations,
                    visitStatus: sourceData.visitStatus,
                    congregationId: sourceData.congregationId || listData.congregationId,
                    territoryId: sourceData.territoryId,
                    cityId: sourceData.cityId,
                    inactivatedAt: sourceData.inactivatedAt,
                    sortOrder: sourceData.sortOrder
                };
            });

            // 4. Merge Results (Visits) - sempre usa a visita mais recente por endereço
            const latestVisitsByAddress = pickLatestVisitByAddress(visitsData || []);

            // Merge
            // Deduplicate by id first: fetchedItems may contain the same snapshot
            // id more than once, which causes React duplicate key warnings.
            const seenAddrIds = new Set<string>();
            const uniqueAddresses = addresses.filter(a => {
                if (seenAddrIds.has(a.id)) return false;
                seenAddrIds.add(a.id);
                return true;
            });
            const mergedItems = uniqueAddresses.map(addr => {
                const visitRecord = latestVisitsByAddress.get(addr.id);
                const finalStatus = studentSafeStatus(addr, cardVisitStatus(addr.visitStatus, visitRecord?.status));
                return {
                    ...addr,
                    visitStatus: finalStatus,
                    visitNotes: visitRecord?.notes || '',
                    publisherName: visitRecord ? visitRecord.publisherName || visitRecord.userName || '' : undefined,
                    completed: finalStatus === 'contacted'
                };
            });

            // Sort merged items
            mergedItems.sort((a, b) => {
                const orderA = a.sortOrder ?? 999999;
                const orderB = b.sortOrder ?? 999999;
                if (orderA !== orderB) return orderA - orderB;

                const streetA = a.street || '';
                const streetB = b.street || '';
                if (streetA !== streetB) return streetA.localeCompare(streetB);
                
                const numA = parseInt(a.number || '0');
                const numB = parseInt(b.number || '0');
                if (!isNaN(numA) && !isNaN(numB)) return numA - numB;
                return (a.number || '').localeCompare(b.number || '');
            });

            setTitle(mainData.name);
            if (type === 'territory') {
                setCityName(mainData.notes || "");
                setSubtitle("Território");
            } else {
                setSubtitle(mainData.description || mainData.notes || "Cidade");
                setCityName("");
            }

            setItems(mergedItems);

            // Carrega pontos de referência de forma assíncrona
            const congregationIdToUse = listData.congregationId;
            const cityIdToUse = type === 'city' ? id : mainData.cityId;
            if (congregationIdToUse && cityIdToUse) {
                try {
                    const pointsRes = await getReferencePoints(congregationIdToUse, cityIdToUse);
                    if (pointsRes.success && pointsRes.data) {
                        setReferencePoints(pointsRes.data);
                    } else {
                        console.warn("Erro retornado ao carregar pontos de referência públicos:", pointsRes.error);
                    }
                } catch (pointsErr) {
                    console.error("Erro ao carregar pontos de referência públicos:", pointsErr);
                }
            }

            // Centro pela cidade do snapshot/congregação. notes do território
            // é a descrição do cartão, não a cidade: geocodificar isso falhava
            // e o mapa caía no centro fixo de São Paulo. Sem fonte válida, o
            // centro fica nulo e a tela mostra estado vazio (sem mapa errado).
            const resolvedCoords = await resolveSharedMapCenter(
                sharedMapCenterCandidates({
                    type,
                    mainData,
                    congregationCity: res.congregationCity,
                    congregationUf: res.congregationUf,
                    congregationLat: res.congregationLat,
                    congregationLng: res.congregationLng,
                }),
                (candidate) => resolveCityCenterCoordinates(candidate),
            );
            setCityMapCenter(resolvedCoords);

            setLoading(false);

        } catch (err) {
            console.error("Shared Preview API Error:", err);
            setError("Erro ao carregar dados.");
            setLoading(false);
        }
    }, [shareId, id, type, shareToken]);

    useEffect(() => {
        if (authLoading) return;
        fetchData();
    }, [fetchData, authLoading, user?.uid]);

    const handleBack = () => {
        if (shareId) {
            router.push(`/share?id=${encodeURIComponent(shareId)}${shareToken ? `&t=${encodeURIComponent(shareToken)}` : ''}`);
            return;
        }
        router.back();
    };

    const handleSaveVisit = async (data: any) => {
        if (!selectedAddressForReport || !shareId) return;

        try {
            const visitDate = new Date().toISOString();

            // Visita já registrada não recebe o nome de quem edita
            const userName = data.publisherName ||
                (selectedAddressForReport.publisherName !== undefined ? '' : profileName || 'Visitante');

            // Sem resultado: só a transição de revisita para estudante, sem visita no histórico
            let resData: Awaited<ReturnType<typeof reportVisit>> | null = null;
            if (data.status) {
                // Prepare visit data
                const visitData = {
                    addressId: selectedAddressForReport.id,
                    territoryId: selectedAddressForReport.territoryId,
                    userId: user?.uid || null,
                    userName,
                    status: data.status,
                    notes: data.observations || '',
                    visitDate: visitDate
                };

                // Send to Client-Side Service
                resData = await reportVisit(shareId, visitData);

                if (!resData.success) {
                    throw new Error(resData.error || 'Erro ao salvar visita');
                }
                if (resData.studentHeld) toast.info(t('student.doNotVisitHeld'));
            }

            let marksFailure: string | null = null;
            if (data.isRevisiting !== undefined || data.markStudent) {
                try {
                    await saveVisitMarks({
                        addressId: selectedAddressForReport.id,
                        shareId,
                        congregationId: selectedAddressForReport.congregationId || '',
                        isRevisiting: data.isRevisiting,
                        publisherName: data.revisitingName,
                        markStudent: data.markStudent
                    });
                } catch (markError: any) {
                    console.error("Error saving address mark:", markError);
                    marksFailure = markError?.message || '';
                }
            }

            fetchData();
            setSelectedAddressForReport(null);
            const feedback = marksFeedback({ visitSaved: !!resData, markStudent: !!data.markStudent, failure: marksFailure });
            if (feedback.error) toast.error(t(feedback.error));
            if (feedback.success === 'student') toast.success(t('student.marked'));
            if (feedback.success === 'visit') toast.success("Visita registrada com sucesso!");

        } catch (error: any) {
            console.error("Error saving visit:", error);
            toast.error(error.message || "Erro ao salvar visita. Tente novamente.");
        }
    };

    const handleDeleteVisit = async () => {
        if (!selectedAddressForReport || !shareId) return;

        try {
            const resData = await deleteVisitByAddressAndShare(selectedAddressForReport.id, shareId);

            if (!resData.success) {
                throw new Error(resData.error || 'Erro ao remover visita');
            }

            // Optimistic UI Update: Reset status to 'none' and clear visitNotes
            setItems(prev => prev.map(item =>
                item.id === selectedAddressForReport.id
                    ? { ...item, visitStatus: resData.markHeld ? 'doNotVisit' : 'none', visitNotes: '', completed: false, publisherName: undefined }
                    : item
            ));

            fetchData();
            setSelectedAddressForReport(null);
            toast.success("Resposta removida com sucesso!");

        } catch (error: any) {
            console.error("Error deleting visit:", error);
            toast.error(error.message || "Erro ao remover visita");
        }
    };
    const handleRemoveStudent = async () => {
        if (!selectedAddressForReport) return;
        const result = await removeStudentMutation({ addressId: selectedAddressForReport.id });
        if (!result.success) {
            toast.error(result.error || t('student.removeError'));
            return;
        }
        toast.success(t('student.removed'));
        setSelectedAddressForReport(null);
        fetchData();
    };

    // The code uses `shareId || null`.

    // If we have a shareId, we use it.


    const handleOpenMap = (item: PreviewItem) => {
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
            setMapAppSelect({
                isOpen: true,
                address: {
                    ...item,
                    googleMapsLink: resolved.googleMapsLink,
                    wazeLink: resolved.wazeLink,
                },
            });
        }
    };

    if (loading) {
        return <SharePreviewPageSkeleton />;
    }

    if (error) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-background px-6">
                <div className="text-center space-y-3">
                    <div className="w-16 h-16 bg-red-50 dark:bg-red-900/30 rounded-full flex items-center justify-center mx-auto text-red-400">
                        <MapIcon className="w-8 h-8" />
                    </div>
                    <h1 className="text-xl font-bold text-main">Ops!</h1>
                    <p className="text-muted">{error}</p>
                </div>
            </div>
        );
    }



    // Group items
    const activeItems = items.filter(i => i.isActive !== false);
    const inactiveItems = items.filter(i => i.isActive === false);

    // Centro do mapa: cidade resolvida ou, sem ela, o primeiro marcador já
    // conhecido. Nunca o centro fixo de São Paulo do MapView: sem centro,
    // sem marcadores e sem pontos de referência, mostra estado vazio.
    const mapItemsForCenter = items.filter(
        i => i.isActive !== false || i.isStudent || i.visitStatus === 'doNotVisit'
    );
    const firstReferenceCenter = referencePoints.find(p => p.lat && p.lng);
    const mapCenter = cityMapCenter
        ?? firstMarkerCenter(mapItemsForCenter)
        ?? (firstReferenceCenter ? { lat: firstReferenceCenter.lat, lng: firstReferenceCenter.lng } : null);
    const showMap = hasSharedMapContent(cityMapCenter, mapItemsForCenter, referencePoints);

    const renderItem = (item: PreviewItem, index: number) => {
        let href = '#';
        let isExternal = false;

        if (type === 'city') {
            href = `/share/preview?type=territory&id=${item.id}&shareId=${shareId || ''}${shareToken ? `&t=${encodeURIComponent(shareToken)}` : ''}`;
        } else if (type === 'territory') {
            if (item.googleMapsLink) {
                const safeUrl = sanitizeUrl(item.googleMapsLink);
                href = safeUrl || '#';
                isExternal = !!safeUrl;
            } else if (item.lat && item.lng) {
                href = `https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lng}`;
                isExternal = true;
            } else {
                href = '#';
            }
        }

        // Handler for clicking the whole card (Report Action)
        const handleCardClick = (e: React.MouseEvent) => {
            // If it's a city, let the link handle it.
            if (type === 'city') return;

            // For territory (addresses):
            e.preventDefault(); // Stop default navigation (if any)
            e.stopPropagation();
            setActiveDropdownId(item.id);
        };

        const handleHistoryClick = (e: React.MouseEvent, itemId: string) => {
            e.stopPropagation();
            if (!user) {
                setLoginRequestMessage("Para visualizar o histórico de visitas deste endereço, você precisa estar logado.");
                setShowLoginRequest(true);
                setActiveDropdownId(null);
                return;
            }
            setSelectedAddressForHistory(itemId);
            setActiveDropdownId(null);
        };

        // Conditionally render wrapper: Link for City, Div for Territory (Address)
        const Wrapper = type === 'city' ? Link : 'div';
        // Add 'block' to ensure it takes width, but for Territory acts as div
        const wrapperProps = type === 'city' ? { href, className: 'block group' } : { className: 'block group cursor-pointer', onClick: handleCardClick };

        return (
            <Wrapper key={item.id} {...(wrapperProps as any)}>
                {/* Main Card Container - Matching Address List padding and styles */}
                <div className={`bg-surface rounded-md p-3 sm:p-4 border border-surface-border shadow-sm hover:shadow-md transition-all relative 
                    ${item.isActive === false && !item.isStudent ? (item.visitStatus === 'doNotVisit' ? 'opacity-60' : 'opacity-60 grayscale') : ''}
                    ${activeDropdownId === item.id ? 'relative z-20 ring-1 ring-primary-100 dark:ring-primary-900' : ''}
                    ${item.visitStatus && item.visitStatus !== 'none'
                        ? item.visitStatus === 'contacted' || item.visitStatus === 'contested' ? 'bg-green-50/30 dark:bg-green-900/10'
                            : item.visitStatus === 'partial' ? 'bg-yellow-50/30 dark:bg-yellow-900/10'
                            : item.visitStatus === 'notContacted' ? 'bg-orange-50/30 dark:bg-orange-900/10'
                                : item.visitStatus === 'moved' ? 'bg-blue-50/30 dark:bg-blue-900/10'
                                    : item.visitStatus === 'doNotVisit' ? 'bg-red-50/30 dark:bg-red-900/10'
                                        : ''
                        : ''
                    }
                `}>

                    <div className="flex items-center gap-2.5 sm:gap-3">

                        {/* 1. Icon / Badge Section */}
                        {type === 'city' ? (
                            <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-sm border transition-colors bg-gray-50 dark:bg-gray-800 text-muted group-hover:bg-primary-light/50 dark:group-hover:bg-primary-dark/30 group-hover:text-primary dark:group-hover:text-primary-light">
                                <MapIcon className="w-6 h-6" />
                            </div>
                        ) : (
                            // Address List Logic for Badge
                            (() => {
                                if (item.isStudent) {
                                    return (
                                        <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-sm border bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-900/30 dark:text-teal-300 dark:border-teal-800">
                                            <GraduationCap className="w-5 h-5" />
                                        </div>
                                    );
                                }

                                // 1. Priority: Visit Status Badge (if already visited)
                                if (item.visitStatus && item.visitStatus !== 'none') {
                                    let badgeStyles = "bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-800 dark:text-gray-400 dark:border-gray-700";
                                    let StatusIcon = MapPin;

                                    if (item.visitStatus === 'contacted' || item.visitStatus === 'contested') {
                                        badgeStyles = "bg-green-100 text-green-700 border-green-200 dark:bg-green-900/40 dark:text-green-400 dark:border-green-800";
                                        StatusIcon = ThumbsUp;
                                    } else if (item.visitStatus === 'partial') {
                                        badgeStyles = "bg-yellow-100 text-yellow-700 border-yellow-200 dark:bg-yellow-900/40 dark:text-yellow-400 dark:border-yellow-800";
                                        StatusIcon = AlertTriangle;
                                    } else if (item.visitStatus === 'notContacted') {
                                        badgeStyles = "bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-900/40 dark:text-orange-400 dark:border-orange-800";
                                        StatusIcon = ThumbsDown;
                                    } else if (item.visitStatus === 'moved') {
                                        badgeStyles = "bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-900/40 dark:text-blue-400 dark:border-blue-800";
                                        StatusIcon = Home;
                                    } else if (item.visitStatus === 'doNotVisit') {
                                        badgeStyles = "bg-red-100 text-red-700 border-red-200 dark:bg-red-900/40 dark:text-red-400 dark:border-red-800";
                                        StatusIcon = Hand;
                                    }

                                    return (
                                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-sm border transition-colors ${badgeStyles}`}>
                                            <StatusIcon className={`w-5 h-5 ${item.visitStatus === 'contacted' || item.visitStatus === 'contested' ? 'fill-current' : ''}`} />
                                        </div>
                                    );
                                }

                                // 2. Gender Mode (Sign Language / Foreign)
                                if (!isTraditional && item.gender) {
                                    let badgeStyles = "bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-800 dark:text-gray-400 dark:border-gray-700";
                                    if (item.gender === 'HOMEM') {
                                        badgeStyles = "bg-blue-100 text-blue-600 border-blue-200 dark:bg-blue-900/30 dark:text-blue-400 dark:border-blue-800";
                                    } else if (item.gender === 'MULHER') {
                                        badgeStyles = "bg-pink-100 text-pink-600 border-pink-200 dark:bg-pink-900/30 dark:text-pink-400 dark:border-pink-800";
                                    } else if (item.gender === 'CASAL') {
                                        badgeStyles = "bg-purple-100 text-purple-600 border-purple-200 dark:bg-purple-900/30 dark:text-purple-400 dark:border-purple-800";
                                    }

                                    return (
                                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-sm border transition-colors ${badgeStyles}`}>
                                            {item.gender === 'CASAL' ? (
                                                <div className="flex -space-x-1.5">
                                                    <User className="w-4 h-4 fill-current" />
                                                    <User className="w-4 h-4 fill-current" />
                                                </div>
                                            ) : (
                                                <User className="w-5 h-5 fill-current" />
                                            )}
                                        </div>
                                    );
                                }

                                // Traditional Numeric Badge
                                return (
                                    <div className="w-10 h-10 rounded-xl flex items-center justify-center font-bold text-sm shrink-0 shadow-sm border bg-primary-50 dark:bg-primary-900/10 text-primary-700 dark:text-primary-400 border-surface-border transition-colors">
                                        <span className="text-sm font-bold">{index + 1}</span>
                                    </div>
                                );
                            })()
                        )}

                        {/* 2. Content Section */}
                        <div className="flex-1 min-w-0">
                            {type === 'city' ? (
                                <>
                                    <h3 className="font-bold text-main truncate group-hover:text-primary-dark dark:group-hover:text-primary-light transition-colors">{item.name}</h3>
                                    <p className="text-xs text-muted mt-0.5 group-hover:text-blue-400/80">Ver Endereços</p>
                                </>
                            ) : (
                                <>
                                    <div className="flex items-center gap-2">
                                        <h3 className="font-bold text-main text-base truncate">
                                            {item.street}
                                            {!isTraditional && !item.street?.includes(item.number || '') && item.number !== 'S/N' ? `, ${item.number}` : ''}
                                            {item.complement ? ` - ${item.complement}` : ''}
                                        </h3>
                                        {!user && <Lock className="w-3 h-3 text-muted" />}
                                        {item.isRevisiting && (
                                            <span className="shrink-0 flex items-center gap-1 text-[10px] text-sky-700 dark:text-sky-300">
                                                <Repeat className="w-3 h-3" /> {t('visitReport.revisiting')}
                                            </span>
                                        )}
                                    </div>

                                    <div className={`flex flex-wrap items-center gap-2 mt-1 text-xs text-muted ${item.visitStatus && item.visitStatus !== 'none' ? (item.visitStatus === 'doNotVisit' ? 'opacity-70' : 'grayscale opacity-70') : ''}`}>
                                        {item.visitStatus === 'doNotVisit' && (
                                            <span className="flex items-center gap-1 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 px-1.5 py-0.5 rounded-md font-bold text-[10px] uppercase border border-red-100 dark:border-red-900/30">
                                                <Hand className="w-3 h-3" /> Não visitar
                                            </span>
                                        )}
                                        {item.isStudent && (
                                            <span className="flex items-center gap-1 bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-300 px-1.5 py-0.5 rounded-md font-bold text-[10px] uppercase border border-teal-200 dark:border-teal-800">
                                                <GraduationCap className="w-3 h-3" /> {t('student.badge')}
                                            </span>
                                        )}
                                        {/* Deactivation Date */}
                                        {item.isActive === false && !item.isStudent && item.inactivatedAt && (
                                            <span className="flex items-center gap-1 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 px-1.5 py-0.5 rounded-md font-bold text-[10px] uppercase border border-red-100 dark:border-red-900/30">
                                                <Calendar className="w-3 h-3" /> Desativado em: {new Date(item.inactivatedAt).toLocaleDateString('pt-BR')}
                                            </span>
                                        )}
                                        {!isTraditional && item.gender && (
                                            <span className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md font-bold text-[10px] uppercase ${
                                                item.gender === 'HOMEM' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' :
                                                item.gender === 'MULHER' ? 'bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-400' :
                                                'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400'
                                            }`}>
                                                {item.gender === 'CASAL' ? (
                                                    <div className="flex -space-x-1">
                                                        <User className="w-2.5 h-2.5 fill-current" />
                                                        <User className="w-2.5 h-2.5 fill-current" />
                                                    </div>
                                                ) : (
                                                    <User className="w-3 h-3 fill-current" />
                                                )}
                                                {item.gender === 'HOMEM' ? 'Homem' : item.gender === 'MULHER' ? 'Mulher' : 'Casal'}
                                            </span>
                                        )}

                                        {item.observations && (
                                            <div className="flex items-center gap-1 mt-1 text-xs text-muted w-full">
                                                <FileText className="w-3 h-3 shrink-0" />
                                                <p className="truncate">{item.observations}</p>
                                            </div>
                                        )}
                                    </div>
                                </>
                            )}
                        </div>

                        {/* 3. Actions Section */}
                        {type === 'territory' && (
                            <ActionSheetModal
                                isOpen={activeDropdownId === item.id}
                                onClose={() => setActiveDropdownId(null)}
                                title={item.street || item.name || 'Opções'}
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
                                        label="Ir para"
                                        variant="primary"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            handleOpenMap(item);
                                            setActiveDropdownId(null);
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
                                        setActiveDropdownId(null);
                                        if (user && (cardStatus === 'completed' || territoryReturned)) {
                                            toast.error(RETURNED_CARD_MESSAGE);
                                        } else if (user) {
                                            setSelectedAddressForReport(item);
                                        } else {
                                            setLoginRequestMessage(undefined);
                                            setShowLoginRequest(true);
                                        }
                                    }}
                                />
                                <DropDownItem
                                    size="lg"
                                    icon={HistoryIcon}
                                    label="Ver Histórico"
                                    variant="indigo"
                                    onClick={(e) => handleHistoryClick(e, item.id)}
                                />
                            </ActionSheetModal>
                        )}

                        {/* Arrow for City */}
                        {type === 'city' && (
                            <div className="p-1">
                                <ChevronRight className="w-5 h-5 text-muted group-hover:text-primary dark:group-hover:text-primary-light transition-colors" />
                            </div>
                        )}

                    </div>
                </div>
            </Wrapper>
        );
    };

    return (
        <div className={`bg-background min-h-dvh font-sans text-main flex flex-col ${user ? 'pb-[calc(5.25rem+env(safe-area-inset-bottom))]' : ''}`}>
            {/* Header */}
            <header className="px-2.5 sm:px-5 py-3 bg-surface border-b border-surface-border flex items-center gap-3">
                <button onClick={handleBack} aria-label="Voltar para a lista compartilhada" className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors shrink-0">
                    <ArrowLeft className="w-5 h-5 text-muted hover:text-main" />
                </button>
                <div className="min-w-0 flex-1">
                    <h1 className="font-bold text-base sm:text-lg text-main leading-snug">
                        {title}{cityName ? ` - ${cityName}` : ''}
                    </h1>
                    <span className="block text-[10px] text-muted font-bold uppercase tracking-wider mt-0.5">{subtitle}</span>
                </div>
            </header>

            <main className="w-full max-w-xl mx-auto px-2 sm:px-5 py-3 sm:py-6 space-y-3">
                {items.length === 0 ? (
                    <div className="text-center py-12 opacity-50">
                        <MapIcon className="w-12 h-12 mx-auto mb-3 text-muted" />
                        <p className="text-muted font-medium">Nenhum item encontrado.</p>
                    </div>
                ) : (
                    <div className="space-y-2.5 sm:space-y-3">
                        {activeItems.map((item, idx) => renderItem(item, idx))}

                        {inactiveItems.length > 0 && (
                            <>
                                <button
                                    onClick={() => setIsInactiveExpanded(!isInactiveExpanded)}
                                    className="w-full pt-8 pb-4 flex items-center gap-4 group cursor-pointer focus:outline-none"
                                >
                                    <div className="h-px bg-surface-border flex-1 group-hover:bg-gray-300 transition-colors"></div>
                                    <div className="flex items-center gap-2 text-muted group-hover:text-main transition-colors">
                                        <span className="text-xs font-bold uppercase tracking-widest">Desativados ({inactiveItems.length})</span>
                                        {isInactiveExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                    </div>
                                    <div className="h-px bg-surface-border flex-1 group-hover:bg-gray-300 transition-colors"></div>
                                </button>

                                {isInactiveExpanded && (
                                    <div className="animate-in fade-in slide-in-from-top-2 duration-200 space-y-2.5 sm:space-y-3">
                                        {inactiveItems.map((item, idx) => renderItem(item, activeItems.length + idx))}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                )}
            </main>

            {/* Mapa do território: ocupa o espaço restante e a legenda fica
                grudada no fundo, logo acima da navegação inferior. */}
            {type === 'territory' && items.length > 0 && (
                <section className="flex-1 flex flex-col w-full min-h-[340px] relative border-t border-surface-border mt-2 sm:mt-4">
                    {showMap && mapCenter ? (
                    <MapView
                        center={mapCenter}
                        isTraditional={isTraditional}
                        showVisitStatusIcons={true}
                        referencePoints={referencePoints.map(p => ({
                            id: p.id,
                            lat: p.lat,
                            lng: p.lng,
                            title: p.name,
                            observations: p.observations
                        }))}
                        hideMapLinkIfEmpty={true}
                        items={[
                            ...activeItems.map((a, idx) => ({ item: a, displayIndex: idx + 1 })),
                            ...inactiveItems.map((a, idx) => ({ item: a, displayIndex: activeItems.length + idx + 1 }))
                        ]
                        .filter(x => x.item.isActive !== false || x.item.isStudent || x.item.visitStatus === 'doNotVisit')
                        .map(({ item: a, displayIndex }) => {
                            let streetClean = a.street?.split('-')[0].trim() || '';
                            if (a.number && a.number !== 'S/N') {
                                const numberText = String(a.number).trim();
                                const numberStart = streetClean.lastIndexOf(numberText);
                                const prefix = streetClean.slice(0, numberStart);
                                if (numberStart > 0 && /[\\s,]$/.test(prefix) && numberStart + numberText.length === streetClean.length) {
                                    streetClean = prefix.trim();
                                }
                            }
                            streetClean = streetClean.replace(/,+$/, '').trim();

                            // Map shared-list specific status to MapView status
                            let mapStatus: any = 'AGUARDANDO'; // Default Gray for shared links
                            if (a.isStudent) mapStatus = 'ESTUDANTE';
                            else if (a.visitStatus === 'contacted') mapStatus = 'OCUPADO';
                            else if (a.visitStatus === 'notContacted') mapStatus = 'NAO_CONTATADO';
                            else if (a.visitStatus === 'moved') mapStatus = 'MUDOU';
                            else if (a.visitStatus === 'doNotVisit') mapStatus = 'NAO_VISITAR';
                            else if (a.visitStatus === 'partial') mapStatus = 'PARCIAL';

                            return {
                                id: a.id,
                                lat: a.lat,
                                lng: a.lng,
                                title: a.number && a.number !== 'undefined' ? `${streetClean}, ${a.number}` : streetClean,
                                subtitle: a.complement || '',
                                status: mapStatus,
                                number: a.number,
                                variant: 'numbered' as const,
                                index: displayIndex,
                                residentName: a.residentName, // Pass resident name for display
                                fullAddress: a.number && a.number !== 'undefined' ? `${streetClean}, ${a.number}, Brasil` : `${streetClean}, Brasil`,
                                googleMapsLink: a.googleMapsLink,
                                wazeLink: a.wazeLink,
                                gender: a.gender,
                                lastVisit: a.lastVisitedAt ? (() => {
                                    try {
                                        // Handle FireStore Timestamp (seconds) or String
                                        if (typeof a.lastVisitedAt === 'string') return new Date(a.lastVisitedAt).toLocaleDateString();
                                        // @ts-ignore
                                        if (a.lastVisitedAt.seconds) return new Date(a.lastVisitedAt.seconds * 1000).toLocaleDateString();
                                        return '';
                                    } catch (e) { return ''; }
                                })() : undefined,
                                isDeaf: a.isDeaf,
                                isMinor: a.isMinor,
                                isStudent: a.isStudent,
                                isNeurodivergent: a.isNeurodivergent
                            };
                        })}
                    />
                    ) : (
                        <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-12">
                            <MapIcon className="w-12 h-12 mb-3 text-muted" />
                            <p className="text-main font-bold">Não foi possível localizar esta área no mapa.</p>
                            <p className="text-muted text-sm mt-1">Os endereços continuam na lista acima.</p>
                        </div>
                    )}
                </section>
            )}


            {/* Modals */}
            {selectedAddressForReport && (
                <VisitReportModal
                    address={selectedAddressForReport}
                    onClose={() => setSelectedAddressForReport(null)}
                    onSave={handleSaveVisit}
                    onDelete={handleDeleteVisit}
                    onRemoveStudent={handleRemoveStudent}
                    congregationType={congregationType || undefined}
                    forcedCongregationType={congregationType || undefined}
                    onViewHistory={() => {
                        setSelectedAddressForReport(null);
                        setSelectedAddressForHistory(selectedAddressForReport.id);
                    }}
                />
            )}

            {selectedAddressForHistory && (
                <VisitHistoryModal
                    addressId={selectedAddressForHistory}
                    onClose={() => setSelectedAddressForHistory(null)}
                    isSharedView={true}
                    shareId={shareId || undefined}
                    sharedVisits={visits}
                    congregationType={congregationType}
                />
            )}

            {showLoginRequest && (
                <LoginRequestModal
                    message={loginRequestMessage}
                    onClose={() => {
                        setShowLoginRequest(false);
                        setLoginRequestMessage(undefined);
                    }}
                />
            )}

            {/* Map App Selection Modal */}
            <MapAppSelectModal
                isOpen={!!mapAppSelect?.isOpen}
                onClose={() => setMapAppSelect(null)}
                address={mapAppSelect?.address || {}}
            />

            {/* Bottom Nav for Authenticated Users */}
            {user && <BottomNav />}
        </div>
    );
}

export default function SharedPreviewPage() {
    return (
        <Suspense fallback={<SharePreviewPageSkeleton />}>
            <SharedPreviewContent />
        </Suspense>
    );
}
