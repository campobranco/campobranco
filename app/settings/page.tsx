"use client";

import { useEffect, useState } from 'react';
import Image from 'next/image';

import { useAuth } from '@/app/context/AuthContext';
import { SettingsSkeleton } from '@/app/components/Skeleton';
import { useRouter } from 'next/navigation';
import { updateProfile, deleteUser } from 'firebase/auth';
import {
    doc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    updateDoc,
    serverTimestamp,
    collection,
    query,
    where,
    getDocs,
    getDoc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    deleteDoc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    addDoc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
// eslint-disable-next-line no-restricted-imports
    setDoc,
// TODO(mutations): migrate to mutation layer - legacy module (admin/report/dashboard)
    writeBatch
} from 'firebase/firestore';
import { db, auth, storage } from '@/lib/firebase';
import { getAppBaseUrl } from '@/lib/config';
import { isMasterEmail, resolveRole } from '@/lib/rbac';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import {
    LogOut,
    User,
    Settings,
    Shield,
    Scale,
    Users,
    Building2,
    Save,
    Loader2,
    BarChart3,
    Map as MapIcon,
    FileText,
    ChevronDown,
    Pencil,
    X,
    Database,
    Eye,
    Bell,
    Minus,
    Plus,
    Type,
    Monitor,
    MoreVertical,
    UserMinus,
    Moon,
    Sun,
    Clock,
    Smartphone,
    Info,
    Mail,
    Github,
    Trash2,
    Bug,
    AlertCircle,
    Key,
    Store,
    Terminal,
    Globe,
    Share2,
} from 'lucide-react';
import Link from 'next/link';
// import NotificationToggle from '@/app/components/NotificationToggle'; // Removed
import { useTheme, ThemeMode } from '@/app/context/ThemeContext';
import { useTranslation } from '@/app/context/I18nContext';
import { LOCALE_LABELS, Locale } from '@/lib/i18n';
import { toast } from 'sonner';
import { Capacitor } from '@capacitor/core';

import BottomNav from '@/app/components/BottomNav';
import { APP_VERSION } from '@/lib/version';
import ActionSheetModal from '@/app/components/ActionSheetModal';

import ConfirmationModal from '@/app/components/ConfirmationModal';
import LanguagePickerModal from '@/app/components/LanguagePickerModal';


