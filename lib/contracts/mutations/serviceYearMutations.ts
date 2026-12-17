import { closeServiceYear, reopenServiceYear } from '@/lib/services/serviceYearClosure';

// Camada de mutação para fechamento do ano de serviço.
export const closeServiceYearMutation = (...args: Parameters<typeof closeServiceYear>) => closeServiceYear(...args);

export const reopenServiceYearMutation = (...args: Parameters<typeof reopenServiceYear>) => reopenServiceYear(...args);
