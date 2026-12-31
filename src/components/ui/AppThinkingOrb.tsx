import React, { useState } from 'react';
import type { OrbSize, OrbState, OrbTheme, ThinkingOrbProps } from 'thinking-orbs';
import { Loader2 } from 'lucide-react';
import { useBackgroundPart } from '../../hooks/useBackgroundPart';
import { lazyPage } from '../../utils/lazyPage';

export interface AppThinkingOrbProps {
  state?: OrbState;
  size?: number;
  theme?: OrbTheme;
  speed?: number;
  paused?: boolean;
  className?: string;
  label?: string;
  'aria-label'?: string;
}

/** The drawing weighs as much as a page: downloaded at its first use, never with the app (TGLA-443). */
const OrbDrawing = lazyPage<ThinkingOrbProps>(async () => ({ default: (await import('thinking-orbs')).ThinkingOrb }));

/**
 * Robust wrapper around thinking-orbs for GlassFolio.
 * Handles auto theme alignment and accessibility labels. A spinner of the same size takes its place until the drawing
 * is there, and stays when it cannot be downloaded or drawn.
 */
export const AppThinkingOrb: React.FC<AppThinkingOrbProps> = ({
  state = 'working',
  size = 20,
  theme = 'auto',
  speed = 1,
  paused = false,
  className = '',
  label,
  'aria-label': ariaLabelProp,
}) => {
  const downloaded = useBackgroundPart(OrbDrawing, true);
  const [hasError, setHasError] = useState(false);
  const effectiveAriaLabel = ariaLabelProp || label || `Agent state: ${state}`;

  // thinking-orbs strictly expects preset sizes: 20, 32, or 64
  const supportedPreset: OrbSize = size <= 26 ? 20 : size <= 48 ? 32 : 64;
  const scale = size > 64 ? size / 64 : 1;

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 select-none ${className}`}
      data-testid="app-thinking-orb"
      data-state={state}
      data-size={size}
      style={{ width: supportedPreset, height: supportedPreset, ...(scale !== 1 && { transform: `scale(${scale})`, transformOrigin: 'center center' }) }}
    >
      {downloaded && !hasError ? (
        <OrbDrawing
          state={state}
          size={supportedPreset}
          theme={theme}
          speed={speed}
          paused={paused}
          aria-label={effectiveAriaLabel}
          onError={() => setHasError(true)}
        />
      ) : (
        <span role="img" aria-label={effectiveAriaLabel} className="inline-flex">
          <Loader2 size={supportedPreset === 64 ? 32 : 16} className="animate-spin text-primary shrink-0" />
        </span>
      )}
    </span>
  );
};

export default AppThinkingOrb;
