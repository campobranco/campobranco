"use client";

import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/app/context/AuthContext';
import { db } from '@/lib/firebase';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { addDoc, collection, doc, getDoc, updateDoc } from 'firebase/firestore';
import { deleteSharedListMutation as deleteSharedList } from '@/lib/contracts/mutations/territoryMutations';
import { ChevronLeft, ChevronRight, Plus, Save, X, Edit2, Trash2, User, FileText, Download, Printer, Building2 } from "lucide-react";
import ConfirmationModal from '@/app/components/ConfirmationModal';
import { RegistryTableSkeleton } from '@/app/components/Skeleton';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getServiceYear, getServiceYearLabel, getServiceYearRange } from '@/lib/serviceYearUtils';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { useTranslation } from '@/app/context/I18nContext';

// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { getRegistryData } from '@/lib/services/reports';
import { getClosedServiceYear } from '@/lib/contracts/queries/serviceYearQueries';
import { withoutReleasedOpenCards } from '@/lib/utils/releasedCards';

interface Territory {
    id: string;
    name: string;
    cityId: string;
    cityName?: string;
    manualLastCompletedDate?: Date;
}

interface Assignment {
    id: string; // id da lista compartilhada
    territoryId: string;
    publisherName: string;
    publisherId?: string;
    assignedDate: Date;
    completedDate?: Date;
    isManual?: boolean;
    isArchived?: boolean;
}

interface RegistryRow {
    territory: Territory;
    lastCompletedDate?: Date; // Data de referência (início da folha)
    assignments: Assignment[];
}

const NO_CITY_KEY = '__NO_CITY__';

