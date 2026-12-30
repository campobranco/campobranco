/**
 * Contrato de Mutações da própria conta (a UI não acessa services direto)
 */
export { deleteOwnAccount as deleteOwnAccountMutation, isAccountBeingDeleted } from '@/lib/services/account';
