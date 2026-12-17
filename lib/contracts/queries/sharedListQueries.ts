// Camada de consulta para mapas compartilhados: a UI não acessa lib/services diretamente.
export {
    getSharedListWithData,
    pickLatestVisitByAddress,
    getLatestTerritoryCycleVisits,
    resolveAddressStatusForLatestCycle,
} from '@/lib/services/shared_lists';
