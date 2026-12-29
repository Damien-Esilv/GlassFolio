import React from 'react';
import { getAssetClassConfig } from '../../../constants/assetClasses';
import { ICON_SIZE } from '../../../constants/icons';

interface AssetClassLabelProps {
    /** Asset class id or any position type that maps to one. */
    type: string | undefined | null;
    /** Text shown after the mark (usually the translated class name). */
    label: React.ReactNode;
    className?: string;
}

/**
 * An asset class as the app writes it everywhere (TGLA-340): the class's stable colour as a small dot, its
 * own mark in muted ink, then the name. The colour stays in the dot, never in a tinted tile.
 */
export const AssetClassLabel: React.FC<AssetClassLabelProps> = ({ type, label, className = '' }) => {
    const config = getAssetClassConfig(type);
    const Mark = config.icon;
    return (
        <span className={`inline-flex items-center gap-1.5 min-w-0 ${className}`}>
            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: config.hex }} />
            <Mark size={ICON_SIZE.inline} aria-hidden="true" className="text-tertiary shrink-0" />
            <span className="truncate">{label}</span>
        </span>
    );
};

export default AssetClassLabel;
