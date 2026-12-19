import React from 'react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { getTrendTokens, type TrendDirection } from '../../constants/themeTokens';
import { useCountUp } from '../../hooks/useCountUp';
import { ANIMATION_DURATION_MS } from '../../constants/animations';
import StableNumber from './StableNumber';

export interface TrendBadgeProps {
  value: number;
  isPercent?: boolean;
  showIcon?: boolean;
  showPlusSign?: boolean;
  decimals?: number;
  className?: string;
  size?: 'sm' | 'md';
  animated?: boolean;
  duration?: number;
  /** 'down' colours a rise in red (spending); the sign and icon keep following the value. */
  goodDirection?: TrendDirection;
}

export const TrendBadge: React.FC<TrendBadgeProps> = ({
  value,
  isPercent = true,
  showIcon = false,
  showPlusSign = true,
  decimals = 2,
  className = '',
  size = 'sm',
  animated = false,
  duration = ANIMATION_DURATION_MS,
  goodDirection,
}) => {
  const tokens = getTrendTokens(value, goodDirection === 'down' ? 'down' : 'up');
  const animatedValue = useCountUp(value, animated ? duration : 0);
  const countValue = animated ? animatedValue : value;

  const formatText = (val: number): string => {
    const fixed = Math.abs(val).toFixed(decimals);
    let label = '';
    if (value > 0) {
      label = showPlusSign ? `+${fixed}` : fixed;
    } else if (value < 0) {
      label = `-${fixed}`;
    } else {
      label = fixed;
    }
    return isPercent ? `${label}%` : label;
  };

  const labelDisplay = formatText(countValue);
  const labelFinal = formatText(value);

  const IconComponent = value > 0 ? TrendingUp : value < 0 ? TrendingDown : Minus;
  const paddingClass = size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm';
  const iconSize = size === 'sm' ? 12 : 14;

  return (
    <span
      className={`inline-flex items-center gap-1 font-medium rounded-md ${tokens.bgSubtle} ${tokens.text} ${paddingClass} ${className}`}
      role={animated ? 'status' : undefined}
      aria-label={animated ? labelFinal : undefined}
    >
      {showIcon && <IconComponent size={iconSize} className="shrink-0" />}
      <StableNumber display={labelDisplay} final={labelFinal} hidden={animated} />
    </span>
  );
};

export default TrendBadge;
