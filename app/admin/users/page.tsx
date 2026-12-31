"use client";

import { useEffect, useState } from 'react';
import { useAuth } from '@/app/context/AuthContext';
import { useTranslation } from '@/app/context/I18nContext';
import { db } from '@/lib/firebase';
import {
    collection,
    query,
    where,
    getDocs,
    orderBy,
    doc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    setDoc,
    serverTimestamp,
    limit,
    startAfter,
    documentId,
    QueryDocumentSnapshot,
    onSnapshot
} from 'firebase/firestore';
import { useRouter } from 'next/navigation';
import { ListPageSkeleton, Skeleton } from '@/app/components/Skeleton';
import {
    User,
    Loader2,
    Search,
    Building2,
    Mail,
    MoreVertical,
    ChevronLeft,
    Trash2,
    X,
    Pencil,
    Users,
    CheckCircle2,
    Globe,
    UserPlus2,
    AlertCircle
} from 'lucide-react';
import Link from 'next/link';
import BottomNav from '@/app/components/BottomNav';
import ConfirmationModal from '@/app/components/ConfirmationModal';
import { toast } from 'sonner';
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
import { updateUser, deleteUser, resolveRoleForScope } from '@/lib/services/admin';
import DropDownItem from '@/app/components/DropDownItem';
import ActionSheetModal from '@/app/components/ActionSheetModal';
import { isMasterEmail, resolveRole } from '@/lib/rbac';
import { fetchCircuitMembers } from '@/lib/utils/circuitMembers';



interface UserProfile {
    id: string;
    email: string;
    role: string;
    roles?: string[];
    name?: string;
    provider?: string;
    congregationId?: string | null;
    circuitId?: string | null;
    circuitCode?: string | null;
}

interface Congregation {
    id: string;
    name: string;
    circuitCode?: string | null;
    circuitId?: string | null;
    circuit?: string | null;
}

interface CircuitOption {
    id: string;
    code: string;
    region?: string | null;
}

// O cadastro de congregação grava `circuitCode`. `circuitId` e `circuit` são campos antigos,
// mantidos até confirmar que nenhuma congregação em produção depende deles.
const getCongCircuit = (cong?: Congregation) => cong?.circuitCode || cong?.circuitId || cong?.circuit || '';

// SC: o circuito fica em `circuitId`. Demais: vem da congregação ou, sem vínculo, de `circuitCode`.
const getUserCircuit = (u: UserProfile, congs: Congregation[]) => {
    if (u.role === 'SC') return u.circuitId || '';
    if (!u.congregationId) return u.circuitCode || '';
    return getCongCircuit(congs.find(c => c.id === u.congregationId));
};

// Privilégios exibidos: ADMIN é só o master; o gravado segue intacto em `u` para as regras
const shownRoles = (u: UserProfile) => isMasterEmail(u.email)
    ? ['ADMIN']
    : (u.roles || [u.role]).map(role => resolveRole(role, false));

const ADMIN_PAGE_SIZE = 200;

// Ordenação em memória para não ignorar documentos sem o campo createdAt
const sortByCreation = (list: UserProfile[]) => [...list].sort((a: any, b: any) => {
    const dateA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const dateB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return dateB - dateA;
});

const toUsers = (docs: QueryDocumentSnapshot[]) => docs.map(d => ({ id: d.id, ...d.data() })) as UserProfile[];

const ROLE_DEFINITIONS = [
    { label: 'Publicador', value: 'PUBLICADOR', color: 'bg-emerald-50 text-emerald-700 border-emerald-100 dark:bg-emerald-900/20 dark:text-emerald-300 dark:border-emerald-800/30' },
    { label: 'Servo de Territórios', value: 'SERVO', color: 'bg-blue-50 text-blue-700 border-blue-100 dark:bg-blue-900/20 dark:text-blue-300 dark:border-blue-800/30' },
    { label: 'Superintendente de Serviço', value: 'ANCIAO', color: 'bg-violet-50 text-violet-700 border-violet-100 dark:bg-violet-900/20 dark:text-violet-300 dark:border-violet-800/30' },
    { label: 'Superintendente de Circuito', value: 'SC', color: 'bg-amber-50 text-amber-700 border-amber-100 dark:bg-amber-900/20 dark:text-amber-300 dark:border-amber-800/30' },
];

