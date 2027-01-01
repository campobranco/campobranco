'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

interface AppIconContextType {
    isCanary: boolean;
    isDevelopment: boolean;
    appIconSrc: string;
    appleTouchIconSrc: string;
    faviconSrc: string;
}

const AppIconContext = createContext<AppIconContextType>({
    isCanary: false,
    isDevelopment: process.env.NEXT_PUBLIC_ENVIRONMENT === 'development',
    appIconSrc: '/app-icon.svg',
    appleTouchIconSrc: '/apple-touch-icon.png',
    faviconSrc: '/favicon.ico',
});

export const AppIconProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [isCanary, setIsCanary] = useState(process.env.NEXT_PUBLIC_ENVIRONMENT === 'canary');
    // Build de desenvolvimento ja nasce cinza (sem flash verde/azul
    // nem depender do effect): o ambiente vem da variavel do workflow.
    const [isDevelopment, setIsDevelopment] = useState(process.env.NEXT_PUBLIC_ENVIRONMENT === 'development');

    useEffect(() => {
        if (typeof window === 'undefined') return;

        const hostname = window.location.hostname;
        // Desenvolvimento isolado (banco campobrancodev) tem icone
        // proprio (escala de cinza) e nao e canario: canario e pre-producao com
        // dados reais, desenvolvimento pode quebrar.
        const developmentDetected = process.env.NEXT_PUBLIC_ENVIRONMENT === 'development'
            || hostname.includes('campobrancodesenvolvimento.web.app');
        setIsDevelopment(developmentDetected);
        const canaryDetected = !developmentDetected && (Capacitor.isNativePlatform()
            ? process.env.NEXT_PUBLIC_ENVIRONMENT === 'canary'
            : (hostname === 'localhost' || hostname === '127.0.0.1' || process.env.NEXT_PUBLIC_ENVIRONMENT === 'canary' || hostname.includes('campobrancodev.web.app')));
        setIsCanary(canaryDetected);

        if (!canaryDetected && !developmentDetected) return;

        const applyCanaryFavicons = () => {
            // Garante que todas as tags <link rel="icon">, <link rel="shortcut icon"> e <link rel="apple-touch-icon"> apontem para -c
            const links = document.querySelectorAll<HTMLLinkElement>("link[rel*='icon'], link[rel*='apple-touch-icon']");
            links.forEach((link) => {
                const rel = link.getAttribute('rel') || '';
                if (rel.includes('apple-touch-icon')) {
                    if (!link.href.endsWith(developmentDetected ? '/apple-touch-icon-dev-gray.png' : '/apple-touch-icon-c.png')) {
                        link.href = developmentDetected ? '/apple-touch-icon-dev-gray.png' : '/apple-touch-icon-c.png';
                    }
                } else if (link.type === 'image/svg+xml') {
                    if (!link.href.endsWith(developmentDetected ? '/app-icon-dev-gray.png' : '/app-icon-c.svg')) {
                        link.href = developmentDetected ? '/app-icon-dev-gray.png' : '/app-icon-c.svg';
                    }
                } else {
                    if (!link.href.endsWith(developmentDetected ? '/icon-192x192-dev-gray.png' : '/favicon-c.ico')) {
                        link.href = developmentDetected ? '/icon-192x192-dev-gray.png' : '/favicon-c.ico';
                    }
                }
            });

            const manifestLink = document.querySelector<HTMLLinkElement>("link[rel='manifest']");
            const manifestHref = developmentDetected ? '/manifest-dev.json' : '/manifest-c.json';
            if (manifestLink && !manifestLink.href.endsWith(manifestHref)) {
                manifestLink.href = manifestHref;
            }
        };

        // Aplica imediatamente
        applyCanaryFavicons();

        // MutationObserver: monitora alterações no <head> feitas pelo Next.js (Router/Metadata) e reafirma os ícones canary
        const observer = new MutationObserver(() => {
            applyCanaryFavicons();
        });

        observer.observe(document.head, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['href', 'rel']
        });

        return () => observer.disconnect();
    }, []);

    const appIconSrc = isDevelopment ? '/app-icon-dev-gray.png' : isCanary ? '/app-icon-c.svg' : '/app-icon.svg';
    const appleTouchIconSrc = isDevelopment ? '/apple-touch-icon-dev-gray.png' : isCanary ? '/apple-touch-icon-c.png' : '/apple-touch-icon.png';
    const faviconSrc = isDevelopment ? '/icon-192x192-dev-gray.png' : isCanary ? '/favicon-c.ico' : '/favicon.ico';

    return (
        <AppIconContext.Provider value={{ isCanary, isDevelopment, appIconSrc, appleTouchIconSrc, faviconSrc }}>
            {children}
        </AppIconContext.Provider>
    );
};

export const useAppIcon = () => useContext(AppIconContext);
