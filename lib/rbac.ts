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

// Papel efetivo, como no firestore.rules: ADMIN vem só do master; 'ADMIN' gravado não vale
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
    
    // Papéis com acesso total
    if (isAdminRoleGlobal || isElder) return true;
    
    // SERVO herda acesso completo aos módulos operacionais e convite de publicadores, mas NÃO à gestão de membros
    if (isServant && (
        domain === 'maps' ||
        domain === 'witnessing' ||
        domain === 's13' ||
        domain === 's12' ||
        domain === 'reports' ||
        perm === 'members.invite'
    )) return true;
    
    // Consultar permissão customizada no objeto estruturado
    const domainPerms = permissions?.[domain as keyof UserPermissions];
    if (!domainPerms || typeof domainPerms !== 'object') return false;
    
    return !!(domainPerms as Record<string, boolean | undefined>)[action];
};