export default function AdminUsersPage() {
    const { t } = useTranslation();
    const { user, isAdminRoleGlobal, isElder, isCircuitOverseer, circuitId: userCircuitId, congregationId, loading } = useAuth();

    // Espelha o firestore.rules: SC só é atribuído pelo admin global; ADMIN, por ninguém no app
    const canAssignRole = (role: string) => role !== 'ADMIN' && (isAdminRoleGlobal || role !== 'SC');

    const getRoleLabel = (role: string) => {
        if (role === 'ADMIN' || role === 'SC' || role === 'ANCIAO' || role === 'SERVO' || role === 'PUBLICADOR') {
            return t(`admin.users.roles.${role}`);
        }
        return ROLE_DEFINITIONS.find(r => r.value === role)?.label || role;
    };
    const [users, setUsers] = useState<UserProfile[]>([]);
    const [congregations, setCongregations] = useState<Congregation[]>([]);
    const [circuits, setCircuits] = useState<CircuitOption[]>([]);
    const [loadingData, setLoadingData] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [updatingId, setUpdatingId] = useState<string | null>(null);
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [createRole, setCreateRole] = useState<string>('PUBLICADOR');
    const [createCircuitId, setCreateCircuitId] = useState<string>('');
    const [showEditModal, setShowEditModal] = useState(false);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
    const [editName, setEditName] = useState<string>('');
    const [editRoles, setEditRoles] = useState<string[]>([]);
    const [editCongId, setEditCongId] = useState<string>('');
    const [editCircuitId, setEditCircuitId] = useState<string>('');
    const [newUser, setNewUser] = useState({ name: '', email: '', congregationId: '' });
    const [userToDelete, setUserToDelete] = useState<UserProfile | null>(null);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);
    const [congSearchCreate, setCongSearchCreate] = useState('');
    const [congSearchEdit, setCongSearchEdit] = useState('');
    const [showCongDropCreate, setShowCongDropCreate] = useState(false);
    const [showCongDropEdit, setShowCongDropEdit] = useState(false);
    const router = useRouter();

    // Falhas de carga ficam visíveis; sem as congregações, salvar apagaria o circuito do membro
    const [usersError, setUsersError] = useState(false);
    const [congsError, setCongsError] = useState(false);
    const [congsReady, setCongsReady] = useState(false);
    const [reloadKey, setReloadKey] = useState(0);
    // Paginação da lista do admin global
    const [lastUserDoc, setLastUserDoc] = useState<QueryDocumentSnapshot | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);

    const fetchAdminPage = async (cursor: QueryDocumentSnapshot | null) => {
        const snap = await getDocs(query(
            collection(db, 'users'),
            orderBy(documentId()),
            ...(cursor ? [startAfter(cursor)] : []),
            limit(ADMIN_PAGE_SIZE + 1)
        ));
        const docs = snap.docs.slice(0, ADMIN_PAGE_SIZE);
        return {
            items: toUsers(docs),
            next: snap.docs.length > ADMIN_PAGE_SIZE ? docs[docs.length - 1] : null
        };
    };

    const loadMoreUsers = async () => {
        if (!lastUserDoc || loadingMore) return;
        setLoadingMore(true);
        try {
            const page = await fetchAdminPage(lastUserDoc);
            // Evita duplicar quem foi criado nesta sessão e já está na lista
            setUsers(prev => sortByCreation([...prev, ...page.items.filter(n => !prev.some(u => u.id === n.id))]));
            setLastUserDoc(page.next);
        } catch (error) {
            console.error("Erro ao carregar mais usuários:", error);
            toast.error(t('admin.users.loadError'));
        } finally {
            setLoadingMore(false);
        }
    };

    // A busca precisa considerar todos: na primeira pesquisa, carrega de uma vez o que falta
    const [searchLoadFailed, setSearchLoadFailed] = useState(false);
    const isSearching = searchTerm.trim() !== '';
    const needsAllUsers = isSearching && !!lastUserDoc && !searchLoadFailed;

    useEffect(() => {
        // Limpar a busca permite tentar de novo após uma falha
        if (!isSearching) setSearchLoadFailed(false);
    }, [isSearching]);

    useEffect(() => {
        if (!needsAllUsers || !lastUserDoc) return;
        let cancelled = false;

        getDocs(query(collection(db, 'users'), orderBy(documentId()), startAfter(lastUserDoc)))
            .then((snap) => {
                if (cancelled) return;
                const rest = toUsers(snap.docs);
                setUsers(prev => sortByCreation([...prev, ...rest.filter(n => !prev.some(u => u.id === n.id))]));
                setLastUserDoc(null);
            })
            .catch((error) => {
                if (cancelled) return;
                console.error("Erro ao carregar todos os usuários para a busca:", error);
                setSearchLoadFailed(true);
            });

        return () => {
            cancelled = true;
        };
    }, [needsAllUsers, lastUserDoc]);

    useEffect(() => {
        if (loading) return;
        if (!user) {
            router.push('/login');
            return;
        }
        if (!isElder) {
            router.push('/dashboard');
            return;
        }

        setLoadingData(true);
        setUsersError(false);
        setCongsError(false);
        setCongsReady(false);
        setLastUserDoc(null);

        // Busca congregações e circuitos (circuitos apenas para Admin global)
        const fetchCongs = async () => {
            try {
                // SC sem congregação só lista as do próprio circuito (ordena aqui para não exigir índice composto)
                const congsRef = collection(db, 'congregations');
                const congsSnap = await getDocs(isCircuitOverseer && !congregationId && userCircuitId
                    ? query(congsRef, where('circuitCode', '==', userCircuitId))
                    : query(congsRef, orderBy('name')));
                const congs = congsSnap.docs.map(doc => ({
                    id: doc.id,
                    name: doc.data().name,
                    circuitId: doc.data().circuitId || null,
                    circuitCode: doc.data().circuitCode || null,
                    circuit: doc.data().circuit || null
                })).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
                setCongregations(congs);
                setCongsReady(true);

                if (isAdminRoleGlobal) {
                    const circuitsSnap = await getDocs(query(collection(db, 'circuits'), orderBy('code')));
                    const circuitsList = circuitsSnap.docs.map(doc => ({
                        id: doc.id,
                        code: doc.data().code || doc.id,
                        region: doc.data().region || null
                    }));
                    setCircuits(circuitsList);
                }
            } catch (e) {
                console.error("Erro ao buscar congregações/circuitos:", e);
                setCongsReady(false);
                setCongsError(true);
            }
        };
        const congsLoad = fetchCongs();

        let isMounted = true;

        const loadUsers = async () => {
            if (isAdminRoleGlobal) return fetchAdminPage(null);

            if (isCircuitOverseer) {
                if (!userCircuitId) return { items: [], next: null };
                // A tela filtra pelo circuito das congregações: elas precisam estar carregadas
                await congsLoad;
                const members = await fetchCircuitMembers(db, userCircuitId, user.uid);
                return { items: members as unknown as UserProfile[], next: null };
            }
            if (!congregationId) return { items: [], next: null };

            const snap = await getDocs(query(collection(db, 'users'), where('congregationId', '==', congregationId)));
            return { items: toUsers(snap.docs), next: null };
        };

        loadUsers()
            .then((page) => {
                if (!isMounted) return;
                setUsers(sortByCreation(page.items));
                setLastUserDoc(page.next);
            })
            .catch((error) => {
                if (!isMounted) return;
                console.error("Erro ao carregar usuários:", error);
                setUsersError(true);
            })
            .finally(() => {
                if (isMounted) setLoadingData(false);
            });

        return () => {
            isMounted = false;
        };
    }, [user, isAdminRoleGlobal, isElder, isCircuitOverseer, userCircuitId, congregationId, loading, router, reloadKey]);

    useEffect(() => {
        const handleClickOutside = () => setOpenMenuId(null);
        if (openMenuId) {
            window.addEventListener('click', handleClickOutside);
        }
        return () => window.removeEventListener('click', handleClickOutside);
    }, [openMenuId]);

    const handleSaveUser = async () => {
        if (!isAdminRoleGlobal && !isElder) return;
        if (!editingUser) return;
        if (!congsReady) {
            toast.error(t('admin.users.congLoadError'));
            return;
        }

        if (!isAdminRoleGlobal && editingUser.congregationId !== congregationId) {
            toast.error("Você só pode editar usuários da sua própria congregação.");
            return;
        }

        if (!isAdminRoleGlobal) {
            if (isMasterEmail(editingUser.email) || editingUser.role === 'ADMIN' || (editingUser.roles && editingUser.roles.includes('ADMIN'))) {
                toast.error("Você não pode editar um Admin.");
                return;
            }
            if (editingUser.role === 'SC' || (editingUser.roles && editingUser.roles.includes('SC'))) {
                toast.error("Você não pode editar um Superintendente de Circuito.");
                return;
            }
            if (editRoles.includes('ADMIN') || editRoles.includes('SC')) {
                toast.error("Você não tem permissão para designar este privilégio.");
                return;
            }
        }

        setUpdatingId(editingUser.id);
        try {
            // Calcula o 'role' legado com base no privilégio mais amplo selecionado
            // O banco Supabase possui apenas a coluna 'role' (string/enum),
            // não existe coluna 'roles' (array) na tabela users
            // No próprio perfil o privilégio não é editável: preserva o gravado, mesmo com `roles` desatualizado
            const legacyRole = editingUser.id === user?.uid ? editingUser.role :
                editRoles.includes('ADMIN') ? 'ADMIN' :
                editRoles.includes('SC') ? 'SC' :
                    editRoles.includes('ANCIAO') ? 'ANCIAO' :
                        editRoles.includes('SERVO') ? 'SERVO' : 'PUBLICADOR';

            const selectedCong = congregations.find(c => c.id === editCongId);
            // Com congregação, o circuito gravado é o dela (firestore.rules)
            const resolvedCircuitCode = (selectedCong ? selectedCong.circuitCode : editCircuitId) || null;
            const payload: any = {
                name: editName.trim(),
                role: legacyRole,
                congregationId: editCongId || null,
                circuitCode: resolvedCircuitCode
            };
            if (isAdminRoleGlobal) {
                payload.circuitId = legacyRole === 'SC' ? (editCircuitId || null) : null;
            }

            // Envia a requisição para a nova API client-side de update
            const result = await updateUser(editingUser.id, payload);

            if (!result.success) {
                throw new Error(result.error || 'Erro ao atualizar usuário');
            }


            // CORREÇÃO DO FALSO POSITIVO:
            // O estado local deve refletir exatamente o que o banco salvou.
            // Zeramos 'roles' (undefined) para forçar o fallback para [u.role],
            // garantindo consistência entre o estado local e o banco ao recarregar.
            setUsers(prev => prev.map(u =>
                u.id === editingUser.id
                    ? {
                        ...u,
                        name: editName.trim(),
                        role: result.role!,
                        roles: undefined,
                        congregationId: editCongId || null,
                        circuitCode: resolvedCircuitCode,
                        ...(isAdminRoleGlobal ? { circuitId: result.role === 'SC' ? payload.circuitId : null } : {})
                    }
                    : u
            ));

            setShowEditModal(false);
            toast.success("Usuário atualizado com sucesso!");
            if (result.role !== legacyRole) toast.info(t('admin.users.privilegeNeedsScope'));
        } catch (error) {
            console.error("Erro ao salvar usuário:", error);
            toast.error("Erro ao salvar alterações.");
        } finally {
            setUpdatingId(null);
        }
    };

    const handleCreateUser = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!isAdminRoleGlobal && !isElder) return;
        if (!congsReady) {
            toast.error(t('admin.users.congLoadError'));
            return;
        }

        setLoadingData(true);
        try {
            const newUserId = crypto.randomUUID();

            const newCongId = createRole === 'SC' ? null : (isAdminRoleGlobal ? (newUser.congregationId || null) : congregationId);
            const newCong = congregations.find(c => c.id === newCongId);
            const newRole = resolveRoleForScope(createRole, newCongId, createCircuitId);
            const newCircuitId = newRole === 'SC' ? createCircuitId : null;
            const newCircuitCode = newCong
                ? newCong.circuitCode
                : (createCircuitId || (isCircuitOverseer ? userCircuitId : null));
            const newUserData = {
                name: newUser.name.trim(),
                email: newUser.email.trim().toLowerCase(),
                congregationId: newCongId,
                role: newRole,
                roles: [newRole],
                circuitId: newCircuitId,
                circuitCode: newCircuitCode || null,
            };
            await setDoc(doc(db, 'users', newUserId), {
                ...newUserData,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            });

            // A lista não usa mais listener em tempo real: inclui o novo membro localmente
            setUsers(prev => [{ id: newUserId, ...newUserData } as unknown as UserProfile, ...prev]);

            setShowCreateModal(false);
            setNewUser({ name: '', email: '', congregationId: '' });
            setCreateRole('PUBLICADOR');
            setCreateCircuitId('');
            toast.success("Usuário criado com sucesso!");
            if (newRole !== createRole) toast.info(t('admin.users.privilegeNeedsScope'));
        } catch (error: any) {
            console.error("Erro ao criar usuário:", error);
            toast.error(error?.message ? `Erro ao criar usuário: ${error.message}` : "Erro ao criar usuário.");
        } finally {
            setLoadingData(false);
        }
    };

    const handleDeleteUser = (targetUser: UserProfile) => {
        // Impede que o usuário exclua a própria conta
        if (targetUser.id === user?.uid) {
            toast.error("Você não pode excluir sua própria conta por aqui.");
            return;
        }

        if (!isAdminRoleGlobal && targetUser.congregationId !== congregationId) {
            toast.error("Você só pode excluir usuários da sua própria congregação.");
            return;
        }

        if ((isMasterEmail(targetUser.email) || targetUser.role === 'ADMIN') && !isAdminRoleGlobal) {
            toast.error("Apenas Admins podem excluir outros Admins.");
            return;
        }

        setUserToDelete(targetUser);
        setIsDeleteDialogOpen(true);
    };

    const confirmDeleteUser = async () => {
        if (!userToDelete) return;

        setUpdatingId(userToDelete.id);
        setIsDeleting(true);
        try {
            const result = await deleteUser(userToDelete.id, isAdminRoleGlobal ? null : congregationId);

            if (!result.success) {
                throw new Error(result.error || 'Erro ao excluir usuário');
            }


            // Atualiza o estado local imediatamente
            setUsers(prev => prev.filter(u => u.id !== userToDelete.id));
            toast.success("Usuário removido com sucesso!");
            setIsDeleteDialogOpen(false);
            setUserToDelete(null);
        } catch (error: any) {
            console.error("Erro ao excluir usuário:", error);
            const msg = error.message || "";
            if (msg.includes("foreign key") || (error.code && error.code === '23503')) {
                toast.error("Não é possível excluir: este membro possui registros vinculados.");
            } else {
                toast.error(error.message || "Erro ao excluir usuário.");
            }
        } finally {
            setUpdatingId(null);
            setIsDeleting(false);
        }
    };

    const filteredUsers = users.filter(u => {
        const isTargetAdmin = isMasterEmail(u.email) || u.role === 'ADMIN' || (Array.isArray(u.roles) && u.roles.includes('ADMIN'));
        if (!isAdminRoleGlobal && isTargetAdmin) return false;
        if (isCircuitOverseer && !isAdminRoleGlobal && userCircuitId) {
            const circuitCongIds = new Set(
                congregations
                    .filter(c => getCongCircuit(c) === userCircuitId)
                    .map(c => c.id)
            );
            const belongsToCircuit = (u.congregationId && circuitCongIds.has(u.congregationId)) || getUserCircuit(u, congregations) === userCircuitId;
            if (!belongsToCircuit) return false;
        }
        const nameMatch = (u.name || '').toLowerCase().includes(searchTerm.toLowerCase());
        const emailMatch = (u.email || '').toLowerCase().includes(searchTerm.toLowerCase());
        return nameMatch || emailMatch;
    });

    if (loading || (user && !isElder && !loading)) {
        return <ListPageSkeleton showBack={true} showBottomNav={false} rightActions={1} contentMaxWidthClass="max-w-4xl mx-auto" gridClassName="grid-cols-1 md:grid-cols-2 gap-4" cards={4} />;
    }

    return (
        <div className="min-h-screen bg-background pb-32 font-sans text-main">
            {/* Header seguindo o padrão padrão do app (ex: ReportsPage) */}
            <header className="bg-surface sticky top-0 z-30 px-6 py-4 border-b border-surface-border flex items-center justify-between shadow-sm">
                <div className="flex items-center gap-4">
                    <Link href="/settings" className="p-2 hover:bg-background rounded-full transition-colors">
                        <ChevronLeft className="w-6 h-6 text-muted" />
                    </Link>
                    <div className="flex items-center gap-3">
                        <div className="bg-emerald-600 p-2 rounded-lg text-white shadow-lg shadow-emerald-500/20">
                            <Users className="w-5 h-5" />
                        </div>
                        <div>
                            <h1 className="font-bold text-lg text-main tracking-tight leading-tight">{t('admin.users.title')}</h1>
                        </div>
                    </div>
                </div>

                <button
                    onClick={() => setShowCreateModal(true)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2 px-4 rounded-lg flex items-center gap-2 shadow-lg shadow-emerald-500/20 transition-all active:scale-95 text-sm"
                >
                    <UserPlus2 className="w-4 h-4" />
                    <span className="hidden sm:inline">{t('admin.users.addButton')}</span>

                </button>
            </header>

            <main className="max-w-4xl mx-auto px-6 py-8 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                {/* Barra de Busca padrão */}
                <div className="relative group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-muted w-5 h-5 group-focus-within:text-emerald-500 transition-colors" />
                    <input
                        type="text"
                        placeholder={t('admin.users.searchPlaceholder')}
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="w-full bg-surface border-0 text-main text-sm font-medium rounded-lg py-4 pl-12 pr-4 shadow-sm focus:ring-2 focus:ring-emerald-500/20 focus:outline-none transition-all placeholder:text-muted"
                    />
                </div>

                {(usersError || congsError) && (
                    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 dark:border-red-900/40 bg-red-50 dark:bg-red-900/20 p-4 text-sm font-bold text-red-600 dark:text-red-400">
                        <span>{usersError ? t('admin.users.loadError') : t('admin.users.congLoadError')}</span>
                        <button type="button" onClick={() => setReloadKey(k => k + 1)} className="underline">
                            {t('admin.users.retry')}
                        </button>
                    </div>
                )}

                {needsAllUsers && (
                    <p role="status" className="text-xs text-muted text-center">{t('admin.users.searchingAll')}</p>
                )}
                {isSearching && searchLoadFailed && (
                    <p role="alert" className="text-xs font-bold text-red-600 dark:text-red-400 text-center">{t('admin.users.searchIncomplete')}</p>
                )}

                {loadingData ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4" role="status" aria-busy="true">
                        <span className="sr-only">{t('common.loading')}</span>
                        {Array.from({ length: 4 }).map((_, idx) => (
                            <div key={idx} className="bg-surface rounded-lg p-4 border border-surface-border flex items-center gap-4">
                                <Skeleton className="w-11 h-11 rounded-full shrink-0" />
                                <div className="space-y-2 flex-1">
                                    <Skeleton className="h-4 w-3/5" />
                                    <Skeleton className="h-3 w-4/5" />
                                </div>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {filteredUsers.length === 0 && !usersError && !needsAllUsers ? (
                            <div className="col-span-full py-20 text-center opacity-50">
                                <Users className="w-12 h-12 mx-auto mb-3 text-muted" />
                                <p className="text-muted font-medium">{t('admin.users.empty')}</p>
                            </div>
                        ) : (
                            filteredUsers.map((u) => (
                                <div key={u.id} className="bg-surface rounded-lg p-5 border border-surface-border shadow-sm hover:border-emerald-500/30 transition-all relative group">
                                    <div className="flex items-start justify-between gap-4">
                                        <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                                            <div className="w-12 h-12 rounded-lg bg-gray-50 dark:bg-gray-800 flex items-center justify-center text-emerald-600 shrink-0">
                                                <User className="w-6 h-6" />
                                            </div>
                                            <div className="min-w-0">
                                                <h3 className="font-bold text-main text-base">{u.name || t('admin.users.unnamed')}</h3>
                                                <div className="flex flex-col gap-0.5 mt-1">
                                                    <span className="text-xs text-muted flex items-center gap-1.5">
                                                        <Mail className="w-3 h-3 shrink-0" />
                                                        {u.email}
                                                    </span>
                                                    {u.congregationId && (() => {
                                                        const cong = congregations.find(c => c.id === u.congregationId);
                                                        const congCircuit = getUserCircuit(u, congregations);
                                                        return (
                                                            <span className="text-[10px] text-emerald-600 font-bold flex items-center gap-1.5 uppercase tracking-tight">
                                                                <Building2 className="w-3 h-3 shrink-0" />
                                                                {cong?.name}{congCircuit ? ` - ${congCircuit}` : ''}
                                                            </span>
                                                        );
                                                    })()}
                                                    {!u.congregationId && getUserCircuit(u, congregations) && (
                                                        <span className="text-[10px] text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1.5 uppercase tracking-tight">
                                                            <Globe className="w-3 h-3 shrink-0" />
                                                            {t('admin.congregations.circuitFilterBadge', { code: getUserCircuit(u, congregations) })}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <button
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuId(openMenuId === u.id ? null : u.id);
                                            }}
                                            className="p-2 text-muted hover:text-main hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg transition-all shrink-0"
                                        >
                                            <MoreVertical className="w-5 h-5" />
                                        </button>
                                    </div>

                                    <div className="mt-4 pt-4 border-t border-surface-border flex items-center justify-between">
                                        <div className="flex flex-wrap gap-2">
                                            {shownRoles(u).map(role => {
                                                const def = ROLE_DEFINITIONS.find(r => r.value === role);
                                                return (
                                                    <span key={role} className={`max-w-full break-words px-3 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider text-center leading-tight border ${def?.color || 'bg-background text-muted border-surface-border'}`}>
                                                        {getRoleLabel(role)}
                                                    </span>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    <ActionSheetModal
                                        isOpen={openMenuId === u.id}
                                        onClose={() => setOpenMenuId(null)}
                                        title={u.name || u.email}
                                    >
                                        <DropDownItem
                                            size="lg"
                                            icon={Pencil}
                                            label={t('admin.congregations.actions.edit')}
                                            variant="neutral"
                                            onClick={() => {
                                                setEditingUser(u);
                                                setEditName(u.name || '');
                                                setEditRoles(u.roles || [u.role] || ['PUBLICADOR']);
                                                setEditCongId(u.congregationId || '');
                                                setEditCircuitId(getUserCircuit(u, congregations));
                                                const congName = congregations.find(c => c.id === u.congregationId)?.name || '';
                                                setCongSearchEdit(congName);
                                                setShowCongDropEdit(false);
                                                setShowEditModal(true);
                                                setOpenMenuId(null);
                                            }}
                                        />
                                        <DropDownItem
                                            size="lg"
                                            icon={Trash2}
                                            label={t('admin.congregations.actions.delete')}
                                            variant="danger"
                                            onClick={() => {
                                                handleDeleteUser(u);
                                                setOpenMenuId(null);
                                            }}
                                        />
                                    </ActionSheetModal>

                                    {updatingId === u.id && (
                                        <div className="absolute inset-0 bg-surface/60 backdrop-blur-[1px] rounded-lg flex items-center justify-center z-10 transition-all">
                                            <Loader2 className="w-6 h-6 text-emerald-600 animate-spin" />
                                        </div>
                                    )}
                                </div>
                            ))
                        )}
                    </div>
                )}
                {!loadingData && lastUserDoc && !isSearching && (
                    <div className="flex flex-col items-center gap-2">
                        <p className="text-xs text-muted text-center">{t('admin.users.partialList', { count: users.length })}</p>
                        <button
                            type="button"
                            onClick={loadMoreUsers}
                            disabled={loadingMore}
                            className="px-5 py-2 rounded-full bg-surface border border-surface-border text-xs font-bold text-primary disabled:opacity-50"
                        >
                            {loadingMore ? t('common.loading') : t('common.loadMore')}
                        </button>
                    </div>
                )}
            </main>

            {/* CREATE MODAL */}
            {showCreateModal && (
                <div className="fixed inset-0 z-[60] overflow-y-auto bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
                    <div className="flex min-h-full items-center justify-center p-4">
                        <div className="bg-surface border border-surface-border text-main rounded-xl w-full max-w-sm p-6 shadow-2xl animate-in zoom-in-95 duration-300">
                        <div className="flex justify-between items-center mb-6">
                            <h2 className="text-xl font-bold text-main flex items-center gap-2">
                                <UserPlus2 className="w-6 h-6 text-primary" />
                                {t('admin.users.createModal.title')}
                            </h2>
                            <button onClick={() => setShowCreateModal(false)}><X className="w-5 h-5 text-muted hover:text-main" /></button>
                        </div>

                        <form onSubmit={handleCreateUser} className="space-y-4">
                            <div>
                                <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 text-left">{t('admin.users.createModal.fullNameLabel')}</label>
                                <input
                                    required
                                    type="text"
                                    value={newUser.name}
                                    onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                                    className="w-full bg-background border border-surface-border rounded-lg p-4 font-bold text-main placeholder-muted focus:ring-2 focus:ring-primary/20 outline-none"
                                    placeholder={t('admin.users.createModal.fullNamePlaceholder')}
                                />
                            </div>

                            <div>
                                <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 text-left">{t('admin.users.createModal.emailLabel')}</label>
                                <input
                                    required
                                    type="email"
                                    value={newUser.email}
                                    onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                                    className="w-full bg-background border border-surface-border rounded-lg p-4 font-bold text-main placeholder-muted focus:ring-2 focus:ring-primary/20 outline-none"
                                    placeholder={t('admin.users.createModal.emailPlaceholder')}
                                />
                            </div>

                            {isAdminRoleGlobal && (
                                <div>
                                    <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 text-left">
                                        {t('admin.users.circuitLabel')}
                                    </label>
                                    <select
                                        value={createCircuitId}
                                        disabled={!isAdminRoleGlobal}
                                        onChange={(e) => {
                                            setCreateCircuitId(e.target.value);
                                            setNewUser(prev => ({ ...prev, congregationId: '' }));
                                            setCongSearchCreate('');
                                        }}
                                        className="w-full bg-background border border-surface-border rounded-lg p-3.5 font-bold text-sm text-main focus:ring-2 focus:ring-primary/20 outline-none disabled:opacity-60"
                                    >
                                        <option value="">{t('admin.users.noCircuit')}</option>
                                        {circuits.map(c => (
                                            <option key={c.id} value={c.code}>
                                                {c.code}{c.region ? ` — ${c.region}` : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            <div>
                                <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 text-left">{t('admin.users.editModal.roleLabel')}</label>
                                <div className="flex flex-col gap-2">
                                    {ROLE_DEFINITIONS.filter(r => canAssignRole(r.value)).map(role => {
                                        const isActive = createRole === role.value;
                                        return (
                                            <button
                                                type="button"
                                                key={role.value}
                                                onClick={() => setCreateRole(role.value)}
                                                className={`p-3 rounded-lg border text-sm font-bold transition-all flex items-center justify-between
                                                    ${isActive
                                                        ? 'bg-primary/10 dark:bg-primary/20 border-primary text-primary dark:text-primary-light ring-1 ring-primary/30'
                                                        : 'bg-background border-surface-border text-muted hover:text-main hover:bg-surface-border/40'
                                                    }
                                                `}
                                            >
                                                <span>{getRoleLabel(role.value)}</span>
                                                {isActive && <CheckCircle2 className="w-4 h-4 text-primary dark:text-primary-light" />}
                                                {!isActive && <div className="w-4 h-4 rounded-full border-2 border-surface-border" />}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {isAdminRoleGlobal && createRole !== 'SC' && (
                                <div className="relative">
                                    <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 text-left">{t('admin.users.createModal.congregationLabel')}</label>
                                    <div className="relative">
                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted pointer-events-none" />
                                        <input
                                            type="text"
                                            value={congSearchCreate}
                                            onChange={(e) => { setCongSearchCreate(e.target.value); setShowCongDropCreate(true); if (!e.target.value) { setNewUser({ ...newUser, congregationId: '' }); } }}
                                            onFocus={() => setShowCongDropCreate(true)}
                                            placeholder={newUser.congregationId ? (congregations.find(c => c.id === newUser.congregationId)?.name || t('admin.congregations.searchPlaceholder')) : t('admin.congregations.searchPlaceholder')}
                                            className="w-full bg-background border border-surface-border rounded-lg py-3 pl-10 pr-4 font-bold text-main placeholder-muted focus:ring-2 focus:ring-primary/20 outline-none text-sm"
                                        />
                                    </div>
                                    {showCongDropCreate && congSearchCreate.trim().length >= 3 && (
                                        <>
                                            <div className="fixed inset-0 z-10" onClick={() => setShowCongDropCreate(false)} />
                                            <div className="absolute left-0 right-0 top-full mt-1 bg-surface rounded-xl shadow-2xl border border-surface-border z-20 max-h-48 overflow-y-auto">
                                                <button
                                                    type="button"
                                                    onClick={() => { setNewUser({ ...newUser, congregationId: '' }); setCongSearchCreate(''); setShowCongDropCreate(false); }}
                                                    className="w-full text-left px-4 py-2.5 text-sm text-muted hover:bg-background font-medium border-b border-surface-border"
                                                >
                                                    {t('admin.users.createModal.noInitialLink')}
                                                </button>
                                                {congregations.filter(c => (!createCircuitId || getCongCircuit(c) === createCircuitId) && c.name.toLowerCase().includes(congSearchCreate.toLowerCase())).map(c => (
                                                    <button
                                                        key={c.id}
                                                        type="button"
                                                        onClick={() => { setNewUser({ ...newUser, congregationId: c.id }); setCongSearchCreate(c.name); setShowCongDropCreate(false); }}
                                                        className={`w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-background transition-colors ${ newUser.congregationId === c.id ? 'text-primary font-extrabold' : 'text-main'}`}
                                                    >
                                                        {c.name}
                                                    </button>
                                                ))}
                                                {congregations.filter(c => (!createCircuitId || getCongCircuit(c) === createCircuitId) && c.name.toLowerCase().includes(congSearchCreate.toLowerCase())).length === 0 && (
                                                    <p className="px-4 py-3 text-xs text-muted text-center">{t('admin.congregations.empty')}</p>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}

                            <button
                                type="submit"
                                disabled={loadingData || !congsReady}
                                className="w-full py-4 bg-primary hover:bg-primary-dark text-white rounded-lg font-bold shadow-lg mt-2 flex items-center justify-center gap-2 active:scale-95 transition-transform"
                            >
                                {loadingData ? <Loader2 className="w-5 h-5 animate-spin" /> : t('admin.users.createModal.submit')}
                            </button>
                        </form>
                        </div>
                    </div>
                </div>
            )}

            {/* EDIT MODAL */}
            {showEditModal && editingUser && (
                <div className="fixed inset-0 z-[60] overflow-y-auto bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
                    <div className="flex min-h-full items-center justify-center p-4">
                        <div className="bg-surface border border-surface-border text-main rounded-xl w-full max-w-sm p-6 shadow-2xl animate-in zoom-in-95 duration-300">
                        <div className="flex justify-between items-center mb-6">
                            <h2 className="text-xl font-bold text-main flex items-center gap-2">
                                <Pencil className="w-6 h-6 text-primary" />
                                {t('admin.users.editModal.title')}
                            </h2>
                            <button onClick={() => setShowEditModal(false)}><X className="w-5 h-5 text-muted hover:text-main" /></button>
                        </div>

                        <div className="space-y-5">
                            <div>
                                <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 text-left">{t('admin.congregations.modal.nameLabel')}</label>
                                <input
                                    type="text"
                                    value={editName}
                                    onChange={(e) => setEditName(e.target.value)}
                                    className="w-full bg-background border border-surface-border rounded-lg p-4 font-bold text-main placeholder-muted focus:ring-2 focus:ring-primary/20 outline-none"
                                />
                            </div>

                            {isAdminRoleGlobal && editingUser?.id !== user?.uid && (
                                <div>
                                    <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 text-left">
                                        {t('admin.users.circuitLabel')}
                                    </label>
                                    <select
                                        value={editCircuitId}
                                        onChange={(e) => {
                                            const nextCircuit = e.target.value;
                                            setEditCircuitId(nextCircuit);
                                            if (editCongId) {
                                                const currentCong = congregations.find(c => c.id === editCongId);
                                                if (nextCircuit && getCongCircuit(currentCong) !== nextCircuit) {
                                                    setEditCongId('');
                                                    setCongSearchEdit('');
                                                }
                                            }
                                        }}
                                        className="w-full bg-background border border-surface-border rounded-lg p-3.5 font-bold text-sm text-main focus:ring-2 focus:ring-primary/20 outline-none"
                                    >
                                        <option value="">{t('admin.users.noCircuit')}</option>
                                        {circuits.map(c => (
                                            <option key={c.id} value={c.code}>
                                                {c.code}{c.region ? ` — ${c.region}` : ''}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            {isAdminRoleGlobal && (
                                <div className="relative">
                                    <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 text-left">{t('admin.users.createModal.congregationLabel')}</label>
                                    <div className="relative">
                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted pointer-events-none" />
                                        <input
                                            type="text"
                                            value={congSearchEdit}
                                            onChange={(e) => { setCongSearchEdit(e.target.value); setShowCongDropEdit(true); if (!e.target.value) { setEditCongId(''); } }}
                                            onFocus={() => setShowCongDropEdit(true)}
                                            placeholder={editCongId ? (congregations.find(c => c.id === editCongId)?.name || t('admin.congregations.searchPlaceholder')) : t('admin.congregations.searchPlaceholder')}
                                            className="w-full bg-background border border-surface-border rounded-lg py-3 pl-10 pr-4 font-bold text-main placeholder-muted focus:ring-2 focus:ring-primary/20 outline-none text-sm"
                                        />
                                    </div>
                                    {showCongDropEdit && congSearchEdit.trim().length >= 3 && (
                                        <>
                                            <div className="fixed inset-0 z-10" onClick={() => setShowCongDropEdit(false)} />
                                            <div className="absolute left-0 right-0 top-full mt-1 bg-surface rounded-xl shadow-2xl border border-surface-border z-20 max-h-48 overflow-y-auto">
                                                <button
                                                    type="button"
                                                    onClick={() => { setEditCongId(''); setCongSearchEdit(''); setShowCongDropEdit(false); }}
                                                    className="w-full text-left px-4 py-2.5 text-sm text-muted hover:bg-background font-medium border-b border-surface-border"
                                                >
                                                    {t('admin.users.editModal.noLink')}
                                                </button>
                                                {congregations.filter(c => !!editCircuitId && getCongCircuit(c) === editCircuitId && c.name.toLowerCase().includes(congSearchEdit.toLowerCase())).map(c => (
                                                    <button
                                                        key={c.id}
                                                        type="button"
                                                        onClick={() => { setEditCongId(c.id); setCongSearchEdit(c.name); setShowCongDropEdit(false); }}
                                                        className={`w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-background transition-colors ${ editCongId === c.id ? 'text-primary font-extrabold' : 'text-main'}`}
                                                    >
                                                        {c.name}
                                                    </button>
                                                ))}
                                                {congregations.filter(c => !!editCircuitId && getCongCircuit(c) === editCircuitId && c.name.toLowerCase().includes(congSearchEdit.toLowerCase())).length === 0 && (
                                                    <p className="px-4 py-3 text-xs text-muted text-center">{t('admin.congregations.empty')}</p>
                                                )}
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}

                            <div>
                                <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 text-left">{t('admin.users.editModal.roleLabel')}</label>
                                {editingUser?.id === user?.uid ? (
                                    <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-4 flex flex-col gap-2">
                                        <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-bold text-xs uppercase">
                                            <AlertCircle className="w-4 h-4" />
                                            {t('admin.users.editModal.securityTitle')}
                                        </div>
                                        <p className="text-[11px] text-amber-600 dark:text-amber-500 font-medium">
                                            {t('admin.users.editModal.securityMessage')}
                                        </p>
                                    </div>
                                ) : (
                                    <div className="flex flex-col gap-2">
                                        {ROLE_DEFINITIONS.filter(r => canAssignRole(r.value)).map(role => {
                                            const isActive = editRoles.includes(role.value);
                                            return (
                                                <button
                                                    key={role.value}
                                                    onClick={() => {
                                                        setEditRoles([role.value]);
                                                    }}
                                                    className={`p-4 rounded-lg border text-sm font-bold transition-all flex items-center justify-between
                                                        ${isActive
                                                            ? 'bg-primary/10 dark:bg-primary/20 border-primary text-primary dark:text-primary-light ring-1 ring-primary/30'
                                                            : 'bg-background border-surface-border text-muted hover:text-main hover:bg-surface-border/40'
                                                        }
                                                    `}
                                                >
                                                    <span>{getRoleLabel(role.value)}</span>
                                                    {isActive && <CheckCircle2 className="w-4 h-4 text-primary dark:text-primary-light" />}
                                                    {!isActive && <div className="w-4 h-4 rounded-full border-2 border-surface-border" />}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>

                            <button
                                onClick={handleSaveUser}
                                disabled={updatingId === editingUser.id || !congsReady}
                                className="w-full py-4 bg-primary hover:bg-primary-dark text-white rounded-lg font-bold shadow-lg mt-2 flex items-center justify-center gap-2 active:scale-95 transition-transform"
                            >
                                {updatingId === editingUser.id ? <Loader2 className="w-5 h-5 animate-spin" /> : t('admin.users.editModal.submit')}
                            </button>
                        </div>
                        </div>
                    </div>
                </div>
            )}

            {/* CONFIRM DELETE MODAL */}
            <ConfirmationModal
                isOpen={isDeleteDialogOpen}
                onClose={() => {
                    setIsDeleteDialogOpen(false);
                    setUserToDelete(null);
                }}
                onConfirm={confirmDeleteUser}
                title={t('admin.users.deleteConfirm.title')}
                message={t('admin.users.deleteConfirm.message', { name: userToDelete?.name || userToDelete?.email || '' })}
                confirmText={t('admin.congregations.actions.delete')}
                variant="danger"
                isLoading={isDeleting}
            />

            <BottomNav />
        </div>
    );
}
