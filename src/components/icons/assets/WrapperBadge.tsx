import React from 'react';
import { useTranslation } from 'react-i18next';
import type { WrapperType } from '../../../types/types.backend';

interface WrapperBadgeProps {
    wrapper: WrapperType | undefined;
    className?: string;
}

/**
 * The tax wrapper of an account (PEA, CTO, AV, PER, Livret) as a quiet stamp: short mono text in a thin
 * 4px frame, the way a statement prints the account code, instead of a coloured pill (TGLA-340). The full
 * name is in the tooltip. Nothing for an unclassified account.
 */
export const WrapperBadge: React.FC<WrapperBadgeProps> = ({ wrapper, className = '' }) => {
    const { t } = useTranslation(['common', 'settings']);
    if (!wrapper || wrapper === 'OTHER') return null;
    return (
        <span
            title={t(`settings:connections.banks.wrappers.${wrapper}`)}
            className={`inline-flex items-center h-5 px-1.5 rounded-sm border border-strong font-mono text-xs leading-none text-secondary whitespace-nowrap ${className}`}
        >
            {t(`common:wrapperCodes.${wrapper}`)}
        </span>
    );
};

export default WrapperBadge;
