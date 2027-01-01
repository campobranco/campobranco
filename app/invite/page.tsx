"use client";

import { useEffect, useState, Suspense } from 'react';
import { useAuth } from '@/app/context/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { Users, Loader2, CheckCircle, AlertCircle } from 'lucide-react';
import { InviteCardSkeleton } from '@/app/components/Skeleton';
import { toast } from 'sonner';
import { getInviteBlockReason } from '@/lib/utils/inviteBlock';
import { isMasterEmail, resolveRole } from '@/lib/rbac';
import { db } from '@/lib/firebase';
import { logActivityMutation as logActivity } from '@/lib/contracts/mutations/auditMutations';
import {
    doc,
    getDoc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    setDoc,
    serverTimestamp,
    deleteField
} from 'firebase/firestore';

function InviteContent() {
    const searchParams = useSearchParams();
    const token = searchParams.get('token');

    const { user, loading: authLoading, profileName } = useAuth();
    const router = useRouter();

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState(false);
    const [congregationName, setCongregationName] = useState('Carregando...');
    const [congregationId, setCongregationId] = useState<string | null>(null);
    const [accepting, setAccepting] = useState(false);

    // Explicação exibida na tela. `canRetry` mantém o botão quando a falha é temporária.
    const [notice, setNotice] = useState<{ message: string; canRetry: boolean } | null>(null);

    useEffect(() => {
        const checkInvite = async () => {
            if (authLoading) return;

            if (!token) {
                setError("Token de convite não fornecido.");
                setCongregationName("Convite Inválido");
                setLoading(false);
                return;
            }

            try {
                // 1. Validate Token & Get Congregation
                const inviteSnap = await getDoc(doc(db, 'invites', token));
                const congId = inviteSnap.data()?.congregationId;
                const congSnap = congId ? await getDoc(doc(db, 'congregations', congId)) : null;

                if (!congSnap?.exists()) {
                    setError("Link de convite inválido ou expirado.");
                    setCongregationName("Convite Inválido");
                    setLoading(false);
                    return;
                }

                const congData = congSnap.data();
                setCongregationId(congSnap.id);
                setCongregationName(congData.name || "Congregação sem nome");
                setLoading(false);

            } catch (err) {
                console.error("Error fetching invite:", err);
                if (!user) {
                    setCongregationName("Faça login para aceitar");
                } else {
                    setError("Erro ao carregar convite.");
                }
                setLoading(false);
            }
        };

        checkInvite();
    }, [token, user, authLoading]);

    const explainFailure = (e: any) => {
        setNotice(e?.code === 'permission-denied'
            ? { message: 'O sistema não autorizou o vínculo da sua conta a esta congregação. Peça ao administrador do sistema para fazer o vínculo.', canRetry: false }
            : { message: 'Não foi possível concluir o convite. Verifique sua conexão com a internet e tente novamente.', canRetry: true });
        setAccepting(false);
    };

    const proceedWithAccept = async () => {
        if (!congregationId || !user) return;
        setAccepting(true);
        try {
            // Update User in Firestore
            const userRef = doc(db, 'users', user.uid);
            const congSnap = await getDoc(doc(db, 'congregations', congregationId));
            await setDoc(userRef, {
                congregationId: congregationId,
                circuitCode: congSnap.data()?.circuitCode || null,
                role: 'PUBLICADOR',
                // Privilégio antigo não volta: entra sem permissões
                permissions: deleteField(),
                joinProof: { inviteToken: token, at: serverTimestamp() },
                updatedAt: serverTimestamp(),
                email: user.email,
                name: profileName || user.email?.split('@')[0]
            }, { merge: true });

            logActivity({
                level: 'INFO',
                category: 'MEMBERS',
                action: 'ACCOUNT_INVITE_ACCEPTED',
                message: `ACCOUNT_INVITE_ACCEPTED: Convite aceito pelo usuário "${user.email}" para a congregação "${congregationName}"`,
                congregationId: congregationId,
                targetId: user.uid,
                targetUser: user.email || undefined,
                details: `Congregação: ${congregationName} | Token: ${token}`
            });

            setSuccess(true);
            // Force refresh to ensure AuthContext picks up the change
            setTimeout(() => window.location.href = '/dashboard/', 2000);

        } catch (e) {
            console.error("Error accepting invite:", e);
            explainFailure(e);
        }
    };

    const handleAccept = async () => {
        if (!user) {
            const targetUrl = `/invite/?token=${token}`;
            if (typeof window !== 'undefined') {
                localStorage.setItem('loginRedirect', targetUrl);
            }
            // Force full page navigation to ensure parameters are not lost by client router
            window.location.href = `/login/?redirect=${encodeURIComponent(targetUrl)}`;
            return;
        }

        if (!congregationId) {
            toast.error("Congregação não identificada.");
            return;
        }

        setAccepting(true);
        setNotice(null);
        try {
            // Check if user already has a congregation
            const userRef = doc(db, 'users', user.uid);
            const userSnap = await getDoc(userRef);

            const userData = userSnap.exists() ? userSnap.data() : null;

            if (userData?.congregationId === congregationId) {
                setSuccess(true);
                // Force refresh to ensure AuthContext picks up the change
                setTimeout(() => window.location.href = '/dashboard/', 2000);
                return;
            }

            const blockReason = getInviteBlockReason(
                userData && { ...userData, role: resolveRole(userData.role, isMasterEmail(user.email)) },
                congregationId,
                congregationName
            );
            if (blockReason) {
                setNotice({ message: blockReason, canRetry: false });
                setAccepting(false);
                return;
            }

            await proceedWithAccept();

        } catch (e) {
            console.error("Error checking user congregation:", e);
            explainFailure(e);
        }
    };

    if (authLoading || loading) {
        return <InviteCardSkeleton />;
    }

    return (
        <div className="bg-surface max-w-md w-full rounded-[2.5rem] p-8 shadow-xl shadow-primary/5 space-y-8 text-center relative overflow-hidden border border-surface-border">

            {/* Decoration */}
            <div className="absolute top-0 left-0 w-full h-2 bg-gradient-to-r from-primary to-primary-dark" />

            <div className="w-24 h-24 bg-primary-light/50 dark:bg-primary-dark/20 rounded-full flex items-center justify-center mx-auto text-primary dark:text-primary-light shadow-sm border border-primary-light dark:border-primary-dark/30">
                <Users className="w-10 h-10" />
            </div>

            <div className="space-y-2">
                <h1 className="text-2xl font-black text-main tracking-tight">Convite para Congregação</h1>
                <p className="text-muted font-medium">Você foi convidado para se juntar à:</p>
                <div className="text-xl font-bold text-primary dark:text-primary-light py-2">{congregationName}</div>
            </div>

            {error ? (
                <div className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 p-4 rounded-2xl flex items-center gap-3 text-sm font-bold justify-center">
                    <AlertCircle className="w-5 h-5" />
                    {error}
                </div>
            ) : success ? (
                <div className="bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400 p-4 rounded-2xl flex items-center gap-3 text-sm font-bold justify-center animate-in zoom-in">
                    <CheckCircle className="w-5 h-5" />
                    Entrou com sucesso! Redirecionando...
                </div>
            ) : (
                <div className="space-y-4">
                    {notice && (
                        <div role="alert" className="bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 p-4 rounded-2xl flex items-start gap-3 text-sm font-bold text-left">
                            <AlertCircle className="w-5 h-5 shrink-0" />
                            {notice.message}
                        </div>
                    )}
                    {notice && !notice.canRetry ? (
                        <button
                            onClick={() => router.push('/dashboard')}
                            className="w-full bg-primary hover:bg-primary-dark text-white font-black py-4 rounded-2xl active:scale-95 transition-all"
                        >
                            Ir para o painel
                        </button>
                    ) : (
                    <button
                        onClick={handleAccept}
                        disabled={accepting}
                        className="w-full bg-primary hover:bg-primary-dark text-white font-black py-4 rounded-2xl shadow-xl shadow-primary/20 active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-70 disabled:pointer-events-none"
                    >
                        {accepting ? <Loader2 className="w-5 h-5 animate-spin" /> : null}
                        {user ? 'Aceitar Convite' : 'Fazer Login para Aceitar'}
                    </button>
                    )}

                    {!user && (
                        <p className="text-xs text-muted">Você será redirecionado para login google</p>
                    )}
                </div>
            )}

        </div>
    );
}

export default function InvitePage() {
    return (
        <div className="min-h-screen bg-background flex items-center justify-center p-6 font-sans text-main">
            <Suspense fallback={<InviteCardSkeleton />}>
                <InviteContent />
            </Suspense>
        </div>
    );
}