export default function SettingsPage() {
    const { 
        user, 
        isAdmin, 
        isAdminRoleGlobal, 
        isCircuitOverseer,
        isElder, 
        isServant, 
        congregationId, 
        loading, 
        profileName, 
        role, 
        notificationsEnabled, 
        logout: authLogout, 
        canManageMembers, 
        canInviteMembers
    } = useAuth();
    const router = useRouter();
    const { textSize, displayScale, themeMode, updatePreferences } = useTheme();
    const { locale, setLocale, t } = useTranslation();
    const [isLanguageModalOpen, setIsLanguageModalOpen] = useState(false);

    const changeLanguage = (nextLocale: Locale) => {
        if (nextLocale === locale) return;
        setLocale(nextLocale);
        toast.success(t('settings.language.updatedToast', { language: LOCALE_LABELS[nextLocale] }));
    };

    const changeTextSize = (delta: number) => {
        const newSize = Math.max(12, Math.min(24, textSize + delta));
        updatePreferences(newSize, displayScale, themeMode);
    };

    const changeScale = (delta: number) => {
        const newScale = Math.max(0.7, Math.min(1.5, Number((displayScale + delta).toFixed(2))));
        updatePreferences(textSize, newScale, themeMode);
    };

    const changeTheme = (mode: ThemeMode) => {
        updatePreferences(textSize, displayScale, mode);
    }

    const [showEditModal, setShowEditModal] = useState(false);
    const [editName, setEditName] = useState('');
    const [editEmail, setEditEmail] = useState('');
    const [saving, setSaving] = useState(false);

    // Member Management State
    const [members, setMembers] = useState<any[]>([]);
    const [membersLoading, setMembersLoading] = useState(false);
    const [membersError, setMembersError] = useState(false);
    const [membersReload, setMembersReload] = useState(0);
    const [inviteLink, setInviteLink] = useState('');
    const [inviteToken, setInviteToken] = useState('');
    const [generatingToken, setGeneratingToken] = useState(false);
    const [openMenuId, setOpenMenuId] = useState<string | null>(null);
    const [showDangerZone, setShowDangerZone] = useState(false);
const [selectedFile, setSelectedFile] = useState<File | null>(null);
const [previewUrl, setPreviewUrl] = useState<string | null>(null);
const [uploading, setUploading] = useState(false);

    // Custom Permissions States
    const [selectedMemberForPermissions, setSelectedMemberForPermissions] = useState<any | null>(null);
    const [editingPermissions, setEditingPermissions] = useState<Record<string, boolean>>({});
    const [savingPermissions, setSavingPermissions] = useState(false);

    // Converte o objeto de permissões estruturado/flat do Firestore para o estado plano da UI
    const flattenPermissions = (raw: any): Record<string, boolean> => {
        const flat: Record<string, boolean> = {};
        if (!raw) return flat;

        // Maps
        if (raw.maps && typeof raw.maps === 'object') {
            flat.mapsView = !!raw.maps.view;
            flat.mapsCreate = !!raw.maps.create;
            flat.mapsEdit = !!raw.maps.edit;
            flat.mapsDelete = !!raw.maps.delete;
        } else {
            flat.mapsView = !!raw.mapsView;
            flat.mapsCreate = !!raw.mapsCreate;
            flat.mapsEdit = !!raw.mapsEdit;
            flat.mapsDelete = !!raw.mapsDelete;
        }

        // Witnessing
        if (raw.witnessing && typeof raw.witnessing === 'object') {
            flat.witnessingView = !!raw.witnessing.view;
            flat.witnessingCreate = !!raw.witnessing.create;
            flat.witnessingEdit = !!raw.witnessing.edit;
            flat.witnessingDelete = !!raw.witnessing.delete;
        } else {
            flat.witnessingView = !!raw.witnessingView;
            flat.witnessingCreate = !!raw.witnessingCreate;
            flat.witnessingEdit = !!raw.witnessingEdit;
            flat.witnessingDelete = !!raw.witnessingDelete;
        }

        // S13
        if (raw.s13 && typeof raw.s13 === 'object') {
            flat.s13View = !!raw.s13.view;
            flat.s13Create = !!raw.s13.create;
            flat.s13Edit = !!raw.s13.edit;
            flat.s13Delete = !!raw.s13.delete;
        } else {
            flat.s13View = !!raw.s13View;
            flat.s13Create = !!raw.s13Create;
            flat.s13Edit = !!raw.s13Edit;
            flat.s13Delete = !!raw.s13Delete;
        }

        // Reports
        if (raw.reports && typeof raw.reports === 'object') {
            flat.reportsView = !!raw.reports.view;
        } else {
            flat.reportsView = !!raw.reportsView;
        }

        // S-12
        if (raw.s12 && typeof raw.s12 === 'object') {
            flat.s12Manage = !!raw.s12.manage;
        } else {
            flat.s12Manage = !!raw.s12Manage;
        }

        // Members
        if (raw.members && typeof raw.members === 'object') {
            flat.membersInvite = !!raw.members.invite;
            flat.membersManage = !!raw.members.manage;
        } else {
            flat.membersInvite = !!raw.membersInvite;
            flat.membersManage = !!raw.membersManage;
        }

        // Links
        if (raw.links && typeof raw.links === 'object') {
            flat.linksCreate = !!raw.links.create;
        } else {
            flat.linksCreate = !!raw.linksCreate;
        }

        return flat;
    };

    // Converte o estado plano da UI para o objeto de permissões estruturado
    const bundlePermissions = (flat: Record<string, boolean>) => {
        return {
            maps: {
                view: !!flat.mapsView,
                create: !!flat.mapsCreate,
                edit: !!flat.mapsEdit,
                delete: !!flat.mapsDelete
            },
            witnessing: {
                view: !!flat.witnessingView,
                create: !!flat.witnessingCreate,
                edit: !!flat.witnessingEdit,
                delete: !!flat.witnessingDelete
            },
            s13: {
                view: !!flat.s13View,
                create: !!flat.s13Create,
                edit: !!flat.s13Edit,
                delete: !!flat.s13Delete
            },
            s12: {
                manage: !!flat.s12Manage
            },
            reports: {
                view: !!flat.reportsView
            },
            members: {
                invite: !!flat.membersInvite,
                manage: !!flat.membersManage
            },
            links: {
                create: !!flat.linksCreate
            }
        };
    };

    // Aplica um preset de permissões predefinido
    const applyPermissionsPreset = (presetType: 'maps_pub' | 'witness_support' | 'view_only' | 'local_admin' | 'clear') => {
        const defaultPermissions: Record<string, boolean> = {
            mapsView: false, mapsCreate: false, mapsEdit: false, mapsDelete: false,
            witnessingView: false, witnessingCreate: false, witnessingEdit: false, witnessingDelete: false,
            s13View: false, s13Create: false, s13Edit: false, s13Delete: false,
            s12Manage: false,
            reportsView: false,
            membersInvite: false, membersManage: false,
            linksCreate: false
        };

        switch (presetType) {
            case 'maps_pub':
                setEditingPermissions({
                    ...defaultPermissions,
                    witnessingView: true
                });
                break;
            case 'witness_support':
                setEditingPermissions({
                    ...defaultPermissions,
                    witnessingView: true,
                    witnessingCreate: true,
                    witnessingEdit: true,
                    witnessingDelete: true
                });
                break;
            case 'view_only':
                setEditingPermissions({
                    ...defaultPermissions,
                    mapsView: true,
                    witnessingView: true,
                    s13View: true,
                    reportsView: true
                });
                break;
            case 'local_admin':
                setEditingPermissions({
                    mapsView: true, mapsCreate: true, mapsEdit: true, mapsDelete: true,
                    witnessingView: true, witnessingCreate: true, witnessingEdit: true, witnessingDelete: true,
                    s13View: true, s13Create: true, s13Edit: true, s13Delete: true,
                    s12Manage: true,
                    reportsView: true,
                    membersInvite: true, membersManage: true,
                    linksCreate: true
                });
                break;
            case 'clear':
                setEditingPermissions(defaultPermissions);
                break;
        }
    };

    const handleOpenPermissions = (member: any) => {
        setSelectedMemberForPermissions(member);
        
        let initialPermissions = flattenPermissions(member.permissions);

        // Auto-preenchimento inteligente (Cenário 1: apenas se não tiver salvo antes)
        const hasSavedPermissions = member.permissions && Object.keys(member.permissions).length > 0;

        if (!hasSavedPermissions) {
            if (member.role === 'ANCIAO' || member.role === 'ADMIN') {
                initialPermissions = {
                    mapsView: true, mapsCreate: true, mapsEdit: true, mapsDelete: true,
                    witnessingView: true, witnessingCreate: true, witnessingEdit: true, witnessingDelete: true,
                    s13View: true, s13Create: true, s13Edit: true, s13Delete: true,
                    s12Manage: true,
                    reportsView: true,
                    membersInvite: true, membersManage: true,
                    linksCreate: true
                };
            } else if (member.role === 'SERVO') {
                initialPermissions = {
                    mapsView: true, mapsCreate: true, mapsEdit: true, mapsDelete: true,
                    witnessingView: true, witnessingCreate: true, witnessingEdit: true, witnessingDelete: true,
                    s13View: true, s13Create: true, s13Edit: true, s13Delete: true,
                    s12Manage: true,
                    reportsView: true,
                    membersInvite: true, membersManage: false,
                    linksCreate: true
                };
            }
        }

        setEditingPermissions(initialPermissions);
        setOpenMenuId(null);
    };

    const handleSavePermissions = async () => {
        if (!selectedMemberForPermissions || !user) return;
        
        // Bloqueio de auto-edição de permissões
        if (selectedMemberForPermissions.id === user.uid) {
            toast.error(t('settings.messages.selfPermissions'));
            return;
        }

        setSavingPermissions(true);
        const structuredPermissions = bundlePermissions(editingPermissions);

        try {
            const userRef = doc(db, 'users', selectedMemberForPermissions.id);
            await updateDoc(userRef, {
                permissions: structuredPermissions,
                updatedAt: serverTimestamp()
            });

            // Registrar Log de Auditoria de Segurança no Firestore
            try {
                await addDoc(collection(db, 'security_logs'), {
                    timestamp: new Date().toISOString(),
                    type: 'SENSITIVE_DATA_ACCESS',
                    severity: 'INFO',
                    uid: user.uid,
                    email: user.email || 'N/A',
                    resource: `users/${selectedMemberForPermissions.id}`,
                    action: 'UPDATE_PERMISSIONS',
                    success: true,
                    details: {
                        targetUid: selectedMemberForPermissions.id,
                        targetEmail: selectedMemberForPermissions.email || 'N/A',
                        targetName: selectedMemberForPermissions.name || 'N/A',
                        previousPermissions: selectedMemberForPermissions.permissions || {},
                        newPermissions: structuredPermissions
                    }
                });
            } catch (logErr) {
                console.warn("[SETTINGS] Falha ao registrar log de auditoria:", logErr);
            }

            // Atualiza localmente na lista de membros para refletir imediatamente
            setMembers(prev => prev.map(m => 
                m.id === selectedMemberForPermissions.id 
                    ? { ...m, permissions: structuredPermissions } 
                    : m
            ));
            
            toast.success(t('settings.messages.permissionsSaved'));
            setSelectedMemberForPermissions(null);
            setEditingPermissions({});
        } catch (error) {
            console.error("Error saving permissions:", error);
            toast.error(t('settings.messages.permissionsError'));
        } finally {
            setSavingPermissions(false);
        }
    };

    const togglePermissionField = (field: string) => {
        setEditingPermissions((prev: any) => {
            const newValue = !prev[field];
            const updates: any = { [field]: newValue };

            // Se habilitou alguma edição/criação/exclusão, liga a visualização correspondente
            if (newValue) {
                if (['mapsCreate', 'mapsEdit', 'mapsDelete'].includes(field)) {
                    updates.mapsView = true;
                    if (field === 'mapsEdit') {
                        updates.mapsCreate = true;
                        updates.mapsDelete = true;
                    }
                }
                if (['witnessingCreate', 'witnessingEdit', 'witnessingDelete'].includes(field)) {
                    updates.witnessingView = true;
                    if (field === 'witnessingEdit') {
                        updates.witnessingCreate = true;
                        updates.witnessingDelete = true;
                    }
                }
                if (['s13Create', 's13Edit', 's13Delete'].includes(field)) {
                    updates.s13View = true;
                    if (field === 's13Edit') {
                        updates.s13Create = true;
                        updates.s13Delete = true;
                    }
                }
            } else {
                if (field === 'mapsEdit') {
                    updates.mapsCreate = false;
                    updates.mapsDelete = false;
                }
                if (field === 'witnessingEdit') {
                    updates.witnessingCreate = false;
                    updates.witnessingDelete = false;
                }
                if (field === 's13Edit') {
                    updates.s13Create = false;
                    updates.s13Delete = false;
                }
                // Se desabilitou a visualização, desliga criação/edição/exclusão da mesma categoria
                if (field === 'mapsView') {
                    updates.mapsCreate = false;
                    updates.mapsEdit = false;
                    updates.mapsDelete = false;
                }
                if (field === 'witnessingView') {
                    updates.witnessingCreate = false;
                    updates.witnessingEdit = false;
                    updates.witnessingDelete = false;
                }
                if (field === 's13View') {
                    updates.s13Create = false;
                    updates.s13Edit = false;
                    updates.s13Delete = false;
                }
            }

            return { ...prev, ...updates };
        });
    };



    const [confirmModal, setConfirmModal] = useState<{
        isOpen: boolean;
        title: string;
        message: string;
        onConfirm: () => void;
        variant?: 'danger' | 'info';
        confirmText?: string;
        cancelText?: string;
    }>({ isOpen: false, title: '', message: '', onConfirm: () => { } });

    // Delete Account Security States
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [confirmEmail, setConfirmEmail] = useState('');
    const [confirmCongName, setConfirmCongName] = useState('');
    const [actualCongName, setActualCongName] = useState<string | null>(null);
    const [actualCongCode, setActualCongCode] = useState<string>('');
    const [congNameInput, setCongNameInput] = useState('');
    const [congCategoryInput, setCongCategoryInput] = useState<'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE'>('TRADITIONAL');
    const [actualCongCategory, setActualCongCategory] = useState<'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE'>('TRADITIONAL');
    const [congTermTypeInput, setCongTermTypeInput] = useState<'city' | 'neighborhood'>('city');
    const [actualCongTermType, setActualCongTermType] = useState<'city' | 'neighborhood'>('city');
    const [savingCongSettings, setSavingCongSettings] = useState(false);
    const [isDeleting, setIsDeleting] = useState(false);

    // Close menu on click outside
    useEffect(() => {
        const handleClickOutside = () => setOpenMenuId(null);
        if (openMenuId) {
            window.addEventListener('click', handleClickOutside);
        }
        return () => window.removeEventListener('click', handleClickOutside);
    }, [openMenuId]);

    // Usuários sem congregação podem acessar Configurações para gerenciar perfil/tema/idioma/sair

    // Fetch Actual Congregation Name from Firestore: congregations/[id].name
    useEffect(() => {
        const fetchCongName = async () => {
            if (congregationId) {
                try {
                    const congRef = doc(db, "congregations", congregationId);
                    const congSnap = await getDoc(congRef);
                    if (congSnap.exists()) {
                        const congData = congSnap.data();
                        const nameVal = congData.name || '';
                        const catVal = (congData.category === 'SIGN_LANGUAGE' || congData.category === 'FOREIGN_LANGUAGE' || congData.category === 'TRADITIONAL')
                            ? congData.category
                            : 'TRADITIONAL';
                        const termTypeVal = congData.termType === 'neighborhood' ? 'neighborhood' : 'city';
                        setActualCongName(nameVal || null);
                        setActualCongCode(congData.code || '');
                        setCongNameInput(nameVal);
                        setActualCongCategory(catVal);
                        setCongCategoryInput(catVal);
                        setActualCongTermType(termTypeVal);
                        setCongTermTypeInput(termTypeVal);
                    } else {
                        setActualCongName(null);
                        setActualCongCode('');
                        setCongNameInput('');
                        setActualCongCategory('TRADITIONAL');
                        setCongCategoryInput('TRADITIONAL');
                        setActualCongTermType('city');
                        setCongTermTypeInput('city');
                    }
                } catch (error) {
                    console.error("Error fetching cong name:", error);
                    setActualCongName(null);
                    setActualCongCode('');
                }
            } else {
                setActualCongName(null);
                setActualCongCode('');
                setCongNameInput('');
                setActualCongCategory('TRADITIONAL');
                setCongCategoryInput('TRADITIONAL');
                setActualCongTermType('city');
                setCongTermTypeInput('city');
            }
        };
        fetchCongName();
    }, [congregationId]);

    useEffect(() => {
        if ((canInviteMembers || canManageMembers) && congregationId) {
            const fetchCongregationAndMembers = async () => {
                setMembersLoading(true);
                setMembersError(false);
                try {
                    // 1. Fetch Members (Only if canManageMembers)
                    let docs: any[] = [];
                    if (canManageMembers) {
                        const usersRef = collection(db, "users");
                        const q = query(usersRef, where("congregationId", "==", congregationId));
                        const querySnapshot = await getDocs(q).catch((error) => {
                            setMembersError(true);
                            throw error;
                        });
                        docs = querySnapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

                        if (!isAdminRoleGlobal) {
                            docs = docs.filter((d: any) => d.role !== 'ADMIN' && !isMasterEmail(d.email));
                        }
                    }
                    setMembers(docs);

                    // 2. Fetch Congregation for Token (Only if canInviteMembers)
                    if (canInviteMembers) {
                        const congRef = doc(db, "congregations", congregationId);
                        const congSnap = await getDoc(congRef);

                        if (congSnap.exists()) {
                            const congData = congSnap.data();
                            const invites = await getDocs(query(collection(db, 'invites'), where('congregationId', '==', congregationId)));
                            let token = invites.docs[0]?.id;

                            // Se não existe token, gera um automaticamente (apenas Ancião pode regenerar na UI)
                            if (!token && canManageMembers) {
                                const generatedToken = crypto.randomUUID();
                                await setDoc(doc(db, 'invites', generatedToken), {
                                    congregationId,
                                    createdAt: serverTimestamp()
                                });
                                token = generatedToken;
                            }

                            if (token) {
                                setInviteToken(token);
                                const baseUrl = getAppBaseUrl(Capacitor.isNativePlatform());
                                setInviteLink(`${baseUrl}/invite?token=${token}`);
                            } else if (canInviteMembers) {
                                 setInviteLink(`Erro ao carregar link. Contate o suporte: ${process.env.NEXT_PUBLIC_SUPPORT_EMAIL || ''}`);
                            }
                        }
                    }
                } catch (e: any) {
                    console.error("Error fetching settings data:", e.message || e);
                } finally {
                    setMembersLoading(false);
                }
            };
            fetchCongregationAndMembers();
        }
    }, [canInviteMembers, canManageMembers, congregationId, isAdminRoleGlobal, membersReload]);

    const handleSaveCongregationSettings = async (e: React.FormEvent) => {
        e.preventDefault();
        if ((!isAdmin && !isAdminRoleGlobal && !isElder) || !congregationId) return;

        const trimmedName = congNameInput.trim();
        if (!trimmedName) {
            toast.error(t('settings.messages.congNameRequired'));
            return;
        }

        setSavingCongSettings(true);
        try {
            const congRef = doc(db, "congregations", congregationId);
            await updateDoc(congRef, {
                name: trimmedName,
                category: congCategoryInput,
                termType: congTermTypeInput,
                updatedAt: serverTimestamp()
            });

            setActualCongName(trimmedName);
            setCongNameInput(trimmedName);
            setActualCongCategory(congCategoryInput);
            setActualCongTermType(congTermTypeInput);
            toast.success(t('settings.messages.congSaved'));
        } catch (error) {
            console.error("Error saving congregation settings:", error);
            toast.error(t('settings.messages.congError'));
        } finally {
            setSavingCongSettings(false);
        }
    };

    const handleGenerateNewToken = async () => {
        setConfirmModal({
            isOpen: true,
            title: t('settings.messages.newLinkTitle'),
            message: t('settings.messages.newLinkMessage'),
            variant: 'danger',
            onConfirm: async () => {
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
                setGeneratingToken(true);
                try {
                    const newToken = crypto.randomUUID();
                    // Troca o convite numa só escrita: os anteriores deixam de valer
                    const previous = await getDocs(query(collection(db, 'invites'), where('congregationId', '==', congregationId!)));
                    const batch = writeBatch(db);
                    previous.docs.forEach(d => batch.delete(d.ref));
                    batch.set(doc(db, 'invites', newToken), { congregationId, createdAt: serverTimestamp() });
                    await batch.commit();

                    setInviteToken(newToken);
                    const baseUrl = getAppBaseUrl(Capacitor.isNativePlatform());
                    setInviteLink(`${baseUrl}/invite?token=${newToken}`);
                    toast.success(t('settings.messages.newLinkSuccess'));
                } catch (e) {
                    console.error(e);
                    toast.error(t('settings.messages.newLinkError'));
                } finally {
                    setGeneratingToken(false);
                }
            }
        });
    };

    const handlePromote = async (uid: string, currentRole: string) => {
        setConfirmModal({
            isOpen: true,
            title: t('settings.messages.roleTitle'),
            message: t('settings.messages.roleMessage'),
            variant: 'info',
            onConfirm: async () => {
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
                try {
                    let newRole = '';
                    if (currentRole === 'ANCIAO') newRole = 'SERVO';
                    else if (currentRole === 'SERVO') newRole = 'PUBLICADOR';
                    else newRole = 'SERVO';

                    const userRef = doc(db, "users", uid);
                    await updateDoc(userRef, {
                        role: newRole,
                        updatedAt: serverTimestamp()
                    });

                    setMembers(prev => prev.map(m => m.id === uid ? { ...m, role: newRole } : m));
                    toast.success(t('settings.messages.roleSuccess'));
                } catch (e) {
                    toast.error(t('settings.messages.roleError'));
                }
            }
        });
    };

    const handleSetAnciao = async (uid: string) => {
        setConfirmModal({
            isOpen: true,
            title: t('settings.messages.elderTitle'),
            message: t('settings.messages.elderMessage'),
            variant: 'info',
            onConfirm: async () => {
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
                try {
                    const userRef = doc(db, "users", uid);
                    await updateDoc(userRef, {
                        role: 'ANCIAO',
                        updatedAt: serverTimestamp()
                    });
                    setMembers(prev => prev.map(m => m.id === uid ? { ...m, role: 'ANCIAO' } : m));
                    toast.success(t('settings.messages.elderSuccess'));
                } catch (e) {
                    toast.error(t('settings.messages.elderError'));
                }
            }
        });
    };

    const handleRemove = async (uid: string) => {
        setConfirmModal({
            isOpen: true,
            title: t('settings.messages.removeTitle'),
            message: t('settings.messages.removeMessage'),
            variant: 'danger',
            onConfirm: async () => {
                setConfirmModal(prev => ({ ...prev, isOpen: false }));
                try {
                    const userRef = doc(db, "users", uid);
                    await updateDoc(userRef, {
                        congregationId: null,
                        circuitCode: null,
                        role: 'PUBLICADOR',
                        roles: ['PUBLICADOR'],
                        permissions: {},
                        updatedAt: serverTimestamp()
                    });
                    setMembers(prev => prev.filter(m => m.id !== uid));
                    toast.success(t('settings.messages.removeSuccess'));
                } catch (e) {
                    toast.error(t('settings.messages.removeError'));
                }
            }
        });
    };

    const handleSaveProfile = async () => {
        if (!user || (!user.email && !user.uid)) return;
        setSaving(true);
        try {
            // Update name in Firestore
            const userRef = doc(db, 'users', user.uid);
            await updateDoc(userRef, {
                name: editName,
                updatedAt: serverTimestamp()
            });
            // Update display name in Auth
            await updateProfile(user, { displayName: editName });

            // If new avatar selected, upload to Firebase Storage
            if (selectedFile) {
                setUploading(true);
                const avatarRef = ref(storage, `avatars/${user.uid}`);
                await uploadBytes(avatarRef, selectedFile);
                const downloadURL = await getDownloadURL(avatarRef);
                // Update photoURL in Auth and Firestore
                await updateProfile(user, { photoURL: downloadURL });
                await updateDoc(userRef, { photoURL: downloadURL });
                setSelectedFile(null);
                setPreviewUrl(null);
            }

            setShowEditModal(false);
            toast.success(t('settings.messages.profileSaved'));
            // Reload to reflect changes
            setTimeout(() => {
                window.location.reload();
            }, 500);
        } catch (error: any) {
            console.error("Error updating profile:", error);
            toast.error(t('settings.messages.profileError', { error: error.message || t('settings.messages.tryAgain') }));
        } finally {
            setSaving(false);
            setUploading(false);
        }
    };

    const handleSignOut = async () => {
        try {
            await authLogout();
            router.push('/login');
        } catch (error) {
            console.error("Logout error:", error);
            window.location.href = '/login';
        }
    };

    useEffect(() => {
        if (!loading && !user) {
            router.push('/login');
        }
    }, [user, loading, router]);

    if (loading || !user) {
        return <SettingsSkeleton />;
    }

    return (
        <div className="min-h-screen bg-background pb-24 font-sans text-main">
            {/* Header */}
            <header className="bg-surface border-b border-surface-border sticky top-0 z-30 px-6 py-4">
                <div className="max-w-5xl mx-auto flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <div className="bg-primary p-2 rounded-xl text-white shadow-lg shadow-primary-light/30">
                            <Settings className="w-5 h-5" />
                        </div>
                        <div>
                            <h1 className="text-xl font-bold text-main tracking-tight">{t('settings.header.title')}</h1>
                            <p className="text-xs text-muted font-medium">{t('settings.header.subtitle')}</p>
                        </div>
                    </div>
                </div>
            </header>

            <main className="max-w-5xl mx-auto px-3 sm:px-6 py-6 sm:py-8 space-y-8">

                {/* General Section (All Users) */}
                <section className="space-y-4">
                    <h2 className="text-sm font-bold text-gray-400 uppercase tracking-widest pl-1">{t('settings.account.title')}</h2>
                    <div className="bg-surface p-4 sm:p-6 rounded-lg shadow-sm border border-surface-border flex flex-col md:flex-row items-start md:items-center justify-between gap-4 sm:gap-6">
                        <div className="flex items-center gap-3 sm:gap-4 w-full md:w-auto min-w-0 flex-1">
                            <div className="w-16 h-16 shrink-0 bg-background dark:bg-surface-highlight rounded-full flex items-center justify-center text-muted text-xl font-bold border-2 border-surface dark:border-surface shadow-sm ring-1 ring-surface-border cursor-pointer" onClick={() => document.getElementById('avatarInput')?.click()}>
                                {previewUrl ? (
                                    <img src={previewUrl} alt="Preview" width={64} height={64} className="rounded-full object-cover w-16 h-16" />
                                ) : user.photoURL ? (
                                    <img src={user.photoURL} alt="Avatar" width={64} height={64} className="rounded-full object-cover w-16 h-16" referrerPolicy="no-referrer" />
                                ) : (
                                    <User className="w-8 h-8" />
                                )}
                            </div>
                            <input type="file" accept="image/*" id="avatarInput" className="hidden" onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                    setSelectedFile(file);
                                    setPreviewUrl(URL.createObjectURL(file));
                                    setEditName(profileName || user.displayName || '');
                                    setShowEditModal(true);
                                    e.target.value = '';
                                }
                            }} />
                            <div className="min-w-0 flex-1">
                                <h3 className="text-lg font-bold text-main">{profileName || user.displayName || t('settings.account.defaultUser')}</h3>
                                <p className="text-muted text-[11px] sm:text-sm truncate" title={user.email || ''}>{user.email}</p>
                                {actualCongName && (
                                    <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-primary">
                                        <Building2 className="w-3.5 h-3.5 shrink-0" />
                                        <span>{actualCongName}</span>
                                    </div>
                                )}
                                <div className="mt-1.5 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-primary-dark dark:text-primary-light">
                                    <Shield className="w-3.5 h-3.5 shrink-0" />
                                    {(() => {
                                        switch (role) {
                                            case 'ADMIN': return t('settings.account.roles.admin');
                                            case 'SC': return t('settings.admin.roleBadges.SC');
                                            case 'ANCIAO': return t('settings.account.roles.elder');
                                            case 'SERVO': return t('settings.account.roles.servant');
                                            default: return t('settings.account.roles.publisher');
                                        }
                                    })()}
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-col gap-2 w-full md:w-auto">
                            <button
                                onClick={() => {
                                    setEditName(profileName || user.displayName || '');
                                    setShowEditModal(true);
                                }}
                                className="bg-surface hover:bg-background text-main border border-surface-border font-bold py-3 px-6 rounded-lg flex items-center gap-2 transition-colors justify-center"
                            >
                                <Pencil className="w-5 h-5" />
                                {t('settings.account.editProfile')}
                            </button>
                            <button
                                onClick={handleSignOut}
                                className="bg-red-50 hover:bg-red-100 text-red-600 dark:bg-red-900/20 dark:hover:bg-red-900/40 dark:text-red-400 font-bold py-3 px-6 rounded-lg flex items-center gap-2 transition-colors justify-center"
                            >
                                <LogOut className="w-5 h-5" />
                                {t('settings.account.signOut')}
                            </button>
                        </div>
                    </div>
                </section>

                {/* Appearance Settings */}
                <section className="space-y-4">
                    <h2 className="text-sm font-bold text-muted uppercase tracking-widest pl-1">{t('settings.appearance.title')}</h2>
                    <div className="bg-surface p-6 rounded-lg shadow-sm border border-surface-border space-y-6">

                        {/* Theme Selection */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="flex items-center gap-4">
                                <div className="p-3 bg-primary-light/50 text-primary dark:bg-primary-dark/30 dark:text-primary-light rounded-xl">
                                    {themeMode === 'light' ? <Sun className="w-6 h-6" /> :
                                        themeMode === 'dark' ? <Moon className="w-6 h-6" /> :
                                            themeMode === 'auto' ? <Clock className="w-6 h-6" /> :
                                                <Smartphone className="w-6 h-6" />}
                                </div>
                                <div>
                                    <h3 className="font-bold text-main">{t('settings.theme.title')}</h3>
                                    <p className="text-sm text-muted">{t('settings.theme.description')}</p>
                                </div>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-background rounded-lg p-1 w-full sm:w-auto">
                                <button
                                    type="button"
                                    onClick={() => changeTheme('light')}
                                    className={`px-3 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${themeMode === 'light' ? 'bg-surface text-main shadow-sm' : 'text-muted hover:text-main'}`}
                                >
                                    <Sun className="w-4 h-4" />
                                    {t('settings.theme.light')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => changeTheme('dark')}
                                    className={`px-3 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${themeMode === 'dark' ? 'bg-surface text-main shadow-sm' : 'text-muted hover:text-main'}`}
                                >
                                    <Moon className="w-4 h-4" />
                                    <span>{t('settings.theme.dark')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => changeTheme('auto')}
                                    className={`px-3 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${themeMode === 'auto' ? 'bg-surface text-main shadow-sm' : 'text-muted hover:text-main'}`}
                                >
                                    <Clock className="w-4 h-4" />
                                    <span>{t('settings.theme.auto')}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => changeTheme('system')}
                                    className={`px-3 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-2 ${themeMode === 'system' ? 'bg-surface text-main shadow-sm' : 'text-muted hover:text-main'}`}
                                >
                                    <Smartphone className="w-4 h-4" />
                                    <span>{t('settings.theme.system')}</span>
                                </button>
                            </div>
                        </div>

                        <hr className="border-surface-border" />

                        {/* Language Selector */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="flex items-center gap-4">
                                <div className="p-3 bg-primary-light/50 text-primary dark:bg-primary-dark/30 dark:text-primary-light rounded-xl">
                                    <Globe className="w-6 h-6" />
                                </div>
                                <div>
                                    <h3 className="font-bold text-main">{t('settings.language.title')}</h3>
                                    <p className="text-sm text-muted">{t('settings.language.description')}</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsLanguageModalOpen(true)}
                                aria-haspopup="dialog"
                                aria-label={`${t('settings.language.label')}: ${LOCALE_LABELS[locale]}`}
                                className="flex items-center gap-2 bg-background hover:bg-surface border border-surface-border px-4 py-2 rounded-xl text-sm font-bold text-main transition-all self-end sm:self-auto"
                            >
                                <span>{LOCALE_LABELS[locale]}</span>
                                <ChevronDown className="w-4 h-4 text-muted" />
                            </button>
                        </div>
                        <LanguagePickerModal
                            isOpen={isLanguageModalOpen}
                            onClose={() => setIsLanguageModalOpen(false)}
                            onSelect={changeLanguage}
                        />

                        <hr className="border-surface-border" />

                        {/* Text Size */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="flex items-center gap-4">
                                <div className="p-3 bg-primary-light/50 text-primary dark:bg-primary-dark/30 dark:text-primary-light rounded-xl">
                                    <Type className="w-6 h-6" />
                                </div>
                                <div>
                                    <h3 className="font-bold text-main">{t('settings.textSize.title')}</h3>
                                    <p className="text-sm text-muted">{t('settings.textSize.description')}</p>
                                </div>
                            </div>
                            <div className="flex items-center gap-3 bg-background rounded-xl p-1 self-end sm:self-auto">
                                <button onClick={() => changeTextSize(-1)} className="p-2 hover:bg-surface rounded-lg shadow-sm transition-all text-muted hover:text-main" title={t('settings.textSize.decrease')}><Minus className="w-4 h-4" /></button>
                                <span className="font-bold w-12 text-center select-none text-main">{textSize}px</span>
                                <button onClick={() => changeTextSize(1)} className="p-2 hover:bg-surface rounded-lg shadow-sm transition-all text-muted hover:text-main" title={t('settings.textSize.increase')}><Plus className="w-4 h-4" /></button>
                            </div>
                        </div>

                        <hr className="border-surface-border" />

                        {/* Display Scale */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                            <div className="flex items-center gap-4">
                                <div className="p-3 bg-primary-light/50 text-primary dark:bg-primary-dark/30 dark:text-primary-light rounded-xl">
                                    <Monitor className="w-6 h-6" />
                                </div>
                                <div>
                                    <h3 className="font-bold text-main">{t('settings.displayScale.title')}</h3>
                                    <p className="text-sm text-muted">{t('settings.displayScale.description')}</p>
                                </div>
                            </div>
                            <div className="flex items-center gap-3 bg-background rounded-xl p-1 self-end sm:self-auto">
                                <button onClick={() => changeScale(-0.05)} className="p-2 hover:bg-surface rounded-lg shadow-sm transition-all text-muted hover:text-main" title={t('settings.textSize.decrease')}><Minus className="w-4 h-4" /></button>
                                <span className="font-bold w-14 text-center select-none text-main">{Math.round(displayScale * 100)}%</span>
                                <button onClick={() => changeScale(0.05)} className="p-2 hover:bg-surface rounded-lg shadow-sm transition-all text-muted hover:text-main" title={t('settings.textSize.increase')}><Plus className="w-4 h-4" /></button>
                            </div>
                        </div>
                    </div>
                </section>


                {/* Edit Profile Modal */}
                {showEditModal && (
                    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
                        <div className="flex min-h-full items-center justify-center p-4 sm:p-6">
                            <div className="bg-surface border border-surface-border rounded-xl w-full max-w-sm p-6 shadow-2xl animate-in zoom-in-95 duration-200 text-center my-8">
                                <div className="flex justify-between items-start mb-6">
                                    <div>
                                        <h2 className="text-2xl font-bold text-main tracking-tight">{t('settings.account.editModal.title')}</h2>
                                        <p className="text-sm text-muted font-medium tracking-tight">{t('settings.account.editModal.subtitle')}</p>
                                    </div>
                                    <button onClick={() => { setShowEditModal(false); setSelectedFile(null); setPreviewUrl(null); }} className="p-2 hover:bg-background rounded-full transition-colors">
                                        <X className="w-6 h-6 text-muted" />
                                    </button>
                                </div>

                                <div className="space-y-6">
                                    {previewUrl && (
                                        <img src={previewUrl} alt="" width={96} height={96} className="mx-auto rounded-full object-cover w-24 h-24" />
                                    )}
                                    <div className="space-y-1.5">
                                        <label className="text-[10px] font-bold text-muted uppercase tracking-widest ml-1">{t('settings.account.editModal.displayNameLabel')}</label>
                                        <input
                                            type="text"
                                            value={editName}
                                            onChange={(e) => setEditName(e.target.value)}
                                            className="w-full bg-background border border-surface-border rounded-lg py-3 px-4 text-sm font-bold focus:ring-2 focus:ring-primary/20 focus:border-primary text-main transition-all"
                                            placeholder={t('settings.account.editModal.displayNamePlaceholder')}
                                        />
                                    </div>

                                    <button
                                        onClick={handleSaveProfile}
                                        disabled={saving}
                                        className="w-full bg-primary hover:bg-primary-dark text-white font-bold py-4 rounded-lg shadow-xl shadow-primary-light/30 transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2"
                                    >
                                        {saving ? <Loader2 className="w-5 h-5 animate-spin" /> : t('settings.account.editModal.saveChanges')}
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                )}



                {/* Servant Section (Invite & Registry) */}
                {canInviteMembers && (
                    <>
                        <hr className="border-surface-border" />
                        {!!congregationId && (
                        <>
                        <section className="space-y-4 animate-in slide-in-from-bottom-5 fade-in duration-500">
                            <div className="flex items-center gap-2 text-primary dark:text-primary-light mb-2">
                                <FileText className="w-5 h-5" />
                                <h2 className="text-sm font-bold uppercase tracking-widest">{t('settings.registry.title')}</h2>
                            </div>


                        </section>

                        <section className="space-y-4 animate-in slide-in-from-bottom-5 fade-in duration-500">
                            {/* Invite Link (Visible to Elders/Servants) */}
                            <div className="bg-surface p-6 rounded-lg shadow-sm border border-surface-border">
                                <div className="flex items-center gap-3 mb-4">
                                    <div className="p-2 bg-primary-light/50 rounded-lg text-primary dark:bg-primary-dark/30 dark:text-primary-light">
                                        <Users className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <h3 className="font-bold text-main">{t('settings.registry.inviteTitle')}</h3>
                                        <p className="text-xs text-muted">{t('settings.registry.inviteDescription')}</p>
                                    </div>
                                </div>
                                <div className="flex gap-2">
                                    <code className="flex-1 bg-background p-3 rounded-lg text-xs font-mono text-muted truncate border border-surface-border">
                                        {inviteLink}
                                    </code>
                                    <button
                                        onClick={() => {
                                            navigator.clipboard.writeText(inviteLink);
                                            toast.success(t('settings.registry.copiedToast'));
                                        }}
                                        className="bg-primary hover:bg-primary-dark text-white font-bold px-4 rounded-lg text-xs uppercase tracking-wider transition-colors shadow-lg shadow-primary-light/20"
                                    >
                                        {t('settings.registry.copy')}
                                    </button>
                                </div>
                                {canManageMembers && (
                                    <div className="mt-3 flex justify-end">
                                        <button
                                            onClick={handleGenerateNewToken}
                                            disabled={generatingToken}
                                            className="text-[10px] text-red-500 hover:text-red-600 font-bold uppercase tracking-wider flex items-center gap-1"
                                        >
                                            {generatingToken ? <Loader2 className="w-3 h-3 animate-spin" /> : <Shield className="w-3 h-3" />}
                                            {t('settings.registry.generateNewKey')}
                                        </button>
                                    </div>
                                )}
                            </div>
                        </section>
                        </>
                        )}
                    </>
                )}

                {/* Congregation Settings Section (Admins and Elders only) */}
                {(isAdmin || isAdminRoleGlobal || isElder) && congregationId && (
                    <>
                        <hr className="border-surface-border" />

                        <section className="space-y-4 animate-in slide-in-from-bottom-5 fade-in duration-500">
                            <div className="flex items-center gap-2 text-primary dark:text-primary-light mb-2">
                                <Building2 className="w-5 h-5 shrink-0" />
                                <h2 className="text-sm font-bold uppercase tracking-widest">
                                    {t('settings.congregation.title')}
                                </h2>
                            </div>

                            <form onSubmit={handleSaveCongregationSettings} className="bg-surface p-6 rounded-lg shadow-sm border border-surface-border space-y-4">
                                <div>
                                    <label htmlFor="cong-name-input" className="block text-xs font-bold text-muted uppercase tracking-wider mb-1.5">
                                        {t('settings.congregation.nameLabel')}
                                    </label>
                                    <input
                                        id="cong-name-input"
                                        type="text"
                                        value={congNameInput}
                                        onChange={(e) => setCongNameInput(e.target.value)}
                                        placeholder={t('settings.congregation.namePlaceholder')}
                                        className="w-full bg-background border border-surface-border rounded-lg px-3.5 py-2.5 text-sm text-main focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                                    />
                                </div>

                                <div>
                                    <label htmlFor="cong-code-input" className="block text-xs font-bold text-muted uppercase tracking-wider mb-1.5">
                                        {t('admin.congregations.modal.codeLabel')}
                                    </label>
                                    <input
                                        id="cong-code-input"
                                        type="text"
                                        value={actualCongCode || '—'}
                                        disabled
                                        readOnly
                                        className="w-full bg-background/60 border border-surface-border rounded-lg px-3.5 py-2.5 text-sm font-mono text-muted cursor-not-allowed opacity-75"
                                    />
                                </div>

                                <div>
                                    <label htmlFor="cong-category-select" className="block text-xs font-bold text-muted uppercase tracking-wider mb-1.5">
                                        {t('settings.congregation.typeLabel')}
                                    </label>
                                    <select
                                        id="cong-category-select"
                                        disabled
                                        value={congCategoryInput}
                                        onChange={(e) => setCongCategoryInput(e.target.value as 'TRADITIONAL' | 'SIGN_LANGUAGE' | 'FOREIGN_LANGUAGE')}
                                        className="w-full bg-background border border-surface-border rounded-lg px-3.5 py-2.5 text-sm text-main opacity-70 cursor-not-allowed"
                                    >
                                        <option value="TRADITIONAL">{t('settings.congregation.types.traditional')}</option>
                                        <option value="SIGN_LANGUAGE">{t('settings.congregation.types.signLanguage')}</option>
                                        <option value="FOREIGN_LANGUAGE">{t('settings.congregation.types.foreignLanguage')}</option>
                                    </select>
                                </div>

                                <div>
                                    <label htmlFor="cong-term-type-select" className="block text-xs font-bold text-muted uppercase tracking-wider mb-1.5">
                                        {t('settings.congregation.groupingLabel')}
                                    </label>
                                    <select
                                        id="cong-term-type-select"
                                        value={congTermTypeInput}
                                        onChange={(e) => setCongTermTypeInput(e.target.value as 'city' | 'neighborhood')}
                                        className="w-full bg-background border border-surface-border rounded-lg px-3.5 py-2.5 text-sm text-main focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
                                    >
                                        <option value="city">{t('settings.congregation.grouping.cities')}</option>
                                        <option value="neighborhood">{t('settings.congregation.grouping.neighborhoods')}</option>
                                    </select>
                                </div>

                                <div className="pt-2 flex justify-end">
                                    <button
                                        type="submit"
                                        disabled={savingCongSettings || (congNameInput.trim() === (actualCongName || '') && congCategoryInput === actualCongCategory && congTermTypeInput === actualCongTermType)}
                                        className="bg-primary hover:bg-primary-dark disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold px-5 py-2.5 rounded-lg text-xs uppercase tracking-wider transition-colors flex items-center gap-2 shadow-lg shadow-primary-light/20"
                                    >
                                        {savingCongSettings ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                                        {t('common.save')}
                                    </button>
                                </div>
                            </form>
                        </section>
                    </>
                )}

                {/* Admin Section (Elders only) */}
                {canManageMembers && (
                    <>
                        <hr className="border-surface-border" />

                        <section className="space-y-4 animate-in slide-in-from-bottom-5 fade-in duration-500">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-primary dark:text-primary-light mb-2">
                                <div className="flex items-center gap-2">
                                    <Shield className="w-5 h-5 shrink-0" />
                                    <h2 className="text-sm font-bold uppercase tracking-widest">
                                        {t('settings.admin.title')}
                                    </h2>
                                </div>
                                {actualCongName && (
                                    <span 
                                        title={actualCongName}
                                        className="normal-case tracking-normal px-2.5 py-1 text-[10px] sm:text-[11px] font-bold rounded-full bg-surface-border text-main border border-surface-border flex items-center gap-1.5 max-w-full w-fit"
                                    >
                                        <Building2 className="w-3 h-3 text-primary shrink-0" />
                                        <span className="">{actualCongName}</span>
                                    </span>
                                )}
                            </div>

                            {/* Member Management */}
                            {!!congregationId && (
                            <div className="bg-surface p-6 rounded-lg shadow-sm border border-surface-border mb-6">
                                <div className="flex items-center justify-between mb-4">
                                    <div className="flex items-center gap-3">
                                        <div className="p-2 bg-primary-light/50 rounded-lg text-primary dark:bg-primary-dark/30 dark:text-primary-light">
                                            <Shield className="w-5 h-5" />
                                        </div>
                                        <div>
                                            <h3 className="font-bold text-main">{t('settings.admin.membersTitle')}</h3>
                                            <p className="text-xs text-muted">
                                                {!membersError && (members.length === 1
                                                    ? t('settings.admin.memberCountSingular', { count: members.length })
                                                    : t('settings.admin.memberCountPlural', { count: members.length }))}
                                            </p>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => window.location.reload()} // Lazy refresh
                                        className="p-2 hover:bg-background rounded-full text-muted"
                                    >
                                        <Loader2 className={`w-4 h-4 ${membersLoading ? 'animate-spin' : ''}`} />
                                    </button>
                                </div>

                                <div className="space-y-3">
                                    {members.map(member => {
                                        return (
                                            <div key={member.id} className="flex items-center justify-between gap-2 p-3 bg-background rounded-lg border border-surface-border">
                                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                                    <div className="w-10 h-10 shrink-0 bg-surface rounded-full flex items-center justify-center text-muted font-bold border border-surface-border shadow-sm">
                                                        {member.photoURL ? <img src={member.photoURL} alt={member.name || 'Avatar'} width={40} height={40} className="rounded-full object-cover w-10 h-10" referrerPolicy="no-referrer" /> : <User className="w-5 h-5" />}
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <h4 className="font-bold text-sm text-main">{member.name || member.email?.split('@')[0]}</h4>
                                                        <div className="flex flex-col items-start gap-1 mt-0.5 min-w-0">
                                                            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-md max-w-full truncate bg-surface-border text-muted dark:bg-surface-border">
                                                                {t(`settings.admin.roleBadges.${resolveRole(member.role, isMasterEmail(member.email))}`)}
                                                            </span>
                                                            <span className="text-[11px] text-muted truncate w-full" title={member.email || ''}>{member.email}</span>
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Actions - Only Elders can manage, Admin manages everyone */}
                                                {(isAdminRoleGlobal || (isElder && member.role !== 'ADMIN' && member.role !== 'SC')) && member.id !== user?.uid && (
                                                    <div className="relative shrink-0">
                                                        <button
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setOpenMenuId(openMenuId === member.id ? null : member.id);
                                                            }}
                                                            className="p-2 text-muted hover:text-main hover:bg-surface rounded-full transition-colors"
                                                        >
                                                            <MoreVertical className="w-5 h-5" />
                                                        </button>

                                                        <ActionSheetModal
                                                            isOpen={openMenuId === member.id}
                                                            onClose={() => setOpenMenuId(null)}
                                                            title={member.name || member.email}
                                                        >
                                                            {/* Permissões: apenas para Publicador (Admin, Ancião e Servo herdam acesso total) */}
                                                            {(!member.role || member.role === 'PUBLICADOR') && (
                                                                <button
                                                                    onClick={() => handleOpenPermissions(member)}
                                                                    className="flex items-center gap-3.5 px-4 py-3.5 text-sm font-bold text-main hover:bg-background rounded-xl transition-colors w-full text-left"
                                                                >
                                                                    <Key className="w-5 h-5 text-primary shrink-0" />
                                                                    {t('settings.admin.actions.permissions')}
                                                                </button>
                                                            )}

                                                            {/* Promover/Rebaixar (não aplicável a SC ou ADMIN) */}
                                                            {member.role !== 'SC' && member.role !== 'ADMIN' && (
                                                                <button
                                                                    onClick={() => handlePromote(member.id, member.role)}
                                                                    className={`flex items-center gap-3.5 px-4 py-3.5 text-sm font-bold rounded-xl transition-colors w-full text-left ${member.role === 'SERVO' ? 'text-orange-600 hover:bg-orange-50 dark:hover:bg-orange-900/20' : 'text-primary hover:bg-primary-light/50 dark:hover:bg-primary-dark/30'}`}
                                                                >
                                                                    <Shield className="w-5 h-5 shrink-0" />
                                                                    {member.role === 'ANCIAO' ? t('settings.admin.actions.demoteToServant') :
                                                                        member.role === 'SERVO' ? t('settings.admin.actions.demoteToPublisher') :
                                                                            t('settings.admin.actions.promoteToServant')}
                                                                </button>
                                                            )}

                                                            {/* Promover a Ancião (o menu já é restrito a ancião, SC e admin) */}
                                                            {member.role === 'SERVO' && (
                                                                <button
                                                                    onClick={() => {
                                                                        handleSetAnciao(member.id);
                                                                        setOpenMenuId(null);
                                                                    }}
                                                                    className="flex items-center gap-3.5 px-4 py-3.5 text-sm font-bold text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20 rounded-xl transition-colors w-full text-left"
                                                                >
                                                                    <Shield className="w-5 h-5 shrink-0" />
                                                                    {t('settings.admin.actions.promoteToElder')}
                                                                </button>
                                                            )}

                                                            {/* Remover da Congregação (um ancião precisa ser rebaixado antes) */}
                                                            {(isAdminRoleGlobal || member.role !== 'ANCIAO') && (
                                                                <button
                                                                    onClick={() => handleRemove(member.id)}
                                                                    className="flex items-center gap-3.5 px-4 py-3.5 text-sm font-bold text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl transition-colors w-full text-left"
                                                                >
                                                                    <UserMinus className="w-5 h-5 shrink-0" />
                                                                    {t('settings.admin.actions.removeFromCongregation')}
                                                                </button>
                                                            )}
                                                        </ActionSheetModal>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                    {membersError && !membersLoading && (
                                        <div role="alert" className="text-center py-4 text-sm text-red-600 dark:text-red-400">
                                            <p>{t('settings.admin.loadError')}</p>
                                            <button type="button" onClick={() => setMembersReload(n => n + 1)} className="mt-2 font-bold underline">
                                                {t('settings.admin.retry')}
                                            </button>
                                        </div>
                                    )}
                                    {members.length === 0 && !membersLoading && !membersError && (
                                        <div className="text-center py-4 text-muted text-sm">{t('settings.admin.noMembers')}</div>
                                    )}
                                </div>
                            </div>
                            )}

                            {/* Admin & Circuit Overseer - Congregations */}
                            {(isAdminRoleGlobal || isCircuitOverseer) && (
                                <div className="bg-surface p-6 rounded-lg shadow-sm border border-surface-border mb-6 relative overflow-hidden group">
                                    <div className="absolute top-0 right-0 p-4 opacity-10 group-hover:opacity-20 transition-opacity">
                                        <Building2 className="w-24 h-24 text-primary" />
                                    </div>
                                    <div className="flex items-center gap-3 mb-4">
                                        <div className="p-2 bg-primary-light/50 rounded-lg text-primary dark:bg-primary-dark/30 dark:text-primary-light">
                                            <Shield className="w-5 h-5" />
                                        </div>
                                        <div>
                                            <h3 className="font-bold text-main">{t('settings.admin.global.title')}</h3>
                                            <p className="text-xs text-muted">{t('settings.admin.global.subtitle')}</p>
                                        </div>
                                    </div>
                                    <p className="text-sm text-muted mb-4">{t('settings.admin.global.description')}</p>
                                    <div className="flex flex-wrap gap-3">
                                        <Link
                                            href="/admin/congregations"
                                            className="inline-block bg-primary hover:bg-primary-dark text-white font-bold py-2 px-4 rounded-lg transition-colors shadow-lg shadow-primary-light/20 flex items-center gap-2"
                                        >
                                            <Building2 className="w-4 h-4" />
                                            {t('settings.admin.global.congregations')}
                                        </Link>
                                        {isAdminRoleGlobal && (
                                            <Link
                                                href="/admin/circuits"
                                                className="inline-block bg-background hover:bg-primary-light/50 dark:hover:bg-primary-dark/30 text-primary border border-surface-border font-bold py-2 px-4 rounded-lg transition-colors shadow-sm flex items-center gap-2"
                                            >
                                                <Globe className="w-4 h-4" />
                                                {t('settings.admin.global.circuits')}
                                            </Link>
                                        )}
                                        <Link
                                            href="/admin/users"
                                            className="inline-block bg-background hover:bg-primary-light/50 dark:hover:bg-primary-dark/30 text-primary border border-surface-border font-bold py-2 px-4 rounded-lg transition-colors shadow-sm flex items-center gap-2"
                                        >
                                            <Users className="w-4 h-4" />
                                            {t('settings.admin.global.members')}
                                        </Link>
                                        {role !== 'SC' && (
                                            <>
                                                <Link
                                                    href="/orphaned-data"
                                                    className="inline-block bg-background hover:bg-primary-light/50 dark:hover:bg-primary-dark/30 text-primary border border-surface-border font-bold py-2 px-4 rounded-lg transition-colors shadow-sm flex items-center gap-2"
                                                >
                                                    <Database className="w-4 h-4" />
                                                    {t('settings.admin.global.orphanedData')}
                                                </Link>
                                                <Link
                                                    href="/admin/bugs"
                                                    className="inline-block bg-background hover:bg-orange-50 dark:hover:bg-orange-950/20 text-orange-600 border border-orange-200 dark:border-orange-900/30 font-bold py-2 px-4 rounded-lg transition-colors shadow-sm flex items-center gap-2"
                                                >
                                                    <Bug className="w-4 h-4" />
                                                    {t('settings.admin.global.bugReports')}
                                                </Link>
                                                <Link
                                                    href="/admin/logs"
                                                    className="inline-block bg-background hover:bg-blue-50 dark:hover:bg-blue-950/20 text-blue-600 border border-blue-200 dark:border-blue-900/30 font-bold py-2 px-4 rounded-lg transition-colors shadow-sm flex items-center gap-2"
                                                >
                                                    <Terminal className="w-4 h-4" />
                                                    {t('settings.admin.global.systemLogs')}
                                                </Link>
                                            </>
                                        )}
                                    </div>

                                </div>
                            )}
                        </section>
                    </>
                )}

                {/* About & Legal Section */}
                <section className="space-y-4">
                    <h2 className="text-sm font-bold text-muted uppercase tracking-widest pl-1">{t('settings.legal.title')}</h2>
                    <div className="bg-surface p-2 rounded-lg shadow-sm border border-surface-border">
                        <Link prefetch={false} href="/legal/terms" className="flex items-center justify-between p-4 hover:bg-background rounded-lg transition-colors group">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg text-gray-500">
                                    <FileText className="w-5 h-5" />
                                </div>
                                <span className="font-bold text-sm text-main">{t('settings.legal.terms')}</span>
                            </div>
                            <Eye className="w-4 h-4 text-muted group-hover:text-primary transition-colors" />
                        </Link>

                        <Link prefetch={false} href="/legal/data-usage" className="flex items-center justify-between p-4 hover:bg-background rounded-lg transition-colors group">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg text-gray-500">
                                    <Database className="w-5 h-5" />
                                </div>
                                <span className="font-bold text-sm text-main">{t('settings.legal.dataUsage')}</span>
                            </div>
                            <Eye className="w-4 h-4 text-muted group-hover:text-primary transition-colors" />
                        </Link>
                        <Link prefetch={false} href="/legal/user-commitment" className="flex items-center justify-between p-4 hover:bg-background rounded-lg transition-colors group">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg text-gray-500">
                                    <User className="w-5 h-5" />
                                </div>
                                <span className="font-bold text-sm text-main">{t('settings.legal.userCommitment')}</span>
                            </div>
                            <Eye className="w-4 h-4 text-muted group-hover:text-primary transition-colors" />
                        </Link>
                        <Link prefetch={false} href="/legal/privacy" className="flex items-center justify-between p-4 hover:bg-background rounded-lg transition-colors group">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg text-gray-500">
                                    <Shield className="w-5 h-5" />
                                </div>
                                <span className="font-bold text-sm text-main">{t('settings.legal.privacy')}</span>
                            </div>
                            <Eye className="w-4 h-4 text-muted group-hover:text-primary transition-colors" />
                        </Link>
                        <a href={`mailto:${process.env.NEXT_PUBLIC_SUPPORT_EMAIL || ''}`} className="flex items-center justify-between p-4 hover:bg-background rounded-lg transition-colors group">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg text-gray-500">
                                    <Mail className="w-5 h-5" />
                                </div>
                                <span className="font-bold text-sm text-main">{t('settings.legal.contactDpo')}</span>
                            </div>
                            <Eye className="w-4 h-4 text-muted group-hover:text-primary transition-colors" />
                        </a>

                        <hr className="border-surface-border my-2" />

                        <Link prefetch={false} href="/legal/open-source" className="flex items-center justify-between p-4 hover:bg-background rounded-lg transition-colors group">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg text-gray-500">
                                    <Scale className="w-5 h-5" />
                                </div>
                                <span className="font-bold text-sm text-main">{t('settings.legal.openSource')}</span>
                            </div>
                            <Eye className="w-4 h-4 text-muted group-hover:text-primary transition-colors" />
                        </Link>

                        <Link prefetch={false} href="/legal/about" className="flex items-center justify-between p-4 hover:bg-background rounded-lg transition-colors group">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg text-gray-500">
                                    <Info className="w-5 h-5" />
                                </div>
                                <span className="font-bold text-sm text-main">{t('settings.legal.about')}</span>
                            </div>
                            <Eye className="w-4 h-4 text-muted group-hover:text-primary transition-colors" />
                        </Link>
                        <Link prefetch={false} href="/legal/contact" className="flex items-center justify-between p-4 hover:bg-background rounded-lg transition-colors group">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-gray-100 dark:bg-gray-800 rounded-lg text-gray-500">
                                    <Mail className="w-5 h-5" />
                                </div>
                                <span className="font-bold text-sm text-main">{t('settings.legal.contactSupport')}</span>
                            </div>
                            <Eye className="w-4 h-4 text-muted group-hover:text-primary transition-colors" />
                        </Link>
                    </div>
                </section>

                {/* Danger Zone */}
                <section className="space-y-4">
                    <button
                        onClick={() => setShowDangerZone(!showDangerZone)}
                        className="w-full flex items-center justify-between text-sm font-bold text-red-500 uppercase tracking-widest pl-1 hover:opacity-80 transition-all"
                    >
                        <span>{t('settings.dangerZone.title')}</span>
                        <ChevronDown className={`w-4 h-4 transition-transform duration-300 ${showDangerZone ? 'rotate-180' : ''}`} />
                    </button>

                    {showDangerZone && (
                        <div className="bg-red-50 dark:bg-red-900/10 p-6 rounded-lg shadow-sm border border-red-100 dark:border-red-900/30 animate-in slide-in-from-top-2 duration-300">
                            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 justify-between">
                                <div className="space-y-1">
                                    <h3 className="font-bold text-red-700 dark:text-red-400">{t('settings.dangerZone.deleteTitle')}</h3>
                                    <p className="text-xs text-red-600/70 dark:text-red-400/70 max-w-sm">
                                        {t('settings.dangerZone.deleteDescription')}
                                    </p>
                                </div>
                                <button
                                    onClick={() => {
                                        setIsDeleteModalOpen(true);
                                        setConfirmEmail('');
                                        setConfirmCongName('');
                                    }}
                                    className="bg-red-600 hover:bg-red-700 text-white font-bold py-3 px-6 rounded-lg flex items-center gap-2 transition-colors shadow-lg shadow-red-600/20 whitespace-nowrap"
                                >
                                    <Trash2 className="w-4 h-4" />
                                    {t('settings.dangerZone.deleteButton')}
                                </button>
                            </div>
                        </div>
                    )}
                </section>

                <div className="pt-8 pb-12 flex flex-col items-center gap-4">
                    <a
                        href="https://github.com/campobranco/campobranco"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group flex flex-col items-center gap-2 opacity-60 hover:opacity-100 transition-all duration-300"
                    >
                        <div className="flex items-center gap-1.5 text-main">
                            <Github className="w-4 h-4" />
                            <span className="text-xs font-semibold">{t('settings.footer.openSourceProject')} <span className="text-[10px] opacity-60 font-normal">(MIT)</span></span>
                        </div>

                        <img
                            src="https://img.shields.io/github/stars/campobranco/campobranco?style=social"
                            alt="GitHub Repo stars"
                            style={{ width: 'auto', height: '20px' }}
                            className="grayscale group-hover:grayscale-0 transition-all duration-300"
                        />
                    </a>

                    <a 
                        href="https://www.gitguard.com.br/paulojacomelli" 
                        target="_blank" 
                        rel="noopener noreferrer"
                        className="opacity-60 hover:opacity-100 transition-opacity mt-1"
                    >
                        <img 
                            src="https://img.shields.io/badge/Secured%20by-GitGuard-success?style=flat-square" 
                            alt="Secured by GitGuard" 
                            className="h-5 grayscale hover:grayscale-0 transition-all duration-300"
                        />
                    </a>

                    <p className="text-[10px] font-bold text-muted uppercase tracking-[0.2em] opacity-30 hover:opacity-100 transition-opacity">
                        Campo Branco v{APP_VERSION}
                    </p>
                </div>
            </main>

            {/* Bottom Navigation */}
            <BottomNav />

            {/* Confirmation Modal (Generic) */}
            <ConfirmationModal
                isOpen={confirmModal.isOpen}
                onClose={() => setConfirmModal(prev => ({ ...prev, isOpen: false }))}
                onConfirm={confirmModal.onConfirm}
                title={confirmModal.title}
                description={confirmModal.message}
                variant={confirmModal.variant}
                confirmText={confirmModal.confirmText}
                cancelText={confirmModal.cancelText}
            />

            {/* Delete Account Modal (Enhanced Security) */}
            {isDeleteModalOpen && (
                <div className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-in fade-in duration-300">
                    <div className="bg-surface rounded-2xl w-full max-w-md p-8 shadow-2xl animate-in zoom-in-95 duration-300 relative border border-surface-border">
                        <button
                            onClick={() => setIsDeleteModalOpen(false)}
                            className="absolute top-4 right-4 p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-full transition-colors"
                        >
                            <X className="w-5 h-5 text-muted" />
                        </button>

                        <div className="flex justify-center mb-6">
                            <div className="w-20 h-20 rounded-full bg-red-50 dark:bg-red-900/20 flex items-center justify-center text-red-500">
                                <AlertCircle className="w-10 h-10" />
                            </div>
                        </div>

                        <h2 className="text-2xl font-bold text-main text-center mb-3">{t('settings.deleteModal.title')}</h2>
                        <p className="text-muted text-center mb-8 text-sm leading-relaxed">
                            {t('settings.deleteModal.description')}
                        </p>

                        <div className="space-y-5 mb-8">
                            <div>
                                <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 ml-1">{t('settings.deleteModal.emailLabel')}</label>
                                <input
                                    type="email"
                                    value={confirmEmail}
                                    onChange={(e) => setConfirmEmail(e.target.value)}
                                    placeholder={user?.email ?? undefined}
                                    className="w-full bg-background border border-surface-border rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/50 transition-all"
                                />
                            </div>

                            {!!congregationId && actualCongName && (
                                <div>
                                    <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-2 ml-1">{t('settings.deleteModal.congLabel')}</label>
                                    <input
                                        type="text"
                                        value={confirmCongName}
                                        onChange={(e) => setConfirmCongName(e.target.value)}
                                        placeholder={actualCongName}
                                        className="w-full bg-background border border-surface-border rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/50 transition-all"
                                    />
                                    <p className="text-[10px] text-muted mt-1.5 ml-1 opacity-60">
                                        {t('settings.deleteModal.hint', { name: actualCongName })}
                                    </p>
                                </div>
                            )}
                        </div>

                        <div className="flex gap-4">
                            <button
                                onClick={() => setIsDeleteModalOpen(false)}
                                disabled={isDeleting}
                                className="flex-1 bg-surface-hover hover:bg-surface-active text-main py-4 rounded-xl font-bold text-sm transition-all border border-surface-border disabled:opacity-50"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={async () => {
                                    const currentAuthUser = auth.currentUser;
                                    if (!user?.uid || !currentAuthUser) {
                                        toast.error(t('settings.messages.sessionExpired'));
                                        return;
                                    }

                                    // 1. Verifica sessão recente antes de alterar qualquer dado no Firestore
                                    const lastSignInStr = currentAuthUser.metadata?.lastSignInTime;
                                    const lastSignInMs = lastSignInStr ? new Date(lastSignInStr).getTime() : 0;
                                    if (!lastSignInMs || isNaN(lastSignInMs) || Date.now() - lastSignInMs > 5 * 60 * 1000) {
                                        toast.error(t('settings.messages.recentLogin'));
                                        return;
                                    }

                                    setIsDeleting(true);
                                    try {
                                        // 2. Preserva o nome na S-13 e libera territórios ativos atribuídos ao usuário
                                        const listsQuery = query(
                                            collection(db, "shared_lists"),
                                            where("assignedTo", "==", user.uid)
                                        );
                                        const listsSnap = await getDocs(listsQuery);
                                        const territoryIdsToRelease = new Set<string>();
                                        const fallbackName = profileName || user.displayName || user.email?.split('@')[0] || 'Publicador';

                                        for (const listDoc of listsSnap.docs) {
                                            const data = listDoc.data();
                                            const isActiveCard = data.status !== 'completed' && data.status !== 'expired' && data.status !== 'archived';
                                            const updatePayload: Record<string, any> = {
                                                assignedName: data.assignedName || fallbackName,
                                                assignedTo: null,
                                                updatedAt: new Date().toISOString()
                                            };

                                            if (isActiveCard) {
                                                updatePayload.status = 'expired';
                                                if (data.territoryId) territoryIdsToRelease.add(data.territoryId);
                                                if (Array.isArray(data.items)) {
                                                    data.items.forEach((tId: string) => {
                                                        if (tId) territoryIdsToRelease.add(tId);
                                                    });
                                                }
                                            }

                                            await updateDoc(listDoc.ref, updatePayload);
                                        }

                                        for (const tId of Array.from(territoryIdsToRelease)) {
                                            await updateDoc(doc(db, "territories", tId), {
                                                status: 'LIVRE',
                                                assignedTo: null,
                                                updatedAt: serverTimestamp()
                                            });
                                        }

                                        // 3. Remove o perfil no Firestore e depois exclui no Auth
                                        await deleteDoc(doc(db, "users", user.uid));
                                        await deleteUser(currentAuthUser);

                                        await authLogout();
                                        toast.success(t('settings.messages.accountDeleted'));
                                        window.location.href = '/login';
                                    } catch (error: any) {
                                        console.error("Delete error:", error);
                                        if (error?.code === 'auth/requires-recent-login') {
                                            toast.error(t('settings.messages.recentLogin'));
                                        } else {
                                            toast.error(t('settings.messages.deleteError', { error: error?.message || t('settings.messages.unknownError') }));
                                        }
                                        setIsDeleting(false);
                                    }
                                }}
                                disabled={
                                    isDeleting ||
                                    confirmEmail.toLowerCase().trim() !== user?.email?.toLowerCase().trim() ||
                                    (!!congregationId && (!actualCongName || confirmCongName.toLowerCase().trim() !== actualCongName.toLowerCase().trim()))
                                }
                                className="flex-1 bg-red-600 hover:bg-red-700 text-white py-4 rounded-xl font-bold text-sm transition-all shadow-lg shadow-red-600/20 disabled:grayscale disabled:opacity-30 flex items-center justify-center gap-2"
                            >
                                {isDeleting ? (
                                    <>
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                        {t('settings.deleteModal.deleting')}
                                    </>
                                ) : (
                                    t('settings.deleteModal.confirm')
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Modal de Configuração de Permissões */}
            {selectedMemberForPermissions && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
                    <div className="bg-surface rounded-xl sm:rounded-2xl w-full max-w-2xl p-4 sm:p-6 shadow-2xl border border-surface-border animate-in zoom-in-95 duration-200 flex flex-col max-h-[92dvh]">
                        <div className="flex justify-between items-start mb-3 sm:mb-5 border-b border-surface-border pb-3">
                            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                                <div className="p-2 sm:p-2.5 bg-primary-light/50 dark:bg-primary-dark/30 text-primary dark:text-primary-light rounded-xl shrink-0">
                                    <Key className="w-4 h-4 sm:w-5 sm:h-5" />
                                </div>
                                <div className="min-w-0">
                                    <h2 className="text-lg sm:text-xl font-bold text-main tracking-tight leading-tight">{t('settings.permissionsModal.title')}</h2>
                                    <p className="text-xs text-muted font-medium truncate">{t('settings.permissionsModal.subtitle', { name: selectedMemberForPermissions.name || selectedMemberForPermissions.email })}</p>
                                </div>
                            </div>
                            <button 
                                onClick={() => { setSelectedMemberForPermissions(null); setEditingPermissions({}); }} 
                                className="p-1.5 sm:p-2 hover:bg-background rounded-full transition-colors shrink-0"
                            >
                                <X className="w-5 h-5 text-muted" />
                            </button>
                        </div>

                        <div className="overflow-y-auto pr-1 space-y-4 sm:space-y-6 flex-1 py-1">
                        {/* Aviso de Auto-Edição */}
                        {selectedMemberForPermissions.id === user?.uid && (
                            <div className="bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/30 p-3 sm:p-4 rounded-xl flex items-start gap-3">
                                <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                                <div>
                                    <h4 className="text-xs font-bold text-red-800 dark:text-red-400 uppercase tracking-wider">{t('settings.permissionsModal.blockedTitle')}</h4>
                                    <p className="text-xs text-red-700/80 dark:text-red-400/80 mt-1">
                                        {t('settings.permissionsModal.blockedText')}
                                    </p>
                                </div>
                            </div>
                        )}

                        {/* Presets Rápidos */}
                        {selectedMemberForPermissions.id !== user?.uid && (
                            <div className="p-3 sm:p-4 bg-background/50 dark:bg-background/25 border border-surface-border rounded-xl">
                                <span className="block text-[10px] font-bold text-muted uppercase tracking-wider mb-2">{t('settings.permissionsModal.presets')}</span>
                                <div className="flex flex-wrap gap-1.5 sm:gap-2">
                                    <button
                                        type="button"
                                        onClick={() => applyPermissionsPreset('maps_pub')}
                                        className="px-2.5 sm:px-3 py-1.5 bg-surface hover:bg-surface-hover border border-surface-border rounded-lg text-[11px] sm:text-xs font-bold text-main transition-colors active:scale-95"
                                    >
                                        {t('settings.permissionsModal.presetPublisher')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => applyPermissionsPreset('witness_support')}
                                        className="px-2.5 sm:px-3 py-1.5 bg-surface hover:bg-surface-hover border border-surface-border rounded-lg text-[11px] sm:text-xs font-bold text-main transition-colors active:scale-95"
                                    >
                                        {t('settings.permissionsModal.presetWitnessing')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => applyPermissionsPreset('view_only')}
                                        className="px-2.5 sm:px-3 py-1.5 bg-surface hover:bg-surface-hover border border-surface-border rounded-lg text-[11px] sm:text-xs font-bold text-main transition-colors active:scale-95"
                                    >
                                        {t('settings.permissionsModal.presetViewOnly')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => applyPermissionsPreset('local_admin')}
                                        className="px-2.5 sm:px-3 py-1.5 bg-primary/10 hover:bg-primary/20 border border-primary/20 rounded-lg text-[11px] sm:text-xs font-bold text-primary transition-colors active:scale-95"
                                    >
                                        {t('settings.permissionsModal.presetFull')}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => applyPermissionsPreset('clear')}
                                        className="px-2.5 sm:px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 rounded-lg text-[11px] sm:text-xs font-bold text-red-600 dark:text-red-400 transition-colors active:scale-95"
                                    >
                                        {t('settings.permissionsModal.presetClear')}
                                    </button>
                                </div>
                            </div>
                        )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                                {/* Seção Mapas e Territórios */}
                                <div className="space-y-3 bg-background/50 dark:bg-background/25 p-4 rounded-xl border border-surface-border">
                                    <div className="flex items-center gap-2 font-bold text-main text-xs uppercase tracking-wider">
                                        <MapIcon className="w-4 h-4 text-primary" />
                                        <span>{t('settings.permissionsModal.maps')}</span>
                                    </div>
                                    <div className="flex flex-col gap-2">
                                        {[
                                            { key: 'mapsView', label: t('settings.permissionsModal.view') },
                                            { key: 'mapsEdit', label: t('settings.permissionsModal.edit') }
                                        ].map((p) => {
                                            const isChecked = !!editingPermissions[p.key];
                                            const isDisabled = selectedMemberForPermissions.id === user?.uid;
                                            return (
                                                <label
                                                    key={p.key}
                                                    className={`flex items-center p-2.5 rounded-lg border text-xs font-semibold cursor-pointer transition-all hover:bg-surface/50
                                                        ${isChecked ? 'bg-primary-light/35 border-primary-light/75 text-primary-dark font-bold dark:bg-primary-dark/20 dark:border-primary-dark/40 dark:text-primary-light' : 'bg-surface border-surface-border text-muted'}
                                                        ${isDisabled ? 'opacity-65 cursor-not-allowed' : ''}
                                                    `}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        disabled={isDisabled}
                                                        onChange={() => togglePermissionField(p.key)}
                                                        className="w-4 h-4 rounded text-primary focus:ring-primary-light/50 border-surface-border mr-2.5 animate-none disabled:opacity-50 disabled:cursor-not-allowed"
                                                    />
                                                    {p.label}
                                                </label>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Seção Testemunho Público */}
                                <div className="space-y-3 bg-background/50 dark:bg-background/25 p-4 rounded-xl border border-surface-border">
                                    <div className="flex items-center gap-2 font-bold text-main text-xs uppercase tracking-wider">
                                        <Store className="w-4 h-4 text-green-600 dark:text-green-400" />
                                        <span>{t('settings.permissionsModal.witnessing')}</span>
                                    </div>
                                    <div className="flex flex-col gap-2">
                                        {[
                                            { key: 'witnessingView', label: t('settings.permissionsModal.view') },
                                            { key: 'witnessingEdit', label: t('settings.permissionsModal.edit') }
                                        ].map((p) => {
                                            const isChecked = !!editingPermissions[p.key];
                                            const isDisabled = selectedMemberForPermissions.id === user?.uid;
                                            return (
                                                <label
                                                    key={p.key}
                                                    className={`flex items-center p-2.5 rounded-lg border text-xs font-semibold cursor-pointer transition-all hover:bg-surface/50
                                                        ${isChecked ? 'bg-green-50/50 border-green-200 text-green-700 font-bold dark:bg-green-950/20 dark:border-green-900/40 dark:text-green-400' : 'bg-surface border-surface-border text-muted'}
                                                        ${isDisabled ? 'opacity-65 cursor-not-allowed' : ''}
                                                    `}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        disabled={isDisabled}
                                                        onChange={() => togglePermissionField(p.key)}
                                                        className="w-4 h-4 rounded text-green-600 focus:ring-green-200 border-surface-border mr-2.5 animate-none disabled:opacity-50 disabled:cursor-not-allowed"
                                                    />
                                                    {p.label}
                                                </label>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Seção Relatórios e Registros (S-12 / S-13) */}
                                <div className="space-y-3 bg-background/50 dark:bg-background/25 p-4 rounded-xl border border-surface-border">
                                    <div className="flex items-center gap-2 font-bold text-main text-xs uppercase tracking-wider">
                                        <FileText className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                                        <span>{t('settings.permissionsModal.records')}</span>
                                    </div>
                                    <div className="flex flex-col gap-2">
                                        {[
                                            { key: 'reportsView', label: t('settings.permissionsModal.viewReports') },
                                            { key: 's12Manage', label: t('settings.permissionsModal.manageS12') },
                                            { key: 's13View', label: t('settings.permissionsModal.s13View') },
                                            { key: 's13Edit', label: t('settings.permissionsModal.s13Edit') }
                                        ].map((p) => {
                                            const isChecked = !!editingPermissions[p.key];
                                            const isDisabled = selectedMemberForPermissions.id === user?.uid;
                                            return (
                                                <label
                                                    key={p.key}
                                                    className={`flex items-center p-2.5 rounded-lg border text-xs font-semibold cursor-pointer transition-all hover:bg-surface/50
                                                        ${isChecked ? 'bg-purple-50/50 border-purple-200 text-purple-700 font-bold dark:bg-purple-950/20 dark:border-purple-900/40 dark:text-purple-400' : 'bg-surface border-surface-border text-muted'}
                                                        ${isDisabled ? 'opacity-65 cursor-not-allowed' : ''}
                                                    `}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        disabled={isDisabled}
                                                        onChange={() => togglePermissionField(p.key)}
                                                        className="w-4 h-4 rounded text-purple-600 focus:ring-purple-200 border-surface-border mr-2.5 animate-none disabled:opacity-50 disabled:cursor-not-allowed"
                                                    />
                                                    {p.label}
                                                </label>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Seção Gestão de Usuários (Congregação) */}
                                <div className="space-y-3 bg-background/50 dark:bg-background/25 p-4 rounded-xl border border-surface-border">
                                    <div className="flex items-center gap-2 font-bold text-main text-xs uppercase tracking-wider">
                                        <Users className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                                        <span>{t('settings.permissionsModal.users')}</span>
                                    </div>
                                    <div className="flex flex-col gap-2">
                                        {[
                                            { key: 'membersInvite', label: t('settings.permissionsModal.invite') },
                                            { key: 'membersManage', label: t('settings.permissionsModal.manageMembers') }
                                        ].map((p) => {
                                            const isChecked = !!editingPermissions[p.key];
                                            const isDisabled = selectedMemberForPermissions.id === user?.uid;
                                            return (
                                                <label
                                                    key={p.key}
                                                    className={`flex items-center p-2.5 rounded-lg border text-xs font-semibold cursor-pointer transition-all hover:bg-surface/50
                                                        ${isChecked ? 'bg-blue-50/50 border-blue-200 text-blue-700 font-bold dark:bg-blue-950/20 dark:border-blue-900/40 dark:text-blue-400' : 'bg-surface border-surface-border text-muted'}
                                                        ${isDisabled ? 'opacity-65 cursor-not-allowed' : ''}
                                                    `}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        disabled={isDisabled}
                                                        onChange={() => togglePermissionField(p.key)}
                                                        className="w-4 h-4 rounded text-blue-600 focus:ring-blue-200 border-surface-border mr-2.5 animate-none disabled:opacity-50 disabled:cursor-not-allowed"
                                                    />
                                                    {p.label}
                                                </label>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Seção Links: permissão própria, separada da de mapas */}
                                <div className="space-y-3 bg-background/50 dark:bg-background/25 p-4 rounded-xl border border-surface-border">
                                    <div className="flex items-center gap-2 font-bold text-main text-xs uppercase tracking-wider">
                                        <Share2 className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                                        <span>{t('settings.permissionsModal.links')}</span>
                                    </div>
                                    <label
                                        className={`flex items-center p-2.5 rounded-lg border text-xs font-semibold cursor-pointer transition-all hover:bg-surface/50
                                            ${editingPermissions.linksCreate ? 'bg-blue-50/50 border-blue-200 text-blue-700 font-bold dark:bg-blue-950/20 dark:border-blue-900/40 dark:text-blue-400' : 'bg-surface border-surface-border text-muted'}
                                            ${selectedMemberForPermissions.id === user?.uid ? 'opacity-65 cursor-not-allowed' : ''}
                                        `}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={!!editingPermissions.linksCreate}
                                            disabled={selectedMemberForPermissions.id === user?.uid}
                                            onChange={() => togglePermissionField('linksCreate')}
                                            className="w-4 h-4 rounded text-blue-600 focus:ring-blue-200 border-surface-border mr-2.5 animate-none disabled:opacity-50 disabled:cursor-not-allowed"
                                        />
                                        {t('settings.permissionsModal.generateLink')}
                                    </label>
                                </div>

                            </div>
                        </div>

                        <div className="mt-4 flex justify-end gap-2 sm:gap-3 border-t border-surface-border pt-3">
                            <button
                                onClick={() => { setSelectedMemberForPermissions(null); setEditingPermissions({}); }}
                                className="px-4 py-2.5 border border-surface-border text-muted rounded-xl text-xs font-bold hover:bg-background transition-colors whitespace-nowrap"
                            >
                                {t('common.cancel')}
                            </button>
                            <button
                                onClick={handleSavePermissions}
                                disabled={savingPermissions || selectedMemberForPermissions.id === user?.uid}
                                className="bg-primary hover:bg-primary-dark disabled:bg-primary-light/50 text-white px-5 py-2.5 rounded-xl text-xs font-bold shadow-lg shadow-primary-light/20 transition-all flex items-center gap-1.5 active:scale-95 disabled:scale-100 disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                {savingPermissions ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                    <Save className="w-3.5 h-3.5" />
                                )}
                                {t('settings.permissionsModal.save')}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
