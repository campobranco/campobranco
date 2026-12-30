"use client";

import { useState, useEffect } from 'react';
import { 
    Plus, 
    Upload, 
    MoreVertical,
    ExternalLink,
    Copy,
    Share2,
    Download,
    FileSpreadsheet,
    UserMinus,
    History as HistoryIcon,
    Trash2,
    Compass,
    Route
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslation } from '@/app/context/I18nContext';
import { toast } from 'sonner';
import { Capacitor } from '@capacitor/core';
import { getAppBaseUrl } from '@/lib/config';
import CSVImportModal from './CSVImportModal';
import DropDownItem from './DropDownItem';
import ActionSheetModal from './ActionSheetModal';
import { buildGoogleMapsRouteBatches, type RouteStopInput } from '@/lib/map-links';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { exportDataToCSV } from '@/lib/services/export';



interface AddressActionsMenuProps {
    congregationId: string;
    cityId: string;
    territoryId: string;
    onImportSuccess: () => void;
    onCreateClick: () => void;
    canCreateMaps?: boolean;
    canEditMaps?: boolean;
    canDeleteMaps?: boolean;
    canGenerateLinks?: boolean;
    canExportData?: boolean;
    onReferencePointsClick?: () => void;
    /** Endereços na ordem exibida na tela; a rota segue essa ordem. */
    routeAddresses?: readonly RouteStopInput[];
}

