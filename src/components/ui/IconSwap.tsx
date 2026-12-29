import React from 'react';
import { useMotion } from '../../hooks/useMotion';
import { FEEDBACK_SWAP_MS, ANIMATION_EASING } from '../../constants/animations';

interface IconSwapProps {
    /** True shows `to`, false shows `from`. */
    swapped: boolean;
    from: React.ReactNode;
    to: React.ReactNode;
    className?: string;
}

/**
 * Two icons in the same place (TGLA-349): the outgoing one fades, blurs and shrinks while the incoming one does
 * the reverse, in 180 ms. With visual feedback off (Settings → Appearance → Animations) the swap is instant.
 * Both stay in the layout, so the button never changes size. `aria-hidden` comes before `style` so the prerender
 * guard sees the hidden layer's opacity 0 as decoration, not as hidden content.
 */
export const IconSwap: React.FC<IconSwapProps> = ({ swapped, from, to, className = '' }) => {
    const animated = useMotion('feedback');
    const layer = (visible: boolean): React.CSSProperties => ({
        gridArea: '1 / 1',
        opacity: visible ? 1 : 0,
        filter: visible ? 'blur(0px)' : 'blur(3px)',
        transform: visible ? 'scale(1)' : 'scale(0.85)',
        transition: animated ? `opacity ${FEEDBACK_SWAP_MS}ms ${ANIMATION_EASING}, filter ${FEEDBACK_SWAP_MS}ms ${ANIMATION_EASING}, transform ${FEEDBACK_SWAP_MS}ms ${ANIMATION_EASING}` : 'none',
    });
    return (
        <span className={`inline-grid place-items-center ${className}`} data-swapped={swapped ? 'true' : 'false'}>
            <span aria-hidden={swapped || undefined} style={layer(!swapped)} className="inline-flex">{from}</span>
            <span aria-hidden={!swapped || undefined} style={layer(swapped)} className="inline-flex">{to}</span>
        </span>
    );
};

export default IconSwap;