export default function RegistryPage() {
    const { t } = useTranslation();
    const { user, congregationId, loading, canViewS13, canCreateS13, canEditS13, canDeleteS13 } = useAuth();
    const router = useRouter();

    const [currentServiceYear, setCurrentServiceYear] = useState<number>(getServiceYear());
    const [serviceYearHydrated, setServiceYearHydrated] = useState(false);

    useEffect(() => {
        const saved = sessionStorage.getItem('campo_branco_service_year');
        const parsed = saved ? parseInt(saved, 10) : NaN;
        if (!isNaN(parsed)) {
            setCurrentServiceYear(parsed);
        }
        setServiceYearHydrated(true);
    }, []);

    useEffect(() => {
        if (serviceYearHydrated) {
            sessionStorage.setItem('campo_branco_service_year', String(currentServiceYear));
        }
    }, [currentServiceYear, serviceYearHydrated]);
    const [rows, setRows] = useState<RegistryRow[]>([]);
    const [territories, setTerritories] = useState<Territory[]>([]);
    const [pageLoading, setPageLoading] = useState(true);
    const [isYearClosed, setIsYearClosed] = useState(false);
    const [minServiceYear, setMinServiceYear] = useState<number | null>(null);

    // Estado do modal de edição/criação
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingAssignment, setEditingAssignment] = useState<Partial<Assignment> | null>(null);
    const [selectedTerritoryId, setSelectedTerritoryId] = useState<string | null>(null);
    const [confirmModal, setConfirmModal] = useState<{
        title: string;
        message: string;
        onConfirm: () => void;
        variant: 'danger' | 'info';
    } | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);

    const [selectedCongregationId, setSelectedCongregationId] = useState<string | null>(null);

    // Estado do modal de data legada
    const [isLegacyModalOpen, setIsLegacyModalOpen] = useState(false);
    const [editingLegacy, setEditingLegacy] = useState<{ territoryId: string; name: string; date?: Date } | null>(null);

    useEffect(() => {
        if (!loading && !canViewS13) {
            router.push('/dashboard');
        }
    }, [loading, canViewS13, router]);

    // Inicializa selectedCongregationId
    useEffect(() => {
        if (!loading && congregationId && !selectedCongregationId) {
            setSelectedCongregationId(congregationId);
        }
    }, [congregationId, loading, selectedCongregationId]);



    // Estado das configurações de impressão
    const [isPrintSettingsOpen, setIsPrintSettingsOpen] = useState(false);
    const [printMode, setPrintMode] = useState<'page-break' | 'continuous'>('page-break');
    const [minColumns, setMinColumns] = useState<Record<string, number>>({});
    const COLUMNS_PER_PAGE = 4;
    const [selectedCities, setSelectedCities] = useState<string[]>([]);
    const [availableCities, setAvailableCities] = useState<string[]>([]);

    useEffect(() => {
        if (rows.length > 0) {
            const cities = Array.from(new Set(rows.map(r => (r.territory.cityName || NO_CITY_KEY).trim()))).sort();
            setAvailableCities(cities);
            // Só define cidades selecionadas se ainda não estiverem definidas (evita resetar a seleção em re-renders)
            if (selectedCities.length === 0) {
                setSelectedCities(cities);
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rows]);


    const parseDate = (d: any): Date | undefined => {
        if (!d) return undefined;
        if (d instanceof Date) return isNaN(d.getTime()) ? undefined : d;
        if (typeof d === 'object') {
            // Firestore Timestamp { seconds, nanoseconds }
            if (typeof d.seconds === 'number') {
                return new Date(d.seconds * 1000);
            }
            if (d.toDate && typeof d.toDate === 'function') {
                return d.toDate();
            }
        }
        const date = new Date(d);
        return isNaN(date.getTime()) ? undefined : date;
    };

    const fetchData = useCallback(async () => {
        const targetCongId = selectedCongregationId || congregationId;
        if (!targetCongId) return;

        setPageLoading(true);
        try {
            try {
                const congSnap = await getDoc(doc(db, 'congregations', targetCongId));
                const startDateStr = (congSnap.exists() ? congSnap.data()?.startDate : null) || '2024-09-01';
                if (startDateStr) {
                    const parsedStart = new Date(`${startDateStr}T12:00:00`);
                    if (!isNaN(parsedStart.getTime())) {
                        const minYear = getServiceYear(parsedStart);
                        setMinServiceYear(minYear);
                        if (currentServiceYear < minYear) {
                            setCurrentServiceYear(minYear);
                            return;
                        }
                    }
                } else {
                    setMinServiceYear(null);
                }
            } catch {
                setMinServiceYear(null);
            }

            const closed = await getClosedServiceYear(targetCongId, currentServiceYear);
            if (closed && closed.s13Snapshot) {
                const snapshotRows = closed.s13Snapshot.rows.map((r) => ({
                    territory: { id: r.territoryId, name: r.territoryName, city: r.cityName || NO_CITY_KEY, cityName: r.cityName || NO_CITY_KEY } as any,
                    territoryId: r.territoryId,
                    territoryName: r.territoryName,
                    cityName: r.cityName || NO_CITY_KEY,
                    lastCompletedDate: r.lastCompletedDate ? new Date(r.lastCompletedDate) : undefined,
                    assignments: (r.assignments || []).map((a) => ({
                        id: a.id,
                        territoryId: r.territoryId,
                        publisherName: a.publisherName,
                        assignedDate: new Date(a.assignedDate),
                        completedDate: a.completedDate ? new Date(a.completedDate) : undefined,
                    })),
                }));
                setRows(snapshotRows);
                setIsYearClosed(true);
                return;
            }
            setIsYearClosed(false);

            const { start, end } = getServiceYearRange(currentServiceYear);

            // Busca todos os dados via serviço de cliente
            const resData = await getRegistryData(targetCongId, true);

            if (!resData.success) throw new Error(resData.error || "Erro ao buscar dados do servidor");

            const terrData = resData.territories;
            const cityData = resData.cities;
            const listData = withoutReleasedOpenCards<any>(resData.shared_lists || []);

            const cityMap = new Map<string, string>();
            cityData?.forEach((d: any) => cityMap.set(d.id, d.name));

            const terrs: Territory[] = terrData?.map((d: any) => ({
                id: d.id,
                name: d.name,
                cityId: d.cityId,
                cityName: cityMap.get(d.cityId),
                manualLastCompletedDate: parseDate(d.manualLastCompletedDate)
            })) || [];

            // Ordena por cidade e depois por nome (numérico)
            terrs.sort((a, b) => {
                if (a.cityName !== b.cityName) return (a.cityName || '').localeCompare(b.cityName || '');
                return a.name.localeCompare(b.name, undefined, { numeric: true });
            });

            setTerritories(terrs);

            // Busca nomes reais para os usuários de forma otimizada
            const userIds = Array.from(new Set(listData.map((d: any) => d.assignedTo).filter((id: any) => id)));
            const userNamesMap = new Map<string, string>();

            if (userIds.length > 0) {
                // Como pode haver muitos usuários, buscamos em lotes de 30
                const chunks = [];
                for (let i = 0; i < userIds.length; i += 30) {
                    chunks.push(userIds.slice(i, i + 30));
                }

                try {
                    for (const chunk of chunks) {
                        const { collection, query, where, getDocs, documentId } = await import('firebase/firestore');
                        const userQuery = query(collection(db, 'users'), where(documentId(), 'in', chunk));
                        const userSnap = await getDocs(userQuery);
                        userSnap.docs.forEach(doc => userNamesMap.set(doc.id, doc.data().name));
                    }
                } catch (userErr) {
                    console.warn("Não foi possível resolver nomes na coleção users:", userErr);
                }
            }

            const assignmentsMap: Record<string, Assignment[]> = {};
            const completedDatesMap: Record<string, Date> = {}; // Para a coluna "Última conclusão"

            listData.forEach((data: any) => {
                if (data.type !== 'territory' || !data.items || data.items.length === 0) return;

                // Determina as datas usando parseDate robusto
                const createdDate = parseDate(data.createdAt || data.assignedAt);
                const returnDate = parseDate(data.returnedAt) || ((data.status === 'completed' || data.status === 'archived') ? (createdDate || new Date()) : undefined);

                if (!createdDate) return;

                // Verifica se a designação pertence ao ano de serviço atual
                const inRange = (createdDate >= start && createdDate <= end) || (returnDate && returnDate >= start && returnDate <= end);

                data.items.forEach((tId: string) => {
                    // Calcula "Última conclusão" (automático pelo histórico)
                    if (returnDate && returnDate < start) {
                        const existing = completedDatesMap[tId];
                        if (!existing || returnDate > existing) {
                            completedDatesMap[tId] = returnDate;
                        }
                    }

                    // Trata designações deste ano
                    if (inRange) {
                        if (!assignmentsMap[tId]) assignmentsMap[tId] = [];
                        
                        // Evita que o nome do território (ou variações como "1 - Catiguá") apareça como nome do publicador
                        const terr = terrs.find(t => t.id === tId);
                        const cleanTitle = data.title?.trim() || "";
                        const cleanTerrName = terr?.name?.trim() || "";
                        
                        // Ignora se for o próprio nome do território, ou se for padrão numérico "1 - Catiguá"
                        const isTerrTitle = cleanTitle === cleanTerrName || 
                                          cleanTitle.includes(cleanTerrName) || 
                                          /^\d+\s*-\s*/.test(cleanTitle);
                        
                        assignmentsMap[tId].push({
                            id: data.id,
                            territoryId: tId,
                            publisherName: data.assignedName || userNamesMap.get(data.assignedTo) || (!isTerrTitle && cleanTitle !== 'Registro Manual' ? cleanTitle : ''),
                            publisherId: data.assignedTo,
                            assignedDate: createdDate,
                            completedDate: returnDate,
                            isManual: data.title === 'Registro Manual',
                            isArchived: data.status === 'archived'
                        });
                    }
                });
            });

            // 3. Monta as linhas
            const newRows: RegistryRow[] = terrs.map(t => {
                const assigns = assignmentsMap[t.id] || [];
                // Ordena as designações por data
                assigns.sort((a, b) => a.assignedDate.getTime() - b.assignedDate.getTime());

                // Determina a data final de última conclusão
                // Prioridade: manual > histórico calculado
                const finalLastCompleted = t.manualLastCompletedDate || completedDatesMap[t.id];

                return {
                    territory: t,
                    lastCompletedDate: finalLastCompleted,
                    assignments: assigns
                };
            });

            setRows(newRows);

        } catch (e) {
            console.error(e);
            toast.error(t('reports.registry.loadError'));
        } finally {
            setPageLoading(false);
        }
    }, [selectedCongregationId, congregationId, currentServiceYear, t]);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const handleSaveAssignment = async () => {
        if (!selectedTerritoryId) {
            toast.error(t('reports.registry.territoryRequired'));
            return;
        }
        if (!editingAssignment?.publisherName?.trim()) {
            toast.error(t('reports.registry.publisherRequired'));
            return;
        }
        if (!editingAssignment.assignedDate) {
            toast.error(t('reports.registry.assignedDateRequired'));
            return;
        }

        try {
            const targetCongId = selectedCongregationId || congregationId;
            if (!targetCongId) throw new Error(t('reports.registry.congregationMissing'));

            const assignedDateIso = new Date(editingAssignment.assignedDate).toISOString();
            const payload: any = {
                type: 'territory',
                items: [selectedTerritoryId],
                congregationId: targetCongId,
                assignedName: editingAssignment.publisherName,
                assignedTo: editingAssignment.publisherId || null,
                createdAt: assignedDateIso,
                assignedAt: assignedDateIso,
                updatedAt: new Date().toISOString(),
                status: editingAssignment.completedDate ? 'completed' : 'active',
                title: 'Registro Manual' // marcador de metadados
            };

            if (editingAssignment.completedDate) {
                payload.returnedAt = new Date(editingAssignment.completedDate).toISOString();
                payload.expiresAt = new Date(editingAssignment.completedDate.getTime() + 86400000).toISOString(); // +1 dia para garantir
            } else {
                // Se estiver ativo, define 30 dias como padrão
                const exp = new Date(editingAssignment.assignedDate);
                exp.setDate(exp.getDate() + 30);
                payload.expiresAt = exp.toISOString();
            }

            if (editingAssignment.id) {
                // Atualiza registro existente
                const listRef = doc(db, 'shared_lists', editingAssignment.id);
                await updateDoc(listRef, payload);
            } else {
                await addDoc(collection(db, 'shared_lists'), payload);
            }

            setIsModalOpen(false);
            setEditingAssignment(null);
            fetchData();
            toast.success(editingAssignment.id ? t('reports.registry.recordUpdated') : t('reports.registry.recordSaved'));

        } catch (e: any) {
            console.error("Save Assignment Error:", e);
            const msg = e.message || (typeof e === 'string' ? e : JSON.stringify(e));
            toast.error(t('reports.registry.saveError', { msg }));
        }
    };

    const handleSaveLegacyDate = async () => {
        if (!editingLegacy || !editingLegacy.territoryId) return;

        try {
            const updatePayload = {
                manualLastCompletedDate: editingLegacy.date ? editingLegacy.date.toISOString() : null
            };

            const territoryRef = doc(db, "territories", editingLegacy.territoryId);
            await updateDoc(territoryRef, updatePayload);

            setIsLegacyModalOpen(false);
            setEditingLegacy(null);
            fetchData();
        } catch (e) {
            console.error(e);
            toast.error(t('reports.registry.legacySaveError'));
        }
    };

    const handleDeleteAssignment = async (id: string) => {
        setConfirmModal({
            title: t('reports.registry.deleteTitle'),
            message: t('reports.registry.deleteMessage'),
            variant: 'danger',
            onConfirm: async () => {
                setIsDeleting(true);
                try {
                    const res = await deleteSharedList(id);
                    if (!res.success) {
                        throw new Error(res.error || t('reports.registry.deleteError'));
                    }

                    toast.success(t('reports.registry.recordRemoved'));
                    fetchData();

                } catch (e: any) {
                    console.error(e);
                    toast.error(t('reports.registry.deleteError'));
                } finally {
                    setIsDeleting(false);
                    setConfirmModal(null);
                }
            }
        });
    };

    const formatDate = (date?: Date) => {
        if (!date || isNaN(date.getTime())) return '';
        return format(date, 'dd/MM/yyyy');
    };

    const formatDateInput = (date?: Date) => {
        if (!date || isNaN(date.getTime())) return '';
        return format(date, 'yyyy-MM-dd');
    };

    const handlePrintSingleCity = (city: string) => {
        const previousSelection = [...selectedCities];
        const previousTitle = document.title;

        // 1. Isola a cidade
        setSelectedCities([city]);

        // 2. Atualiza o título para o nome do arquivo
        const yearLabel = getServiceYearLabel(currentServiceYear).replace('/', '-');
        const cityDisplay = city === NO_CITY_KEY ? t('reports.registry.noCity') : city;
        document.title = `S-13_T [${yearLabel} - ${cityDisplay}]`;

        // 3. Aguarda e imprime
        setTimeout(() => {
            window.print();

            // 4. Restaura
            // Restaura logo após abrir/fechar o diálogo de impressão
            setTimeout(() => {
                setSelectedCities(previousSelection);
                document.title = previousTitle;
            }, 500);
        }, 100);
    };

    return (
        <div className="min-h-screen bg-background dark:bg-gray-950 text-main pb-10 print:bg-white print:text-black print:min-h-0">
            {/* Cabeçalho */}
            <header className="bg-surface dark:bg-gray-900 border-b border-surface-border dark:border-gray-800 sticky top-0 z-20 px-3 sm:px-6 py-3 sm:py-4 flex flex-wrap items-center justify-between gap-2 sm:gap-4 no-print">
                <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
                    <button onClick={() => router.back()} className="p-1.5 sm:p-2 hover:bg-surface-highlight dark:hover:bg-gray-800 rounded-full transition-colors">
                        <ChevronLeft className="w-5 h-5 text-muted" />
                    </button>
                    <h1 className="text-sm sm:text-xl font-bold text-main truncate max-w-[140px] xs:max-w-[180px] sm:max-w-none">
                        {t('reports.registry.headerTitle')}
                    </h1>
                </div>

                <div className="flex items-center gap-2 sm:gap-4 shrink-0">
                    <div className="flex items-center gap-1 bg-gray-100 dark:bg-gray-900 rounded-lg p-0.5 sm:p-1 border border-transparent dark:border-gray-800">
                        <button
                            onClick={() => setCurrentServiceYear(prev => prev - 1)}
                            disabled={minServiceYear !== null && currentServiceYear <= minServiceYear}
                            className="p-1 hover:bg-white dark:hover:bg-gray-800 rounded-md shadow-sm transition-all text-main disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                            <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        </button>
                        <span className="text-xs sm:text-sm font-bold min-w-[75px] sm:min-w-[100px] text-center text-main">
                            {getServiceYearLabel(currentServiceYear)}
                        </span>
                        <button
                            onClick={() => setCurrentServiceYear(prev => Math.min(getServiceYear(), prev + 1))}
                            disabled={currentServiceYear >= getServiceYear()}
                            className="p-1 hover:bg-white dark:hover:bg-gray-800 rounded-md shadow-sm transition-all text-main disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                            <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        </button>
                    </div>

                    <button
                        onClick={() => setIsPrintSettingsOpen(true)}
                        className="bg-primary hover:bg-primary-dark text-white font-bold py-1.5 px-2.5 sm:py-2 sm:px-4 rounded-lg flex items-center gap-1.5 transition-colors shadow-sm text-xs sm:text-sm"
                    >
                        <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        <span className="hidden xs:inline">{t('reports.registry.print')}</span>
                    </button>
                </div>
            </header>



            <main className="max-w-[1200px] mx-auto p-3 sm:p-8 overflow-x-auto print-container">
                <div className="text-center mb-6 hidden print:block">
                    {/* Só exibe este cabeçalho global se NÃO estiver imprimindo (ou via CSS abaixo) */}
                </div>
                {/* Cabeçalho em tela (oculto na impressão) */}
                <div className="text-center mb-6 print:hidden">
                    <h1 className="text-xl font-bold uppercase mb-1 font-sans text-main">{t('reports.registry.formTitle')}</h1>
                    <div className="flex items-center justify-center gap-2 font-bold font-sans text-sm text-main">
                        <span>{t('reports.registry.serviceYearLabel')}</span>
                        <span className="border border-current px-2 py-0.5 min-w-[100px] rounded dark:border-gray-700">{getServiceYearLabel(currentServiceYear)}</span>
                    </div>
                </div>

                {pageLoading ? (
                    <RegistryTableSkeleton />
                ) : (
                    <div className="flex flex-col gap-8 print:block">
                        {/* Verifica se existem linhas para exibir; se não houver, mostra um estado vazio amigável */}
                        {rows.length === 0 ? (
                            <div className="text-center py-20 bg-surface dark:bg-gray-900 border border-surface-border dark:border-gray-800 rounded-2xl shadow-sm animate-in fade-in slide-in-from-bottom-4 duration-500">
                                <div className="bg-gray-100 dark:bg-gray-800 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 border border-transparent dark:border-gray-700">
                                    <Building2 className="w-8 h-8 text-muted" />
                                </div>
                                <h3 className="text-lg font-bold text-main mb-1">{t('reports.registry.emptyTitle')}</h3>
                                <p className="text-muted max-w-xs mx-auto text-sm leading-relaxed">
                                    {t('reports.registry.emptyDesc')}
                                </p>
                            </div>
                        ) : (
                            <>
                                {/* Loop de cidades filtradas */}
                                {availableCities
                                    .filter(city => selectedCities.includes(city))
                                    .map((city, cityIndex) => {
                                        const cityRows = rows.filter(r => (r.territory.cityName || NO_CITY_KEY).trim() === city);
                                        const cityDisplay = city === NO_CITY_KEY ? t('reports.registry.noCity') : city;

                                        // Determina quantas páginas são necessárias para esta cidade (designações por página baseado em columnsPerPage)
                                        const currentMinColumns = minColumns[city] || 4;
                                        const maxAssignments = Math.max(...cityRows.map(r => r.assignments.length), currentMinColumns);
                                        const totalPages = Math.ceil(maxAssignments / COLUMNS_PER_PAGE) || 1;

                                        return Array.from({ length: totalPages }).map((_, pageIndex) => {
                                            const isFirstCity = cityIndex === 0;
                                            const isFirstPageOfCity = pageIndex === 0;
                                            const isLastPageOfCity = pageIndex === totalPages - 1;

                                            const isPageBreakMode = printMode === 'page-break';
                                            const isStrictFirst = isFirstCity && isFirstPageOfCity;
                                            const shouldBreak = isPageBreakMode && (!isStrictFirst);

                                            const showMainHeader = isStrictFirst || shouldBreak;
                                            const showTableHeaders = isPageBreakMode || pageIndex === 0;
                                            const showFooter = isPageBreakMode || (cityIndex === availableCities.length - 1 && isLastPageOfCity);
                                            const showCityName = selectedCities.length > 1;

                                            const startIndex = pageIndex * COLUMNS_PER_PAGE;

                                            return (
                                                <div key={`${city}-${pageIndex}`} className={`flex flex-col break-inside-avoid ${shouldBreak ? 'print:break-before-page' : ''} ${!isStrictFirst && !shouldBreak ? 'mt-8 print:mt-8' : ''}`}>

                                                    {/* Cabeçalho global somente na impressão */}
                                                    {showMainHeader && (
                                                        <div className={`mb-2 hidden print:block ${isStrictFirst || isPageBreakMode ? 'pt-2' : 'pt-8 border-t border-black mt-8'}`}>
                                                            <h1 className="text-center text-[18px] font-bold uppercase mb-6 font-sans text-black tracking-wide">{t('reports.registry.formTitle')}</h1>
                                                            <div className="font-bold font-sans text-[14px] text-black text-left pl-0.5 mb-1">
                                                                {t('reports.registry.serviceYearLabel')} <span className="border-b border-black min-w-[150px] inline-block pl-2">{getServiceYearLabel(currentServiceYear)}</span>
                                                            </div>
                                                        </div>
                                                    )}

                                                    <div className={`border border-black bg-white dark:bg-transparent shadow-sm print:shadow-none min-w-[700px] print:min-w-full print:border-black print:bg-white ${!showMainHeader && !isPageBreakMode && isFirstPageOfCity ? 'border-t-0' : ''}`}>
                                                        {/* Cabeçalhos das colunas */}
                                                        {showTableHeaders && (
                                                            <div className="flex border-b border-black bg-gray-200 dark:bg-gray-900 print:bg-gray-200 font-bold text-[9px] text-center tracking-tight font-sans text-black dark:text-gray-300 print:text-black print:border-black">
                                                                <div className="w-[50px] border-r border-black print:border-black flex items-center justify-center p-1 flex-col leading-tight">
                                                                    <span>{t('reports.registry.terrCol')}</span>
                                                                    <span>{t('reports.registry.noCol')}</span>
                                                                </div>
                                                                <div className="w-[80px] border-r border-black print:border-black flex items-center justify-center p-1 leading-tight">
                                                                    {t('reports.registry.lastDateCompleted')}
                                                                </div>

                                                                {Array.from({ length: 4 }).map((_, i) => (
                                                                    <div key={i} className="flex-1 flex flex-col border-r border-black print:border-black last:border-r-0">
                                                                        <div className="h-6 flex items-center justify-center border-b border-black print:border-black w-full text-black dark:text-gray-300 print:text-black bg-gray-200 dark:bg-gray-900 print:bg-gray-200">
                                                                            {t('reports.registry.assignedTo')}
                                                                        </div>
                                                                        <div className="flex flex-1 h-8">
                                                                            <div className="w-1/2 p-1 border-r border-black print:border-black flex items-center justify-center leading-tight text-black dark:text-gray-300 print:text-black bg-gray-200 dark:bg-gray-900 print:bg-gray-200 text-[8px]">
                                                                                {t('reports.registry.dateAssigned')}
                                                                            </div>
                                                                            <div className="w-1/2 p-1 flex items-center justify-center leading-tight text-black dark:text-gray-300 print:text-black bg-gray-200 dark:bg-gray-900 print:bg-gray-200 text-[8px]">
                                                                                {t('reports.registry.dateCompleted')}
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                ))}
                                                                {/* Espaçador para alinhar o botão de ação à direita */}
                                                                <div className="w-8 bg-transparent no-print"></div>
                                                            </div>
                                                        )}

                                                        {/* Linha do nome da cidade */}
                                                        {showCityName && (
                                                            <div className={`bg-gray-100 dark:bg-gray-800 print:bg-gray-100 border-b border-black print:border-black p-1 font-bold text-xs text-center tracking-wide text-black dark:text-gray-200 print:text-black relative group/header ${showTableHeaders ? 'border-t-black print:border-t-black' : ''}`}>
                                                                {cityDisplay} {totalPages > 1 && t('reports.registry.partLabel', { part: pageIndex + 1 })}

                                                                {/* Botão de impressão individual - apenas na primeira página para indicar impressão do grupo */}
                                                                {pageIndex === 0 && (
                                                                    <button
                                                                        onClick={(e) => { e.stopPropagation(); handlePrintSingleCity(city); }}
                                                                        className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded hover:bg-white/50 text-gray-500 hover:text-black dark:text-gray-400 dark:hover:text-white transition-colors no-print"
                                                                        title={t('reports.registry.printCityTitle', { city: cityDisplay })}
                                                                    >
                                                                        <Printer className="w-3.5 h-3.5" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        )}

                                                        {/* Linhas */}
                                                        {cityRows.map((row) => {
                                                            let referenceDate = row.lastCompletedDate;

                                                            if (pageIndex > 0) {
                                                                const prevBatchLastAssign = row.assignments[startIndex - 1];
                                                                if (prevBatchLastAssign?.completedDate) {
                                                                    referenceDate = prevBatchLastAssign.completedDate;
                                                                } else {
                                                                    referenceDate = undefined;
                                                                }
                                                            }

                                                            return (
                                                                <div key={row.territory.id} className="flex border-b border-black print:border-black text-xs h-[40px] hover:bg-yellow-50/30 dark:hover:bg-white/5 transition-colors group/row font-sans page-break-inside-avoid text-black dark:text-gray-200 print:text-black print:bg-white">
                                                                    {/* Nome do território */}
                                                                    <div className="w-[50px] border-r border-black print:border-black flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-900 print:bg-white p-1 font-bold text-sm text-black dark:text-gray-100 print:text-black">
                                                                        {row.territory.name}
                                                                    </div>

                                                                    {/* Última conclusão (clicável) */}
                                                                    <div
                                                                        onClick={() => {
                                                                            if (pageIndex === 0 && canEditS13) {
                                                                                setEditingLegacy({
                                                                                    territoryId: row.territory.id,
                                                                                    name: row.territory.name,
                                                                                    date: row.lastCompletedDate
                                                                                });
                                                                                setIsLegacyModalOpen(true);
                                                                            }
                                                                        }}
                                                                        className={`w-[80px] border-r border-black print:border-black flex items-center justify-center text-center p-1 font-medium bg-white dark:bg-transparent print:bg-white ${pageIndex === 0 && canEditS13 ? 'cursor-pointer hover:bg-primary-light/50 dark:hover:bg-blue-900/20 group/legacy-cell' : ''} transition-colors relative text-[10px] text-black dark:text-gray-200 print:text-black`}
                                                                    >
                                                                        {formatDate(referenceDate)}
                                                                        {pageIndex === 0 && canEditS13 && <Edit2 className="w-3 h-3 absolute top-1 right-1 opacity-0 group-hover/legacy-cell:opacity-50 text-primary-light/500 no-print" />}
                                                                    </div>

                                                                    {/* Designações (campos) */}
                                                                    {Array.from({ length: 4 }).map((_, i) => {
                                                                        const assign = row.assignments[startIndex + i];
                                                                        return (
                                                                            <div key={i} className="flex-1 border-r border-black print:border-black last:border-r-0 relative group/cell flex flex-col print:bg-white">
                                                                                {assign ? (
                                                                                    <>
                                                                                        <div className="h-[20px] flex items-center justify-center border-b border-black print:border-black px-1 text-center relative bg-white dark:bg-transparent print:bg-white overflow-hidden">
                                                                                            <span className="font-semibold text-black dark:text-gray-200 print:text-black line-clamp-1 text-[10px] leading-none w-full">
                                                                                                {assign.publisherName}
                                                                                            </span>
                                                                                            {/* Camada de ações */}
                                                                                            {(canEditS13 || canDeleteS13) && (
                                                                                                <div className="absolute right-1 top-[1px] hidden group-hover/cell:flex gap-1 no-print bg-white dark:bg-gray-800 shadow-sm border border-gray-100 dark:border-gray-700 p-0.5 rounded-md z-10">
                                                                                                    {canEditS13 && (
                                                                                                        <button onClick={() => { setSelectedTerritoryId(row.territory.id); setEditingAssignment(assign); setIsModalOpen(true); }} className="text-primary hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 p-0.5 rounded"><Edit2 className="w-3 h-3" /></button>
                                                                                                    )}
                                                                                                    {canDeleteS13 && (assign.isManual || !assign.isArchived) && (
                                                                                                        <button onClick={() => handleDeleteAssignment(assign.id)} className="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 p-0.5 rounded"><Trash2 className="w-3 h-3" /></button>
                                                                                                    )}
                                                                                                </div>
                                                                                            )}
                                                                                        </div>
                                                                                        <div className="flex-1 flex min-h-0 print:bg-white">
                                                                                            <div className="w-1/2 border-r border-black print:border-black flex items-center justify-center text-[9px] text-black dark:text-gray-300 print:text-black bg-white dark:bg-transparent print:bg-white">{formatDate(assign.assignedDate)}</div>
                                                                                            <div className="w-1/2 flex items-center justify-center text-[9px] text-black dark:text-gray-300 print:text-black bg-white dark:bg-transparent print:bg-white">{formatDate(assign.completedDate)}</div>
                                                                                        </div>
                                                                                    </>
                                                                                ) : (
                                                                                    <div className="w-full h-full flex flex-col print:bg-white">
                                                                                        <div className="h-[20px] border-b border-black print:border-black w-full relative group/btn-helper bg-white dark:bg-transparent print:bg-white">
                                                                                            {canCreateS13 && (
                                                                                                <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover/cell:opacity-100 cursor-pointer no-print" onClick={() => { setSelectedTerritoryId(row.territory.id); setEditingAssignment({ assignedDate: new Date() }); setIsModalOpen(true); }}><Plus className="w-4 h-4 text-primary-light/500" /></div>
                                                                                            )}
                                                                                        </div>
                                                                                        <div className="flex-1 flex min-h-0 print:bg-white">
                                                                                            <div className="w-1/2 border-r border-black print:border-black h-full bg-white dark:bg-transparent print:bg-white"></div>
                                                                                            <div className="w-1/2 h-full bg-white dark:bg-transparent print:bg-white"></div>
                                                                                        </div>
                                                                                    </div>
                                                                                )}
                                                                            </div>
                                                                        );
                                                                    })}

                                                                    {/* Gatilho para adicionar página (borda direita) - apenas na última página */}
                                                                    {isLastPageOfCity && (canCreateS13 || canEditS13) && (
                                                                        <div
                                                                            className="w-8 hover:w-10 transition-all duration-200 bg-transparent hover:bg-green-50 dark:hover:bg-green-900/30 flex items-center justify-center cursor-pointer no-print group/add-col border-l border-transparent hover:border-green-200 dark:hover:border-green-800 shrink-0"
                                                                            onClick={() => setMinColumns(prev => ({
                                                                                ...prev,
                                                                                [city]: Math.max(prev[city] || 4, maxAssignments) + 4
                                                                            }))}
                                                                            title={t('reports.registry.addPageTitle')}
                                                                        >
                                                                            <Plus className="w-4 h-4 text-green-500 opacity-0 group-hover/add-col:opacity-100 transition-opacity" />
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            );
                                                        })}
                                                    </div>

                                                    {
                                                        showFooter && (
                                                            <div className="mt-1 text-[14px] text-black font-sans hidden print:block text-left leading-tight font-medium">
                                                                {t('reports.registry.footerNote')}
                                                                <br />
                                                                {t('reports.registry.formCode')}
                                                            </div>
                                                        )
                                                    }
                                                </div>
                                            );
                                        });
                                    })}
                            </>
                        )}
                    </div>
                )
                }
            </main>

            {/* Modal de configurações de impressão */}
            {isPrintSettingsOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in no-print">
                    <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-md p-6 shadow-2xl animate-in zoom-in-95">
                        <div className="flex justify-between items-center mb-6">
                            <h2 className="text-lg font-bold text-main">{t('reports.registry.printOptionsTitle')}</h2>
                            <button onClick={() => setIsPrintSettingsOpen(false)} className="text-muted hover:text-main"><X className="w-5 h-5" /></button>
                        </div>

                        <div className="space-y-6">
                            {/* Modo de layout */}
                            <div>
                                <h3 className="text-sm font-bold text-gray-700 dark:text-gray-400 mb-2 uppercase">{t('reports.registry.layoutLabel')}</h3>
                                <div className="grid grid-cols-2 gap-3">
                                    <button
                                        onClick={() => setPrintMode('page-break')}
                                        className={`p-3 rounded-xl border flex flex-col items-center gap-2 transition-colors ${printMode === 'page-break' ? 'border-primary bg-primary-light/50 dark:bg-blue-900/20 text-primary-dark dark:text-blue-400' : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 text-main'}`}
                                    >
                                        <FileText className="w-5 h-5" />
                                        <span className="text-sm font-medium">{t('reports.registry.oneCityPerPage')}</span>
                                    </button>
                                    <button
                                        onClick={() => setPrintMode('continuous')}
                                        className={`p-3 rounded-xl border flex flex-col items-center gap-2 transition-colors ${printMode === 'continuous' ? 'border-primary bg-primary-light/50 dark:bg-blue-900/20 text-primary-dark dark:text-blue-400' : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 text-main'}`}
                                    >
                                        <div className="flex flex-col gap-0.5">
                                            <FileText className="w-4 h-4" />
                                            <FileText className="w-4 h-4 -mt-2 opacity-60" />
                                        </div>
                                        <span className="text-sm font-medium">{t('reports.registry.continuousTable')}</span>
                                    </button>
                                </div>
                            </div>

                            {/* Filtro de cidade */}
                            <div>
                                <div className="flex items-center justify-between mb-2">
                                    <h3 className="text-sm font-bold text-gray-700 dark:text-gray-400 uppercase">{t('reports.registry.citiesLabel')}</h3>
                                    <div className="flex gap-2 text-xs">
                                        <button
                                            onClick={() => setSelectedCities(availableCities)}
                                            className="text-primary dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 font-medium"
                                        >
                                            {t('reports.registry.all')}
                                        </button>
                                        <span className="text-gray-300 dark:text-gray-600">|</span>
                                        <button
                                            onClick={() => setSelectedCities([])}
                                            className="text-primary dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 font-medium"
                                        >
                                            {t('reports.registry.none')}
                                        </button>
                                    </div>
                                </div>
                                <div className="border border-gray-200 dark:border-gray-700 rounded-xl p-3 max-h-[200px] overflow-y-auto space-y-2 bg-gray-50 dark:bg-gray-800 custom-scrollbar">
                                    {availableCities.map(city => (
                                        <label key={city} className="flex items-center gap-3 p-2 bg-white dark:bg-gray-700 rounded-lg border border-transparent hover:border-gray-200 dark:hover:border-gray-600 cursor-pointer shadow-sm text-main">
                                            <input
                                                type="checkbox"
                                                className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-primary focus:ring-primary-light/500 bg-white dark:bg-gray-600"
                                                checked={selectedCities.includes(city)}
                                                onChange={(e) => {
                                                    if (e.target.checked) setSelectedCities(prev => [...prev, city]);
                                                    else setSelectedCities(prev => prev.filter(c => c !== city));
                                                }}
                                            />
                                            <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{city === NO_CITY_KEY ? t('reports.registry.noCity') : city}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>

                            <button
                                onClick={() => {
                                    setIsPrintSettingsOpen(false);

                                    // Define o título dinâmico do documento para o nome do arquivo de impressão
                                    const yearLabel = getServiceYearLabel(currentServiceYear).replace('/', '-');
                                    const displayCities = selectedCities.map(c => c === NO_CITY_KEY ? t('reports.registry.noCity') : c);
                                    let cityLabel = '';

                                    if (displayCities.length === 1) {
                                        cityLabel = displayCities[0];
                                    } else if (displayCities.length <= 3) {
                                        cityLabel = displayCities.join(t('reports.registry.citiesJoinAnd'));
                                    } else {
                                        cityLabel = t('reports.registry.citiesCountLabel', { count: displayCities.length });
                                    }

                                    const originalTitle = document.title;
                                    document.title = `S-13_T [${yearLabel} - ${cityLabel}]`;

                                    // Pequeno atraso para permitir que o modal feche antes de imprimir
                                    setTimeout(() => {
                                        window.print();
                                        // Restaura o título após o diálogo de impressão abrir (o navegador lida de forma assíncrona; para SPA isso é suficiente)
                                        setTimeout(() => { document.title = originalTitle; }, 500);
                                    }, 100);
                                }}
                                className="w-full bg-primary hover:bg-primary-dark text-white font-bold py-3.5 rounded-xl shadow-lg transition-all active:scale-[0.98] flex items-center justify-center gap-2"
                                disabled={selectedCities.length === 0}
                            >
                                <Download className="w-5 h-5" />
                                {t('reports.registry.printCitiesBtn', { count: selectedCities.length })}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de designações */}
            {isModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in no-print">
                    <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-sm p-6 shadow-2xl animate-in zoom-in-95">
                        <div className="flex justify-between items-center mb-6">
                            <h2 className="text-lg font-bold text-main">
                                {editingAssignment?.id ? t('reports.registry.editRecordTitle') : t('reports.registry.newRecordTitle')}
                            </h2>
                            <button onClick={() => setIsModalOpen(false)} className="text-muted hover:text-main"><X className="w-5 h-5" /></button>
                        </div>

                        <div className="space-y-4">
                            <div>
                                <label className="block text-xs font-bold text-gray-500 dark:text-gray-400 uppercase mb-1">{t('reports.registry.publisherLabel')}</label>
                                <div className="relative">
                                    <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
                                    <input
                                        type="text"
                                        className="w-full pl-10 p-3 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 font-medium text-main"
                                        placeholder={t('reports.registry.publisherPlaceholder')}
                                        value={editingAssignment?.publisherName || ''}
                                        onChange={e => setEditingAssignment(prev => ({ ...prev, publisherName: e.target.value }))}
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 dark:text-gray-400 uppercase mb-1">{t('reports.registry.assignedLabel')}</label>
                                    <input
                                        type="date"
                                        className="w-full p-3 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 font-medium text-sm text-main"
                                        value={formatDateInput(editingAssignment?.assignedDate)}
                                        onChange={e => setEditingAssignment(prev => ({
                                            ...prev,
                                            assignedDate: e.target.value ? new Date(e.target.value + 'T12:00:00') : undefined
                                        }))}
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-500 dark:text-gray-400 uppercase mb-1">{t('reports.registry.completedLabel')}</label>
                                    <input
                                        type="date"
                                        className="w-full p-3 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 font-medium text-sm text-main"
                                        value={formatDateInput(editingAssignment?.completedDate)}
                                        onChange={e => setEditingAssignment(prev => ({
                                            ...prev,
                                            completedDate: e.target.value ? new Date(e.target.value + 'T12:00:00') : undefined
                                        }))}
                                    />
                                </div>
                            </div>

                            <button
                                onClick={handleSaveAssignment}
                                className="w-full bg-primary hover:bg-primary-dark text-white font-bold py-3.5 rounded-xl mt-2 flex items-center justify-center gap-2"
                            >
                                <Save className="w-4 h-4" />
                                {t('reports.registry.saveRecordBtn')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de data legada */}
            {isLegacyModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in no-print">
                    <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-sm p-6 shadow-2xl animate-in zoom-in-95">
                        <div className="flex justify-between items-center mb-6">
                            <h2 className="text-lg font-bold text-main">{t('reports.registry.legacyTitle')}</h2>
                            <button onClick={() => setIsLegacyModalOpen(false)} className="text-muted hover:text-main"><X className="w-5 h-5" /></button>
                        </div>

                        <div className="space-y-4">
                            <p className="text-sm text-gray-500 dark:text-gray-400">
                                {t('reports.registry.legacyDesc', { name: editingLegacy?.name || '' })}
                            </p>
                            <div>
                                <label className="block text-xs font-bold text-gray-500 dark:text-gray-400 uppercase mb-1">{t('reports.registry.dateLabel')}</label>
                                <input
                                    type="date"
                                    className="w-full p-3 bg-gray-50 dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 font-medium text-sm text-main"
                                    value={formatDateInput(editingLegacy?.date)}
                                    onChange={e => setEditingLegacy(prev => prev ? ({
                                        ...prev,
                                        date: e.target.value ? new Date(e.target.value + 'T12:00:00') : undefined
                                    }) : null)}
                                />
                            </div>

                            <button
                                onClick={handleSaveLegacyDate}
                                className="w-full bg-primary hover:bg-primary-dark text-white font-bold py-3.5 rounded-xl mt-2 flex items-center justify-center gap-2"
                            >
                                <Save className="w-4 h-4" />
                                {t('reports.registry.saveDateBtn')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de confirmação */}
            <ConfirmationModal
                isOpen={!!confirmModal}
                onClose={() => setConfirmModal(null)}
                onConfirm={confirmModal?.onConfirm || (() => { })}
                title={confirmModal?.title || ''}
                message={confirmModal?.message || ''}
                variant={confirmModal?.variant || 'info'}
                isLoading={isDeleting}
            />

            {/* Estilos de impressão */}
            <style jsx global>{`
                @media print {
                    .no-print { display: none !important; }
                    .print-container { padding: 0 !important; margin: 0 !important; max-width: 100% !important; overflow: visible !important; width: 100% !important; }
                    
                    /* Reset de página e body */
                    body, html { 
                        background-color: white !important; 
                        background: white !important;
                        color: black !important;
                        -webkit-print-color-adjust: exact; 
                        print-color-adjust: exact; 
                    }
                    @page { margin: 10mm; size: portrait; }
                    
                    /* Sobrescrita agressiva do modo escuro */
                    :root, .dark, body, div, span, applet, object, iframe, h1, h2, h3, h4, h5, h6, p, blockquote, pre, a, abbr, acronym, address, big, cite, code, del, dfn, em, img, ins, kbd, q, s, samp, small, strike, strong, sub, sup, tt, var, b, u, i, center, dl, dt, dd, ol, ul, li, fieldset, form, label, legend, table, caption, tbody, tfoot, thead, tr, th, td, article, aside, canvas, details, embed, figure, figcaption, footer, header, hgroup, menu, nav, output, ruby, section, summary, time, mark, audio, video {
                        background-color: transparent !important; /* Permite o branco do body aparecer ou brancos específicos */
                        color: black !important;
                        box-shadow: none !important;
                        text-shadow: none !important;
                    }

                    /* Sobrescritas específicas para containers que precisam de fundo branco */
                    .bg-white, .print\:bg-white {
                        background-color: white !important;
                    }
                    
                    /* Ajuda a garantir que cinzas imprimam como cinza claro (ex.: cabeçalhos) */
                    .print\:bg-gray-200 {
                        background-color: #e5e7eb !important;
                    }
                    .print\:bg-gray-100 {
                        background-color: #f3f4f6 !important;
                    }

                    /* Bordas - direcionamento específico para evitar bug de bordas duplicadas */
                    * {
                        border-color: black !important;
                    }
                    /* Aumenta a largura SOMENTE para classes que definem bordas */
                    .border { border-width: 1.5pt !important; }
                    .border-t { border-top-width: 1.5pt !important; }
                    .border-r { border-right-width: 1.5pt !important; }
                    .border-b { border-bottom-width: 1.5pt !important; }
                    .border-l { border-left-width: 1.5pt !important; }

                    /* Sobrescritas de zero devem ter maior especificidade ou vir depois */
                    .border-0 { border-width: 0 !important; }
                    .border-t-0 { border-top-width: 0 !important; }
                    .border-r-0 { border-right-width: 0 !important; }
                    .border-b-0 { border-bottom-width: 0 !important; }
                    .border-l-0 { border-left-width: 0 !important; }
                    
                    /* Quebras de página */
                    .break-inside-avoid {
                        break-inside: avoid !important;
                        page-break-inside: avoid !important;
                    }
                }
            `}</style>
        </div>
    );
}