export default function AddressActionsMenu({
    congregationId,
    cityId,
    territoryId,
    onImportSuccess,
    onCreateClick,
    canCreateMaps = false,
    canEditMaps = false,
    canDeleteMaps = false,
    canGenerateLinks = false,
    canExportData = false,
    onReferencePointsClick,
    routeAddresses = []
}: AddressActionsMenuProps) {
    const { t } = useTranslation();
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isCSVMenuOpen, setIsCSVMenuOpen] = useState(false);
    const [isShareMenuOpen, setIsShareMenuOpen] = useState(false);
    const [isRouteListOpen, setIsRouteListOpen] = useState(false);
    const router = useRouter();
    const routeBatches = buildGoogleMapsRouteBatches(routeAddresses);

    // Fecha os menus ao clicar fora
    useEffect(() => {
        const handleClickOutside = () => {
            setIsCSVMenuOpen(false);
            setIsShareMenuOpen(false);
        };
        if (isCSVMenuOpen || isShareMenuOpen) {
            window.addEventListener('click', handleClickOutside);
        }
        return () => window.removeEventListener('click', handleClickOutside);
    }, [isCSVMenuOpen, isShareMenuOpen]);

    const handleOpenShareSetup = () => {
        const currentPath = window.location.pathname + window.location.search;
        router.push(`/share-setup?ids=${territoryId}&returnUrl=${encodeURIComponent(currentPath)}`);
    };

    const handleCopyLink = async () => {
        try {
            const baseUrl = getAppBaseUrl(Capacitor.isNativePlatform());
            const shareUrl = `${baseUrl}/s/${territoryId}`;
            await navigator.clipboard.writeText(shareUrl);
            toast.success("Link copiado para a área de transferência!");
            setIsShareMenuOpen(false);
        } catch (err) {
            toast.error("Erro ao copiar link.");
        }
    };

    const handleNativeShare = async () => {
        try {
            const baseUrl = getAppBaseUrl(Capacitor.isNativePlatform());
            const shareUrl = `${baseUrl}/s/${territoryId}`;
            const shareData = {
                title: 'Território Campo Branco',
                text: 'Confira os mapas deste território:',
                url: shareUrl,
            };

            if (navigator.share) {
                await navigator.share(shareData);
            } else {
                handleCopyLink();
            }
        } catch (err) {
            console.error('Erro ao compartilhar:', err);
        }
        setIsShareMenuOpen(false);
    };

    const handleOpenRoute = (url: string) => {
        window.open(url, '_blank');
    };

    const handleCopyRoute = async (url: string) => {
        try {
            await navigator.clipboard.writeText(url);
            toast.success(t('addressActions.routeLinkCopied'));
        } catch {
            toast.error(t('addressActions.routeCopyError'));
        }
    };

    // Um lote: abre direto. Vários: lista os lotes. Nenhum: explica o motivo.
    const handleRouteClick = () => {
        setIsShareMenuOpen(false);
        if (routeBatches.length === 0) {
            toast.info(t('addressActions.routeNoStops'));
        } else if (routeBatches.length === 1) {
            handleOpenRoute(routeBatches[0].url);
        } else {
            setIsRouteListOpen(true);
        }
    };

    const handleExport = async () => {
        setIsCSVMenuOpen(false);
        const toastId = toast.loading("Gerando arquivo de exportação...");
        try {
            const result = await exportDataToCSV(congregationId, cityId, territoryId);
            if (!result.success) {
                throw new Error(result.error || "Erro exportação");
            }
            toast.success("Download iniciado!", { id: toastId });
        } catch (e: any) {
            toast.error("Erro ao gerar exportação: " + e.message, { id: toastId });
        }
    };


    const downloadTemplate = () => {
        const header = "Cidade;UF;Número do Mapa;Descrição;Endereço;Quantidade de residentes;Nome;Link do Maps;Link do Waze;Status;Surdo;Menor de idade;Estudante;Neurodivergente;Gênero;Observações;Resultado da ultima visita;Ordem na listagem";
        const example = "Catanduva;SP;01;Centro;Rua Álamo, 225;1;João Silva;https://maps.google.com/...;https://waze.com/...;true;false;false;false;false;Homem;Exemplo de observação;notContacted;0";
        const csvContent = "\ufeff" + [header, example].join('\n');

        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `template_importacao_campo_branco.csv`;
        link.click();
        toast.info("Template baixado.");
        setIsCSVMenuOpen(false);
    };

    return (
        <div className="flex items-center">
            <button
                onClick={(e) => {
                    e.stopPropagation();
                    setIsShareMenuOpen(!isShareMenuOpen);
                }}
                className="p-2.5 bg-surface border border-surface-border text-main hover:bg-background rounded-xl shadow-sm transition-all flex items-center justify-center"
                title={t('addressActions.shareOptionsTitle')}
                aria-label={t('addressActions.shareOptionsTitle')}
            >
                <MoreVertical className="w-5 h-5" />
            </button>

            <ActionSheetModal
                isOpen={isShareMenuOpen}
                onClose={() => setIsShareMenuOpen(false)}
                title={t('addressActions.shareOptionsTitle')}
            >
                {canCreateMaps && (
                    <DropDownItem
                        size="lg"
                        icon={Plus}
                        label={t('addressActions.newAddressTitle')}
                        variant="success"
                        onClick={() => {
                            setIsShareMenuOpen(false);
                            onCreateClick();
                        }}
                    />
                )}

                {onReferencePointsClick && (
                    <DropDownItem
                        size="lg"
                        icon={Compass}
                        label={t('referencePoints.titleList')}
                        variant="orange"
                        onClick={() => {
                            setIsShareMenuOpen(false);
                            onReferencePointsClick();
                        }}
                    />
                )}

                <DropDownItem
                    size="lg"
                    icon={Route}
                    label={t('addressActions.routeOpen')}
                    variant="primary"
                    onClick={handleRouteClick}
                />
                {routeBatches.length === 1 && (
                    <DropDownItem
                        size="lg"
                        icon={Copy}
                        label={t('addressActions.routeCopy')}
                        variant="primary"
                        onClick={() => {
                            setIsShareMenuOpen(false);
                            handleCopyRoute(routeBatches[0].url);
                        }}
                    />
                )}

                <div className="h-px bg-surface-border my-1" />

                {canGenerateLinks && (
                    <DropDownItem
                        size="lg"
                        icon={Share2}
                        label={t('addressActions.share')}
                        variant="success"
                        onClick={handleOpenShareSetup}
                    />
                )}

                <div className="hidden lg:block space-y-1.5">
                    <div className="h-px bg-surface-border my-1" />

                    {canCreateMaps && (
                        <DropDownItem
                            size="lg"
                            icon={Upload}
                            label={t('addressActions.importCsv')}
                            variant="primary"
                            onClick={() => {
                                setIsImportModalOpen(true);
                                setIsShareMenuOpen(false);
                            }}
                        />
                    )}
                    {canExportData && (
                        <>
                            <DropDownItem
                                size="lg"
                                icon={Download}
                                label={t('addressActions.exportCsv')}
                                variant="indigo"
                                onClick={() => {
                                    setIsShareMenuOpen(false);
                                    handleExport();
                                }}
                            />
                            <DropDownItem
                                size="lg"
                                icon={FileSpreadsheet}
                                label={t('addressActions.templateSheet')}
                                variant="success"
                                onClick={() => {
                                    setIsShareMenuOpen(false);
                                    downloadTemplate();
                                }}
                            />
                        </>
                    )}
                </div>
            </ActionSheetModal>

            <ActionSheetModal
                isOpen={isRouteListOpen}
                onClose={() => setIsRouteListOpen(false)}
                title={t('addressActions.routeOpen')}
            >
                {routeBatches.map((batch, index) => (
                    <div key={batch.from} className="space-y-1.5">
                        <p className="px-4 pt-2 text-xs font-bold uppercase tracking-wider text-muted">
                            {t('addressActions.routeBatchLabel', { number: index + 1, from: batch.from, to: batch.to })}
                        </p>
                        <DropDownItem
                            size="lg"
                            icon={ExternalLink}
                            label={t('addressActions.routeOpen')}
                            variant="primary"
                            onClick={() => handleOpenRoute(batch.url)}
                        />
                        <DropDownItem
                            size="lg"
                            icon={Copy}
                            label={t('addressActions.routeCopy')}
                            variant="neutral"
                            onClick={() => handleCopyRoute(batch.url)}
                        />
                    </div>
                ))}
            </ActionSheetModal>

            <CSVImportModal
                isOpen={isImportModalOpen}
                onClose={() => setIsImportModalOpen(false)}
                congregationId={congregationId}
                cityId={cityId}
                territoryId={territoryId}
                onSuccess={onImportSuccess}
            />
        </div>
    );
}
