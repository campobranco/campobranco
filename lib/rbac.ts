// lib/rbac.ts

export interface PermissionDomain {
    view?: boolean;
    create?: boolean;
    edit?: boolean;
    delete?: boolean;
}

export interface UserPermissions {
    maps?: PermissionDomain;
    reports?: { view?: boolean };
    witnessing?: PermissionDomain;
    s13?: PermissionDomain;
    s12?: { manage?: boolean };
    members?: { manage?: boolean; invite?: boolean };
    links?: { create?: boolean };
}

export interface RBACContext {
    role: string | null;
    permissions?: UserPermissions | null;
}

// E-mail master da instalação, o mesmo que o deploy grava nas regras. A referência literal
// permite que o Next a embuta no bundle.
export const isMasterEmail = (email: string | null | undefined): boolean => {
    const master = process.env.NEXT_PUBLIC_MASTER_EMAIL?.trim().toLowerCase();
    return !!master && email?.trim().toLowerCase() === master;
};

// Privilégio efetivo, como no firestore.rules: ADMIN vem só do master; 'ADMIN' gravado não vale
export const resolveRole = (storedRole: string | null | undefined, isMaster: boolean): string => {
    if (isMaster) return 'ADMIN';
    return !storedRole || storedRole === 'ADMIN' ? 'PUBLICADOR' : storedRole;
};

export const getRoleFlags = (role: string | null) => {
    const isAdminRoleGlobal = role === 'ADMIN';
    const isCircuitOverseer = role === 'SC';
    const isElder           = role === 'ANCIAO' || isCircuitOverseer || isAdminRoleGlobal;
    const isServant         = role === 'SERVO'  || isElder;

    return {
        isAdminRoleGlobal,
        isCircuitOverseer,
        isElder,
        isServant,
        isAdmin: isElder,
        canManageMembers: isElder,
        canInviteMembers: isServant,
    };
};

export const checkPermission = (context: RBACContext, perm: string): boolean => {
    const { role, permissions } = context;
    const { isAdminRoleGlobal, isElder, isServant } = getRoleFlags(role);

    const [domain, action] = perm.split('.');
    
    // Privilégios com acesso total
    if (isAdminRoleGlobal || isElder) return true;
    
    // SERVO herda acesso completo aos módulos operacionais e convite de publicadores, mas NÃO à gestão de membros
    if (isServant && (
        domain === 'maps' ||
        domain === 'witnessing' ||
        domain === 's13' ||
        domain === 's12' ||
        domain === 'reports' ||
        domain === 'links' ||
        perm === 'members.invite'
    )) return true;
    
    // Consultar permissão customizada no objeto estruturado
    const domainPerms = permissions?.[domain as keyof UserPermissions];
    if (!domainPerms || typeof domainPerms !== 'object') return false;
    
    return !!(domainPerms as Record<string, boolean | undefined>)[action];
};


export interface CardViewer {
    uid?: string | null;
    role: string | null;
    congregationId: string | null;
    // Congregações do circuito do SC: ele cuida dos cartões delas mesmo fora da do perfil
    circuitCongregationIds?: readonly string[] | null;
}

export interface CardState {
    congregationId?: string | null;
    assignedTo?: string | null;
    status?: string | null;
    title?: string | null;
}

// Cuida do cartão: ADMIN; servo ou ancião na congregação dona; o SC nas congregações
// do próprio circuito, tenha entrado ou não. Exclusão: ver canDeleteCard.
export const caresForCard = (viewer: CardViewer, card: CardState): boolean => {
    const { isAdminRoleGlobal, isCircuitOverseer } = getRoleFlags(viewer.role);
    if (isAdminRoleGlobal) return true;
    if (isCircuitOverseer) {
        return !!card.congregationId && !!viewer.circuitCongregationIds?.includes(card.congregationId);
    }
    const isTerritoryServant = viewer.role === 'SERVO' || viewer.role === 'ANCIAO';
    return isTerritoryServant && !!viewer.congregationId && card.congregationId === viewer.congregationId;
};

// Excluir cartão: quem cuida, ou a permissão de mapas na congregação dona. Arquivado é o S-13 e
// ninguém exclui pela tela. Registro Manual segue a regra própria (maps.delete não o alcança).
export const canDeleteCard = (
    viewer: CardViewer & { canEditMaps?: boolean; canDeleteMaps?: boolean },
    card: CardState
): boolean => {
    const isManual = card.title === 'Registro Manual';
    if (card.status === 'archived' && !isManual) return false;
    const byMaps = !!viewer.canEditMaps || (!!viewer.canDeleteMaps && !isManual);
    return caresForCard(viewer, card) ||
        (byMaps && !!viewer.congregationId && card.congregationId === viewer.congregationId);
};

// Cartão fechado: preserva o nome gravado para o S-13 e o histórico
export const isClosedCard = (card: Pick<CardState, 'status'>): boolean =>
    card.status === 'completed' || card.status === 'archived' || card.status === 'expired';

// Remover responsável: só em cartão aberto (não fechado/S-13), por quem cuida ou pelo próprio responsável
export const canRemoveResponsible = (viewer: CardViewer, card: CardState): boolean =>
    !isClosedCard(card) && card.title !== 'Registro Manual' && (
        caresForCard(viewer, card) ||
        (!!viewer.uid && card.assignedTo === viewer.uid && card.status === 'active')
    );

// Arquivado não tem link: está morto (410)
export const canUseCardLink = (card: Pick<CardState, 'status'>): boolean => card.status !== 'archived';

// O menu do cartão só existe se tiver alguma opção
export const hasCardMenuOptions = (
    viewer: CardViewer & { canEditMaps?: boolean; canDeleteMaps?: boolean },
    card: CardState
): boolean => canUseCardLink(card) || canRemoveResponsible(viewer, card) || canDeleteCard(viewer, card);
