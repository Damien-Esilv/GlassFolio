import React from 'react';
import {
    ANIMATION_EASING,
    ENTRANCE_DURATION_MS,
    ENTRANCE_RISE_PX,
    MAX_STAGGER_STEPS,
    STAGGER_DELAY_MS,
} from '../../constants/animations';
import { isMotionEnabled } from '../../services/preferences/motionPreferences';

interface RevealProps {
    /** True once the card may appear (see useEntranceAnimation). */
    active: boolean;
    /** Rank among its siblings: cards appear one after the other, STAGGER_DELAY_MS apart. */
    index?: number;
    className?: string;
    children: React.ReactNode;
}

/** A card that fades in and rises a few pixels, with the common duration, easing and stagger of the app. */
export const Reveal: React.FC<RevealProps> = ({ active, index = 0, className = '', children }) => {
    // Entrances off (TGLA-348): the card is simply there
    const animated = isMotionEnabled('entrances');
    return (
    <div
        className={`transition-[opacity,transform] ${className}`}
        style={{
            opacity: active ? 1 : 0,
            transform: active ? 'translateY(0px)' : `translateY(${ENTRANCE_RISE_PX}px)`,
            transitionDuration: animated ? `${ENTRANCE_DURATION_MS}ms` : '0ms',
            transitionTimingFunction: ANIMATION_EASING,
            transitionDelay: animated ? `${Math.min(index, MAX_STAGGER_STEPS) * STAGGER_DELAY_MS}ms` : '0ms',
        }}
    >
        {children}
    </div>
    );
};

export default Reveal;
