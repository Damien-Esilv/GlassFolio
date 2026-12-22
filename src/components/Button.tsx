import React from 'react';
import { Check } from 'lucide-react';
import { useMotion } from '../hooks/useMotion';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  /** True right after the action succeeded (see useSuccessFeedback): one pulse and a check before the label (TGLA-349). */
  success?: boolean;
}

const Button: React.FC<ButtonProps> = ({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  isLoading,
  success = false,
  ...props
}) => {
  const feedback = useMotion('feedback');
  const baseStyles = "inline-flex items-center justify-center rounded-lg font-medium whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] focus:outline-hidden focus:ring-2 focus:ring-offset-2 focus:ring-offset-canvas disabled:opacity-50 disabled:cursor-not-allowed";

  const variants = {
    // The theme's accent (coral in Coral, lime in Forest), never the logo's fixed blue; no glow (TGLA-339)
    primary: "bg-primary hover:bg-primary-hover text-on-primary focus:ring-primary",
    secondary: "bg-subtle hover:bg-card-hover text-primary border border-border focus:ring-border-strong",
    outline: "border border-border text-secondary hover:bg-subtle hover:text-primary hover:border-border-strong",
    danger: "bg-error hover:bg-error/90 text-on-negative focus:ring-error",
    ghost: "text-secondary hover:text-primary hover:bg-subtle",
  };

  const sizes = {
    sm: "h-8 px-3 text-xs gap-1.5",
    md: "h-9 px-4 text-sm gap-2",
    lg: "h-11 px-5 text-sm gap-2",
  };

  return (
    <button
      className={`${baseStyles} ${variants[variant]} ${sizes[size]} ${success && feedback ? 'animate-success-pulse' : ''} ${className}`}
      data-success={success ? 'true' : undefined}
      {...props}
    >
      {success && <Check size={16} aria-hidden="true" className={feedback ? 'animate-fade-in' : undefined} />}
      {isLoading && (
        <svg className="animate-spin -ml-1 mr-2 h-4 w-4 text-current" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
        </svg>
      )}
      {children}
    </button>
  );
};

export default Button;
