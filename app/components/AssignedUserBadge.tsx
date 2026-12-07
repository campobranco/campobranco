// app/components/AssignedUserBadge.tsx
// Componente que exibe o primeiro nome de um usuário a partir de seu ID
// Migrado de Supabase para Firebase Firestore (Client SDK)

"use client";

import { useEffect, useState } from 'react';
import { getCachedUserSummary } from '@/lib/utils/userCache';

interface AssignedUserBadgeProps {
    userId: string;
    fallbackName: string;
}

export default function AssignedUserBadge({ userId, fallbackName }: AssignedUserBadgeProps) {
    // Estado inicial derivado do fallback para mostrar algo imediatamente
    const [displayName, setDisplayName] = useState(() => {
        return (fallbackName || '???').split(' ')[0].toUpperCase();
    });

    useEffect(() => {
        if (!userId) return;

        let isMounted = true;

        const fetchName = async () => {
            const data = await getCachedUserSummary(userId);
            if (isMounted && data?.name) {
                setDisplayName(data.name.split(' ')[0].toUpperCase());
            }
        };

        fetchName();

        return () => { isMounted = false; };
    }, [userId]);

    return <>{displayName}</>;
}
