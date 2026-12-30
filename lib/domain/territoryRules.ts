// lib/domain/territoryRules.ts

export interface ValidationResult {
    valid: boolean;
    code?: string;
    message?: string;
}

export interface TerritoryState {
    id: string;
    status?: string | null;
    assignedTo?: string | null;
    assignedToUsers?: string[];
}

export interface TerritoryDependencies {
    activeAddressesCount: number;
    activeCardsCount?: number;
}

/**
 * Regras de Negócio para Designação de Territórios
 */
export function canAssignTerritory(
    territory: TerritoryState & { assignedToUsers?: string[] }, 
    targetUserId?: string | null
): ValidationResult {
    
    // Cenário: Dados corrompidos (apenas null explícito, undefined é considerado legado/disponível)
    if (territory.status === null) {
        return { valid: false, code: "INVALID_TERRITORY_STATE", message: "Estado do território é nulo." };
    }

    const s = (territory.status || "disponível").toLowerCase();

    // Cenário: Status inválido
    if (s !== "disponível" && s !== "available" && s !== "emprestado" && s !== "assigned" && s !== "livre" && s !== "free") {
        return { valid: false, code: "INVALID_STATUS", message: `Status do território não é reconhecido: ${territory.status}` };
    }

    // Garante que o mesmo usuário não pegue o mesmo território duas vezes
    if (targetUserId) {
        const assignedUsers = territory.assignedToUsers || (territory.assignedTo ? [territory.assignedTo] : []);
        if (assignedUsers.includes(targetUserId)) {
            return { valid: false, code: "ALREADY_ASSIGNED_TO_USER", message: "Você já é o responsável por este território." };
        }
    }

    return { valid: true };
}

/**
 * Regras de Negócio para Devolução de Territórios
 */
export function canReturnTerritory(
    territory: TerritoryState, 
    currentUserRole: string | null, 
    currentUserId: string
): ValidationResult {
    
    if (territory.status === null) {
        return { valid: false, code: "INVALID_TERRITORY_STATE", message: "Estado do território é nulo." };
    }

    const s = (territory.status || "disponível").toLowerCase();

    // Cenário: Devolver algo que não está emprestado (Integridade)
    if (s !== "emprestado" && s !== "assigned") {
        return { valid: false, code: "TERRITORY_NOT_ASSIGNED", message: "O território não está emprestado no momento." };
    }

    // Validação estrita de enums de roles conhecidas no sistema
    const VALID_SYSTEM_ROLES = ['ADMIN', 'ANCIAO', 'SERVO', 'SC', 'PUBLICADOR'] as const;
    if (currentUserRole && !VALID_SYSTEM_ROLES.includes(currentUserRole as any)) {
        throw new Error(`Role inválida para devolução: "${currentUserRole}". Use: ${VALID_SYSTEM_ROLES.join(', ')}`);
    }

    // Cenário: Admin/Ancião/Servo/SC devolvendo território de terceiros
    if (currentUserRole === 'ADMIN' || currentUserRole === 'ANCIAO' || currentUserRole === 'SERVO' || currentUserRole === 'SC') {
        return { valid: true };
    }

    // Cenário: Usuário não é o responsável (suporta assignedTo legado e assignedToUsers atual)
    const isAssigned =
        territory.assignedTo === currentUserId ||
        (Array.isArray(territory.assignedToUsers) && territory.assignedToUsers.includes(currentUserId));
    if (!isAssigned) {
        return { valid: false, code: "UNAUTHORIZED_RETURN", message: "Apenas o responsável atual pode devolver este território." };
    }

    // Cenário: Usuário é o atual responsável
    return { valid: true };
}

/**
 * Regras de Negócio para Exclusão de Territórios
 */
export function canDeleteTerritory(
    territory: TerritoryState, 
    deps: TerritoryDependencies
): ValidationResult {
    
    // Cenário: Bloquear exclusão se existirem dependências
    if (deps.activeAddressesCount > 0) {
        return { 
            valid: false, 
            code: "HAS_DEPENDENCIES", 
            message: `Não é possível excluir este território. Existem ${deps.activeAddressesCount} endereços vinculados. Remova ou transfira os endereços primeiro.` 
        };
    }

    if (deps.activeCardsCount) {
        return {
            valid: false,
            code: "HAS_ACTIVE_CARD",
            message: "Não é possível excluir este território: há um cartão ativo. Exclua o cartão ou aguarde a devolução."
        };
    }

    return { valid: true };
}
