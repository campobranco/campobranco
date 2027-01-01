// app/context/AuthContext.tsx
// Contexto global de autenticação usando Firebase Auth
// Gerencia sessão do usuário, perfil, permissões e configurações de congregação

"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { User, signOut } from "firebase/auth";
import { collection, doc, onSnapshot, getDoc, getDocFromServer, getDocs, query, where } from "firebase/firestore";
import { toast } from "sonner";
import { Capacitor } from "@capacitor/core";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { auth, db } from "@/lib/firebase";
import { UserPermissions, getRoleFlags, checkPermission, isMasterEmail, resolveRole } from "@/lib/rbac";
import { isAccountBeingDeleted } from "@/lib/contracts/mutations/accountMutations";
import { ensureUserProfileMutation, syncGoogleAvatarMutation, updateUserNotificationsMutation } from "@/lib/contracts/mutations/authMutations";
import { logActivityMutation as logActivity } from "@/lib/contracts/mutations/auditMutations";
import { googlePhotoURLFromUser } from "@/lib/avatar";

// Tipagem do contexto de autenticação
interface AuthContextType {
    user: User | null;
    loading: boolean;
    role: string | null;
    congregationId: string | null;
    congregationName: string | null;
    logout: () => Promise<void>;
    profileName: string | null;
    isAdminRoleGlobal: boolean;
    isCircuitOverseer: boolean;
    circuitId: string | null;
    // Congregações do circuito do SC (vazio para os demais): ele cuida dos territórios delas
    circuitCongregationIds: string[];
    isElder: boolean;
    isServant: boolean;
    isAdmin: boolean;
    termType: 'city' | 'neighborhood';
    congregationType: 'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE' | null;
    notificationsEnabled: boolean;
    setNotificationsEnabled: (enabled: boolean) => Promise<void>;
    canManageMembers: boolean;
    canInviteMembers: boolean;
    canGenerateLinks: boolean;
    // Lista de mapas: quem tem permissão de mapas ou de gerar link
    canOpenMaps: boolean;
    // Helper centralizado: 'domain.action' e.g. 'maps.view', 's13.create'
    can: (perm: string) => boolean;
    // Flags computadas (retrocompatibilidade)
    canViewReports: boolean;
    canManageMaps: boolean;
    canCreateMaps: boolean;
    canEditMaps: boolean;
    canDeleteMaps: boolean;
    canCreateWitnessing: boolean;
    canEditWitnessing: boolean;
    canDeleteWitnessing: boolean;
    canViewS13: boolean;
    canCreateS13: boolean;
    canEditS13: boolean;
    canDeleteS13: boolean;
    canManageS12: boolean;
    // null = ainda não comprovado; false = modal de aceite; true = aceite comprovado no perfil
    termsAccepted: boolean | null;
}

// Função pura de resolução da congregação do usuário (Fonte Única da Verdade no Firestore)
export function resolveUserCongregationId(firestoreCongregationId?: string | null): string | null {
    if (!firestoreCongregationId || !firestoreCongregationId.trim()) return null;
    return firestoreCongregationId.trim();
}

// Normaliza permissões do Firestore (flat ou agrupado) para o formato agrupado
function normalizePermissions(raw: any): UserPermissions {
    if (!raw) return {};
    return {
        maps: {
            view:   raw.maps?.view   ?? raw.mapsView   ?? undefined,
            create: raw.maps?.create ?? raw.mapsCreate ?? undefined,
            edit:   raw.maps?.edit   ?? raw.mapsEdit   ?? undefined,
            delete: raw.maps?.delete ?? raw.mapsDelete ?? undefined,
        },
        witnessing: {
            view:   raw.witnessing?.view   ?? raw.witnessingView   ?? undefined,
            create: raw.witnessing?.create ?? raw.witnessingCreate ?? undefined,
            edit:   raw.witnessing?.edit   ?? raw.witnessingEdit   ?? undefined,
            delete: raw.witnessing?.delete ?? raw.witnessingDelete ?? undefined,
        },
        s13: {
            view:   raw.s13?.view   ?? raw.s13View   ?? undefined,
            create: raw.s13?.create ?? raw.s13Create ?? undefined,
            edit:   raw.s13?.edit   ?? raw.s13Edit   ?? undefined,
            delete: raw.s13?.delete ?? raw.s13Delete ?? undefined,
        },
        reports: {
            view: raw.reports?.view ?? raw.reportsView ?? undefined,
        },
        s12: {
            manage: raw.s12?.manage ?? raw.s12Manage ?? undefined,
        },
        members: {
            manage: raw.members?.manage ?? raw.membersManage ?? undefined,
            invite: raw.members?.invite ?? raw.membersInvite ?? undefined,
        },
        links: {
            create: raw.links?.create ?? raw.linksCreate ?? undefined,
        },
    };
}

