import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Trophy, Star, Award, ChevronRight } from 'lucide-react';
import Button from './Button';
import { useEscapeKey } from '../hooks/useEscapeKey';

export interface CelebrationData {
    type: 'level_up' | 'achievement' | 'rank';
    title: string;
    subtitle?: string;
    level?: number;
    xpGained?: number;
    iconType?: string;
    color?: string;
}

interface CelebrationModalProps {
    isOpen: boolean;
    onClose: () => void;
    data: CelebrationData | null;
}

const CelebrationModal: React.FC<CelebrationModalProps> = ({ isOpen, onClose, data }) => {
    useEscapeKey(onClose, isOpen);
    const { t } = useTranslation(['gamification', 'common']);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const titleId = useId();

    // Particle / Confetti explosion animation
    useEffect(() => {
        if (!isOpen || !canvasRef.current) return;
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        let animationFrameId: number;
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;

        const computedTheme = getComputedStyle(document.documentElement);
        const colors = [
            computedTheme.getPropertyValue('--color-accent-blue').trim(),
            computedTheme.getPropertyValue('--color-accent-green').trim(),
            computedTheme.getPropertyValue('--color-accent-amber').trim(),
            computedTheme.getPropertyValue('--color-accent-rose').trim(),
            computedTheme.getPropertyValue('--color-accent-indigo').trim(),
            computedTheme.getPropertyValue('--color-accent-purple').trim()
        ].filter(Boolean);
        const particles: Array<{
            x: number;
            y: number;
            vx: number;
            vy: number;
            size: number;
            color: string;
            rotation: number;
            rotationSpeed: number;
            alpha: number;
        }> = [];

        // Spawn 80 particles
        for (let i = 0; i < 80; i++) {
            particles.push({
                x: canvas.width / 2 + (Math.random() - 0.5) * 50,
                y: canvas.height / 2 - 80 + (Math.random() - 0.5) * 50,
                vx: (Math.random() - 0.5) * 12,
                vy: (Math.random() - 0.8) * 14,
                size: Math.random() * 8 + 4,
                color: colors[Math.floor(Math.random() * colors.length)],
                rotation: Math.random() * Math.PI * 2,
                rotationSpeed: (Math.random() - 0.5) * 0.2,
                alpha: 1
            });
        }

        const render = () => {
            ctx.clearRect(0, 0, canvas.width, canvas.height);

            let activeParticles = 0;
            particles.forEach(p => {
                p.x += p.vx;
                p.y += p.vy;
                p.vy += 0.25; // gravity
                p.rotation += p.rotationSpeed;
                p.alpha -= 0.007;

                if (p.alpha > 0) {
                    activeParticles++;
                    ctx.save();
                    ctx.globalAlpha = Math.max(0, p.alpha);
                    ctx.translate(p.x, p.y);
                    ctx.rotate(p.rotation);
                    ctx.fillStyle = p.color;
                    ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.7);
                    ctx.restore();
                }
            });

            if (activeParticles > 0) {
                animationFrameId = requestAnimationFrame(render);
            }
        };

        render();

        return () => {
            cancelAnimationFrame(animationFrameId);
        };
    }, [isOpen]);

    if (!isOpen || !data) return null;

    const isLevelUp = data.type === 'level_up';
    const isRank = data.type === 'rank';

    return createPortal(
        <div 
            className="fixed inset-0 z-100050 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
            onClick={onClose}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
        >
            {/* Canvas Confetti Layer */}
            <canvas 
                ref={canvasRef} 
                className="pointer-events-none fixed inset-0 z-10 w-full h-full"
            />

            {/* Modal Card */}
            <div 
                className="relative z-20 w-full max-w-md bg-card border border-subtle rounded-[20px] p-8 shadow-float text-center"
                onClick={e => e.stopPropagation()}
            >
                {/* The award's mark, flat: no glow, no bounce, no spin */}
                <div className="relative mx-auto mb-6 flex items-center justify-center w-16 h-16">
                    <div className="relative flex items-center justify-center w-16 h-16 rounded-2xl bg-subtle border border-subtle text-brand">
                        {isLevelUp ? (
                            <Star size={32} />
                        ) : isRank ? (
                            <Award size={32} />
                        ) : (
                            <Trophy size={32} />
                        )}
                    </div>
                </div>

                {/* Celebration Title */}
                <h3 id={titleId} className="text-2xl font-black text-primary mb-2">
                    {isLevelUp 
                        ? t('gamification:celebration.levelUpTitle') 
                        : isRank 
                            ? t('gamification:celebration.newRankTitle')
                            : t('gamification:celebration.badgeTitle')}
                </h3>

                {/* Subtitle / Details */}
                <p className="text-sm font-semibold text-secondary mb-4">
                    {data.subtitle || (isLevelUp && data.level ? t('gamification:celebration.levelUpSubtitle', { level: data.level }) : data.title)}
                </p>

                {/* Level / Reward Tag */}
                <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-subtle border border-subtle mb-6 text-sm font-bold text-primary">
                    {data.level && (
                        <span>{t('gamification:level')} {data.level}</span>
                    )}
                    {data.level && data.xpGained && (
                        <span className="text-tertiary">•</span>
                    )}
                    {data.xpGained && (
                        <span className="text-brand">+{data.xpGained} {t('gamification:xp')}</span>
                    )}
                </div>

                {/* Action button */}
                <Button 
                    onClick={onClose} 
                    className="w-full py-3 flex items-center justify-center gap-2 text-base font-bold"
                >
                    <span>{t('gamification:celebration.continue')}</span>
                    <ChevronRight size={18} />
                </Button>
            </div>
        </div>,
        document.body
    );
};

export default CelebrationModal;
