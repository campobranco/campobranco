"use client";

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/app/context/AuthContext';
import { ListPageSkeleton } from '@/app/components/Skeleton';

interface Congregation {
    id: string;
    name: string;
    category?: string;
    createdAt?: string;
}

export default function CongregationListPage() {
    const { user, isAdminRoleGlobal, isElder, isServant, loading: authLoading, congregationId, canOpenMaps } = useAuth();
    const router = useRouter();

    // Redirect Unassigned Users
    useEffect(() => {
        if (!authLoading && user && !congregationId && !isAdminRoleGlobal) {
            router.replace('/dashboard');
        }
    }, [user, authLoading, congregationId, isAdminRoleGlobal, router]);

    // Redirect Non-authorized Users
    useEffect(() => {
        if (!authLoading && user && !canOpenMaps) {
            router.replace('/dashboard');
        }
    }, [user, authLoading, canOpenMaps, router]);

    // Automatic Redirection for Admins or Authorized Users
    useEffect(() => {
        if (!authLoading && user && canOpenMaps) {
            if (isAdminRoleGlobal && !congregationId) {
                // Admin sem congregação vai para o painel de gestão
                router.replace('/admin/congregations');
            } else {
                // Admin com congregação ou usuários autorizados vão para a lista de cidades
                router.replace(`/my-maps/city?congregationId=${congregationId || ''}`);
            }
        }
    }, [user, authLoading, congregationId, isAdminRoleGlobal, canOpenMaps, router]);

    return <ListPageSkeleton surfaceList={true} rightActions={2} />;
}