// Valores padrão do contexto (estado inicial antes de carregar)
const AuthContext = createContext<AuthContextType>({
    user: null,
    loading: true,
    role: null,
    congregationId: null,
    congregationName: null,
    logout: async () => {},
    profileName: null,
    isAdminRoleGlobal: false,
    isCircuitOverseer: false,
    circuitId: null,
    circuitCongregationIds: [],
    isElder: false,
    isServant: false,
    isAdmin: false,
    termType: 'city',
    congregationType: null,
    notificationsEnabled: true,
    setNotificationsEnabled: async () => {},
    canManageMembers: false,
    canInviteMembers: false,
    canGenerateLinks: false,
    canOpenMaps: false,
    can: () => false,
    canViewReports: false,
    canManageMaps: false,
    canCreateMaps: false,
    canEditMaps: false,
    canDeleteMaps: false,
    canCreateWitnessing: false,
    canEditWitnessing: false,
    canDeleteWitnessing: false,
    canViewS13: false,
    canCreateS13: false,
    canEditS13: false,
    canDeleteS13: false,
    canManageS12: false,
    termsAccepted: null,
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);
    const [role, setRole] = useState<string | null>(null);
    const [permissions, setPermissions] = useState<UserPermissions | null>(null);
    const [congregationId, setCongregationId] = useState<string | null>(null);
    const [circuitId, setCircuitId] = useState<string | null>(null);
    const [circuitCongregationIds, setCircuitCongregationIds] = useState<string[]>([]);
    const [congregationName, setCongregationName] = useState<string | null>(null);
    const [profileName, setProfileName] = useState<string | null>(null);
    const [termType, setTermType] = useState<'city' | 'neighborhood'>('city');
    const [congregationType, setCongregationType] = useState<'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE' | null>(null);
    const [notificationsEnabled, setNotificationsEnabledInternal] = useState(true);
    // Amarrado ao uid: a comprovação de um usuário nunca vale para outro
    const [termsCheck, setTermsCheck] = useState<{ uid: string; accepted: boolean } | null>(null);
    // Ref (nao state): guarda anti-repeticao lida no listener; como dep re-assinaria o onSnapshot
    const avatarSyncKeyRef = useRef<string | null>(null);
    const termsAccepted = user && termsCheck?.uid === user.uid ? termsCheck.accepted : null;

    // Timeout de segurança para evitar loading infinito
    useEffect(() => {
        const safetyTimeout = setTimeout(() => setLoading(false), 10000);
        return () => clearTimeout(safetyTimeout);
    }, []);

    // Ouve mudanças de estado de autenticação (token renovação)
    useEffect(() => {
        const { onIdTokenChanged } = require("firebase/auth");
        const unsubscribe = onIdTokenChanged(auth, async (firebaseUser: User | null) => {
            if (firebaseUser) {
                setUser(firebaseUser);

                // Salva o token no cookie para uso nas API routes
                try {
                    const token = await firebaseUser.getIdToken(true);
                    const isSecure = typeof window !== 'undefined' && window.location.protocol === 'https:';
                    document.cookie = `__session=${token}; path=/; max-age=3600; SameSite=Lax${isSecure ? '; Secure' : ''}`;
                } catch (e) {
                    console.warn("[AUTH] Não foi possível salvar o token no cookie:", e);
                }
            } else {
                setUser(null);
                setRole(null);
                setPermissions(null);
                setCongregationId(null);
                setCongregationName(null);
                setCongregationType(null);
                setCircuitId(null);
                setProfileName(null);
                setTermsCheck(null);
                if (typeof document !== 'undefined') {
                    document.cookie = '__session=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax';
                }
                setLoading(false);
            }
        });

        return () => unsubscribe();
    }, []);

    // Intercepta e registra automaticamente todas as falhas globais de permissão (permission-denied)
    useEffect(() => {
        if (typeof window === 'undefined') return;

        const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
            const error = event.reason;
            const errMsg = error?.message || String(error || '');
            const errCode = error?.code || '';

            if (
                errCode === 'permission-denied' ||
                errMsg.toLowerCase().includes('permission-denied') ||
                errMsg.toLowerCase().includes('insufficient permissions') ||
                errMsg.toLowerCase().includes('permissão')
            ) {
                console.warn('[SECURITY] Falha de permissão capturada globalmente:', errMsg);
                logActivity({
                    level: 'WARN',
                    category: 'AUTH',
                    action: 'PERMISSION_DENIED',
                    message: `PERMISSAO_NEGADA: Acesso bloqueado por falta de privilégio`,
                    details: `Mensagem: ${errMsg} | Código: ${errCode || 'N/A'}`
                });
            }
        };

        window.addEventListener('unhandledrejection', handleUnhandledRejection);
        return () => window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    }, []);

    // Ouve mudanças no perfil do usuário no Firestore em TEMPO REAL
    useEffect(() => {
        if (!user) return;

        console.log(`[AUTH] Iniciando listener de perfil: users/${user.uid}`);
        const userRef = doc(db, 'users', user.uid);
        const isMaster = user.emailVerified && isMasterEmail(user.email);

        // Sem comprovação (erro ou demora): cai no modal, sem revogar um aceite já comprovado
        const markUnproven = () => setTermsCheck(prev => prev?.uid === user.uid ? prev : { uid: user.uid, accepted: false });
        // O timeout global só cobre a abertura do app; este cobre um login feito depois
        const termsTimeout = setTimeout(markUnproven, 10000);

        const unsubscribe = onSnapshot(userRef, async (userSnap) => {
            // Mantém a tela carregando enquanto o perfil real não chega do servidor
            let awaitingServer = false;
            try {
                const data = userSnap.exists() ? userSnap.data() : null;
                if (userSnap.exists() && data) {
                    setTermsCheck({ uid: user.uid, accepted: Boolean(data.termsAcceptedAt) });
                    setCircuitId(data.circuitId || null);
                    const assignedRole = resolveRole(data.role, isMaster);
                    console.log(`[AUTH] Perfil carregado -> User: ${user.email} | Role: ${assignedRole} | CongregationId: ${data.congregationId || 'NULL'}`);
                    setRole(assignedRole);
                    setPermissions(normalizePermissions(data.permissions ?? null));
                    
                    const finalCongId = resolveUserCongregationId(data.congregationId);

                    setCongregationId(finalCongId);
                    if (finalCongId && typeof window !== 'undefined') {
                        localStorage.setItem('selectedCongregationId', finalCongId);
                    } else if (!finalCongId && typeof window !== 'undefined') {
                        localStorage.removeItem('selectedCongregationId');
                    }

                    setProfileName(data.name || user.displayName || user.email);
                    // Avatar só da conta Google: sincroniza no perfil para os
                    // outros membros e limpa qualquer foto antiga de upload.
                    const googlePhotoURL = googlePhotoURLFromUser(user);
                    const syncKey = `${user.uid}:${googlePhotoURL || ''}`;
                    if ((data.photoURL || null) !== googlePhotoURL && avatarSyncKeyRef.current !== syncKey) {
                        avatarSyncKeyRef.current = syncKey;
                        void syncGoogleAvatarMutation(user.uid, googlePhotoURL).then(res => {
                            // Falhou (offline/regra): libera a chave para o
                            // próximo snapshot tentar de novo, em vez de
                            // ficar sem avatar até relogar.
                            if (!res.success && avatarSyncKeyRef.current === syncKey) avatarSyncKeyRef.current = null;
                        });
                    }
                    setNotificationsEnabledInternal(data.notificationsEnabled ?? true);
                } else {
                    // Cache sem o documento não prova que ele não existe: confirma no servidor antes de criar
                    if (userSnap.metadata.fromCache) {
                        try {
                            if ((await getDocFromServer(userRef)).exists()) {
                                awaitingServer = true;
                                return;
                            }
                        } catch (serverError) {
                            toast.error("Não foi possível carregar seu perfil. Verifique sua conexão e recarregue a página.");
                            throw serverError;
                        }
                    }
                    // Perfil sumiu porque a própria conta está sendo excluída: não recria
                    if (isAccountBeingDeleted(user.uid)) return;
                    // Perfil novo ainda não aceitou: não depende do próximo snapshot
                    setTermsCheck({ uid: user.uid, accepted: false });
                    console.log(`[AUTH] Documento de perfil não encontrado em users/${user.uid}. Criando com createdAt...`);
                    const res = await ensureUserProfileMutation({
                        uid: user.uid,
                        email: user.email,
                        displayName: user.displayName,
                        photoURL: googlePhotoURLFromUser(user)
                    });

                    if (!res.success) {
                        console.error(`[AUTH] Falha crítica ao criar perfil para ${user.email}:`, res.message);
                        logActivity({
                            level: 'ERROR',
                            category: 'AUTH',
                            action: 'PROFILE_CREATION_FAILED',
                            message: `FALHA_CRIACAO_PERFIL: Erro ao gerar documento users/${user.uid}`,
                            details: `Mensagem: ${res.message || 'Erro desconhecido'}`
                        });
                    }

                    setRole(resolveRole(null, isMaster));
                    setCongregationId(null);
                    if (typeof window !== 'undefined') {
                        localStorage.removeItem('selectedCongregationId');
                    }
                }
            } catch (error) {
                console.error("[AUTH] Erro no listener de perfil:", error);
                markUnproven();
            } finally {
                // Sincronização completa concluída: só libera após o ciclo do React processar
                if (!awaitingServer) setTimeout(() => setLoading(false), 50);
            }
        }, (error) => {
            console.error("[AUTH] Erro fatal no listener de perfil:", error);
            markUnproven();
            setLoading(false);
        });

        return () => {
            clearTimeout(termsTimeout);
            unsubscribe();
        };
    }, [user]);

    // Busca configurações da congregação (tipo de termo, categoria)
    useEffect(() => {
        if (!congregationId) {
            setTermType('city');
            setCongregationName(null);
            setCongregationType(null);
            return;
        }

        let active = true;
        const fetchCong = async () => {
            try {
                const congRef = doc(db, 'congregations', congregationId);
                const congSnap = await getDoc(congRef);
                if (active && congSnap.exists()) {
                    const data = congSnap.data();
                    setTermType(data.termType || 'city');
                    setCongregationName(data.name || null);
                    setCongregationType(data.category || null);
                } else if (active) {
                    setCongregationName(null);
                }
            } catch (err) {
                console.error("[AUTH] Erro ao buscar configurações da congregação:", err);
            }
        };

        fetchCong();
        return () => { active = false; };
    }, [congregationId]);

    // Congregações do circuito do SC, para as telas oferecerem as ações de quem
    // cuida dos territórios fora da congregação do perfil
    useEffect(() => {
        if (role !== 'SC' || !circuitId) {
            setCircuitCongregationIds([]);
            return;
        }
        let active = true;
        getDocs(query(collection(db, 'congregations'), where('circuitCode', '==', circuitId)))
            .then(snap => { if (active) setCircuitCongregationIds(snap.docs.map(d => d.id)); })
            .catch(error => console.error("[AUTH] Erro ao buscar congregações do circuito:", error));
        return () => { active = false; };
    }, [role, circuitId]);

    // --- FLAGS DE PRIVILÉGIO ---
    const roleFlags = getRoleFlags(role);
    const { isAdminRoleGlobal, isCircuitOverseer, isElder, isServant, isAdmin } = roleFlags;

    // --- HELPER CENTRALIZADO DE PERMISSÃO ---
    const can = (perm: string): boolean => {
        return checkPermission({ role, permissions }, perm);
    };

    // --- FLAGS COMPUTADAS (retrocompatibilidade com o restante do código) ---
    const canManageMembers     = roleFlags.canManageMembers || can('members.manage');
    const canInviteMembers     = roleFlags.canInviteMembers || can('members.invite') || can('members.manage');
    const canViewReports       = can('reports.view');
    const canManageMaps        = can('maps.view') || can('maps.create') || can('maps.edit') || can('maps.delete');
    const canCreateMaps        = can('maps.create');
    const canEditMaps          = can('maps.edit');
    const canDeleteMaps        = can('maps.delete');
    const canCreateWitnessing  = can('witnessing.create');
    const canEditWitnessing    = can('witnessing.edit');
    const canDeleteWitnessing  = can('witnessing.delete');
    const canViewS13           = can('s13.view') || can('s13.create') || can('s13.edit') || can('s13.delete');
    const canCreateS13         = can('s13.create');
    const canEditS13           = can('s13.edit');
    const canDeleteS13         = can('s13.delete');
    const canManageS12         = can('s12.manage');
    const canGenerateLinks     = can('links.create');
    const canOpenMaps          = canManageMaps || canGenerateLinks;

    // Realiza logout do Firebase
    const logout = async () => {
        const currentUserEmail = user?.email;
        const currentUid = user?.uid;
        const currentRole = role;

        try {
            await logActivity({
                level: 'INFO',
                category: 'AUTH',
                action: 'USER_LOGOUT',
                message: `USER_LOGOUT: Usuário ${currentUserEmail || 'autenticado'} encerrou a sessão`,
                user: currentUserEmail || undefined,
                userId: currentUid || undefined,
                role: currentRole || undefined,
                congregationId: congregationId || undefined,
                details: `Encerramento de sessão efetuado pelo usuário`
            });
        } catch (e) {
            console.error("Erro ao registrar log de logout:", e);
        }

        if (Capacitor.isNativePlatform()) {
            try {
                await FirebaseAuthentication.signOut();
            } catch (nativeErr) {
                console.error("[AUTH] Erro ao encerrar sessão nativa do Firebase:", nativeErr);
            }
        }

        await signOut(auth);
        setUser(null);
        setRole(null);
        setPermissions(null);
        setCongregationId(null);
        setProfileName(null);
        if (typeof window !== 'undefined') {
            localStorage.removeItem('selectedCongregationId');
        }
        if (typeof document !== 'undefined') {
            const isSecure = window.location.protocol === 'https:';
            document.cookie = `__session=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${isSecure ? '; Secure' : ''}`;
        }
    };

    // Atualiza a preferência de notificações do usuário no Firestore
    const updateNotificationsEnabled = async (enabled: boolean) => {
        if (!user) return;
        try {
            const res = await updateUserNotificationsMutation({ uid: user.uid, enabled });
            if (!res.success) throw new Error(res.message);
            setNotificationsEnabledInternal(enabled);
        } catch (error) {
            console.error("[AUTH] Erro ao atualizar notificações:", error);
            throw error;
        }
    };

    return (
        <AuthContext.Provider value={{
            user,
            loading,
            role,
            congregationId,
            congregationName,
            profileName,
            logout,
            isAdminRoleGlobal,
            isCircuitOverseer,
            circuitId,
            circuitCongregationIds,
            isElder,
            isServant,
            isAdmin,
            termType,
            congregationType,
            notificationsEnabled,
            setNotificationsEnabled: updateNotificationsEnabled,
            canManageMembers,
            canInviteMembers,
            canGenerateLinks,
            canOpenMaps,
            can,
            canViewReports,
            canManageMaps,
            canCreateMaps,
            canEditMaps,
            canDeleteMaps,
            canCreateWitnessing,
            canEditWitnessing,
            canDeleteWitnessing,
            canViewS13,
            canCreateS13,
            canEditS13,
            canDeleteS13,
            canManageS12,
            termsAccepted,
        }}>
            {children}
        </AuthContext.Provider>
    );
}

export const useAuth = () => useContext(AuthContext);
