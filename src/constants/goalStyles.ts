import { Car, Home, Plane, Shield, Wallet, type LucideIcon } from 'lucide-react';
import type { FinancialGoal } from '../types';

/** Icon of each kind of goal. */
export const GOAL_ICONS: Record<FinancialGoal['iconType'], LucideIcon> = { home: Home, plane: Plane, car: Car, emergency: Shield, other: Wallet };
