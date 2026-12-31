import type { Achievement } from '../types/domain';

/** The badges to win and their levels, before anything is reached. */
export const ACHIEVEMENTS: readonly Achievement[] = [
  {
    id: 'ac1',
    title: 'Executioner',
    badgeKey: 'executioner',
    category: 'explorer',
    iconType: 'rocket',
    color: 'indigo',
    conditionType: 'transaction_count',
    currentLevel: 0,
    unlocked: false,
    levels: [
      { level: 1, targetValue: 1, description: 'Complete your first transaction', xpReward: 100 },
      { level: 2, targetValue: 10, description: 'Complete 10 transactions', xpReward: 500 },
      { level: 3, targetValue: 50, description: 'Complete 50 transactions', xpReward: 1000 },
      { level: 4, targetValue: 100, description: 'Complete 100 transactions', xpReward: 2500 },
      { level: 5, targetValue: 500, description: 'Complete 500 transactions', xpReward: 5000 }
    ]
  },
  {
    id: 'ac2',
    title: 'High Roller',
    badgeKey: 'highRoller',
    category: 'wealth',
    iconType: 'diamond',
    color: 'blue',
    conditionType: 'total_value',
    currentLevel: 0,
    unlocked: false,
    levels: [
      { level: 1, targetValue: 10000, description: 'Reach $10k Portfolio Value', xpReward: 200 },
      { level: 2, targetValue: 50000, description: 'Reach $50k Portfolio Value', xpReward: 500 },
      { level: 3, targetValue: 100000, description: 'Reach $100k Portfolio Value', xpReward: 1000 },
      { level: 4, targetValue: 500000, description: 'Reach $500k Portfolio Value', xpReward: 3000 },
      { level: 5, targetValue: 1000000, description: 'Reach $1M Portfolio Value', xpReward: 10000 }
    ]
  },
  {
    id: 'ac3',
    title: 'Diversified',
    badgeKey: 'diversified',
    category: 'discipline',
    iconType: 'chart',
    color: 'emerald',
    conditionType: 'asset_count',
    currentLevel: 0,
    unlocked: false,
    levels: [
      { level: 1, targetValue: 2, description: 'Hold 2 different asset classes', xpReward: 150 },
      { level: 2, targetValue: 3, description: 'Hold 3 different asset classes', xpReward: 300 },
      { level: 3, targetValue: 4, description: 'Hold 4 different asset classes', xpReward: 600 },
      { level: 4, targetValue: 5, description: 'Hold 5 different asset classes', xpReward: 1200 },
      { level: 5, targetValue: 6, description: 'Hold 6 different asset classes', xpReward: 3000 }
    ]
  },
  {
    id: 'ac4',
    title: 'DCA Disciplined',
    badgeKey: 'dcaDisciplined',
    category: 'discipline',
    iconType: 'calendar',
    color: 'emerald',
    conditionType: 'dca_streak',
    currentLevel: 0,
    unlocked: false,
    levels: [
      { level: 1, targetValue: 1, description: 'Invest 1 month consistently', xpReward: 150 },
      { level: 2, targetValue: 3, description: 'Invest 3 months in a row', xpReward: 400 },
      { level: 3, targetValue: 6, description: 'Invest 6 consecutive months', xpReward: 900 },
      { level: 4, targetValue: 12, description: '12 months continuous DCA streak', xpReward: 2000 },
      { level: 5, targetValue: 24, description: '24 months long-term discipline', xpReward: 5000 }
    ]
  },
  {
    id: 'ac5',
    title: 'Emergency Fortress',
    badgeKey: 'emergencyFortress',
    category: 'discipline',
    iconType: 'shield',
    color: 'blue',
    conditionType: 'emergency_fund',
    currentLevel: 0,
    unlocked: false,
    levels: [
      { level: 1, targetValue: 1000, description: 'Hold $1,000 in liquid safety reserves', xpReward: 150 },
      { level: 2, targetValue: 3000, description: 'Hold $3,000 in safety liquidity', xpReward: 350 },
      { level: 3, targetValue: 6000, description: 'Hold $6,000 in liquid reserves (3+ months)', xpReward: 750 },
      { level: 4, targetValue: 12000, description: 'Hold $12,000 in emergency cushions', xpReward: 1800 },
      { level: 5, targetValue: 25000, description: 'Hold $25,000 impregnable fortress', xpReward: 4000 }
    ]
  },
  {
    id: 'ac6',
    title: 'Diamond Hands',
    badgeKey: 'diamondHands',
    category: 'mastery',
    iconType: 'diamond',
    color: 'indigo',
    conditionType: 'hodl_duration',
    currentLevel: 0,
    unlocked: false,
    levels: [
      { level: 1, targetValue: 3, description: 'Hold positions for 3 months without panic-selling', xpReward: 200 },
      { level: 2, targetValue: 6, description: 'Hold positions for 6 months', xpReward: 500 },
      { level: 3, targetValue: 12, description: 'Hold positions for 1 full year', xpReward: 1200 },
      { level: 4, targetValue: 24, description: 'Hold positions for 2 years', xpReward: 2500 },
      { level: 5, targetValue: 36, description: 'Hold positions for 3 years master HODLer', xpReward: 6000 }
    ]
  },
  {
    id: 'ac7',
    title: 'Goal Crusher',
    badgeKey: 'goalCrusher',
    category: 'mastery',
    iconType: 'trophy',
    color: 'orange',
    conditionType: 'goal_completed',
    currentLevel: 0,
    unlocked: false,
    levels: [
      { level: 1, targetValue: 1, description: 'Fully achieve your first financial goal', xpReward: 300 },
      { level: 2, targetValue: 2, description: 'Achieve 2 financial goals', xpReward: 700 },
      { level: 3, targetValue: 3, description: 'Achieve 3 financial goals', xpReward: 1500 },
      { level: 4, targetValue: 5, description: 'Achieve 5 financial goals', xpReward: 3000 },
      { level: 5, targetValue: 10, description: 'Achieve 10 financial milestones', xpReward: 7000 }
    ]
  },
  {
    id: 'ac8',
    title: 'Portfolio Pioneer',
    badgeKey: 'portfolioPioneer',
    category: 'explorer',
    iconType: 'flame',
    color: 'rose',
    conditionType: 'streak',
    currentLevel: 0,
    unlocked: false,
    levels: [
      { level: 1, targetValue: 2, description: 'Track portfolio for 2 active weeks', xpReward: 100 },
      { level: 2, targetValue: 4, description: 'Track portfolio for 4 active weeks', xpReward: 250 },
      { level: 3, targetValue: 8, description: 'Track portfolio for 8 active weeks', xpReward: 600 },
      { level: 4, targetValue: 16, description: 'Track portfolio for 16 active weeks', xpReward: 1400 },
      { level: 5, targetValue: 52, description: 'Complete a full year of active tracking', xpReward: 3500 }
    ]
  }
];
