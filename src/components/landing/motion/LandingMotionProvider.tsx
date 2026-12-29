import React from 'react';
import { LazyMotion, MotionConfig, domAnimation } from 'motion/react';
import { useMotionPreference } from '../../../hooks/useMotion';
import { isMotionEnabled } from '../../../services/preferences/motionPreferences';

/**
 * Motion runtime for the public pages only: `LazyMotion` + `domAnimation` keeps the feature
 * bundle small. Until the visitor chooses in the app's settings, `reducedMotion="user"` follows the system;
 * once chosen, the entrance switch of the animation preference (TGLA-348) decides.
 * `strict` forbids the heavy `motion.*` components below this provider (use `m.*`).
 */
export const LandingMotionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const preference = useMotionPreference();
  const reducedMotion = !preference.chosen ? 'user' : isMotionEnabled('entrances', preference) ? 'never' : 'always';
  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion={reducedMotion}>{children}</MotionConfig>
    </LazyMotion>
  );
};
