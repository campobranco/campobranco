"use client";

import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ActionSheetModalProps {
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    subtitle?: string;
    children: React.ReactNode;
}

/**
 * Modal estilo bottom-sheet (mobile) / dialog centralizado (desktop)
 * para exibir listas de ações com botões amplos e fáceis de tocar.
 */
export default function ActionSheetModal({
    isOpen,
    onClose,
    title,
    subtitle,
    children,
}: ActionSheetModalProps) {
    if (!isOpen || typeof document === 'undefined') return null;

    return createPortal(
        <div
            className="fixed inset-0 z-[200] bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-150"
            onClick={(e) => {
                e.stopPropagation();
                onClose();
            }}
        >
            <div
                className="w-full sm:max-w-md bg-surface border-t sm:border border-surface-border rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden animate-in slide-in-from-bottom sm:zoom-in-95 duration-200 pb-safe max-h-[85vh] flex flex-col"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="w-10 h-1 bg-surface-border rounded-full mx-auto mt-2.5 sm:hidden shrink-0" />

                {(title || subtitle) && (
                    <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-surface-border shrink-0">
                        <div className="min-w-0">
                            {title && (
                                <h3 className="font-bold text-main text-base truncate">{title}</h3>
                            )}
                            {subtitle && (
                                <p className="text-xs text-muted truncate mt-0.5">{subtitle}</p>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            className="p-1.5 rounded-lg text-muted hover:text-main hover:bg-background transition-colors shrink-0"
                            aria-label="Fechar"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                )}

                <div className="p-3 sm:p-4 space-y-1.5 overflow-y-auto">
                    {children}
                </div>
            </div>
        </div>,
        document.body
    );
}
