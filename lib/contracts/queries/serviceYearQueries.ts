// Camada de consulta para o ano de serviço: a UI não acessa lib/services diretamente.
export { getClosedServiceYear } from '@/lib/services/serviceYearClosure';
export type { ClosedServiceYear, ClosedServiceYearS13Row } from '@/lib/services/serviceYearClosure';
