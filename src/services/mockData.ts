import { ACHIEVEMENTS } from '../constants/achievements';
import { Position, Transaction, Alert, AlertRule, FinancialGoal, Achievement, AssetGroup } from '../types';
import { hoursAgoISO, daysAgoISO, monthsAgoISO, yearsAgoISO, toLegacyDateTime } from '../utils/demoDates';

export const positions: Position[] = [
  {
    id: '1',
    instrument: 'TechCorp',
    symbol: 'AAPL',
    quantity: 100,
    avgCost: 150.00,
    lastPrice: 175.50,
    marketValue: 17550.00,
    unrealizedPL: 2550.00,
    unrealizedPLPercent: 17.00,
    currency: 'USD',
    type: 'Equity',
    source: 'Brokerage A'
  },
  {
    id: '2',
    instrument: 'Vanguard Total World',
    symbol: 'VT',
    quantity: 50,
    avgCost: 90.00,
    lastPrice: 105.20,
    marketValue: 5260.00,
    unrealizedPL: 760.00,
    unrealizedPLPercent: 16.8,
    currency: 'USD',
    type: 'ETF',
    source: 'Brokerage A'
  },
  {
    id: '3',
    instrument: 'Bitcoin',
    symbol: 'BTC',
    quantity: 0.5,
    avgCost: 45000.00,
    lastPrice: 62000.00,
    marketValue: 31000.00,
    unrealizedPL: 8500.00,
    unrealizedPLPercent: 37.7,
    currency: 'USD',
    type: 'Crypto',
    source: 'Binance'
  },
  {
    id: '4',
    instrument: 'Microsoft Corporation',
    symbol: 'MSFT',
    quantity: 20,
    avgCost: 380.00,
    lastPrice: 415.00,
    marketValue: 8300.00,
    unrealizedPL: 700.00,
    unrealizedPLPercent: 9.21,
    currency: 'USD',
    type: 'Equity',
    source: 'Trade Republic'
  },
  {
    id: '5',
    instrument: 'Amundi MSCI World UCITS ETF',
    symbol: 'CW8',
    quantity: 30,
    avgCost: 420.00,
    lastPrice: 460.00,
    marketValue: 13800.00,
    unrealizedPL: 1200.00,
    unrealizedPLPercent: 9.52,
    currency: 'EUR',
    type: 'ETF',
    source: 'Boursobank',
    bankName: 'Boursobank',
    accountName: 'PEA'
  },
  {
    id: '6',
    instrument: 'Ethereum',
    symbol: 'ETH',
    quantity: 3.5,
    avgCost: 2800.00,
    lastPrice: 3400.00,
    marketValue: 11900.00,
    unrealizedPL: 2100.00,
    unrealizedPLPercent: 21.43,
    currency: 'USD',
    type: 'Crypto',
    source: 'Binance'
  },
  {
    id: '7',
    instrument: 'Euro Cash',
    symbol: 'EUR',
    quantity: 15000,
    avgCost: 1.00,
    lastPrice: 1.00,
    marketValue: 16500.00,
    unrealizedPL: 0.00,
    unrealizedPLPercent: 0.00,
    currency: 'EUR',
    type: 'Cash',
    source: 'Boursobank',
    bankName: 'Boursobank',
    accountName: 'PEA'
  },
  {
    id: '8',
    instrument: 'USD Savings',
    symbol: 'USD',
    quantity: 10000,
    avgCost: 1.00,
    lastPrice: 1.00,
    marketValue: 10000.00,
    unrealizedPL: 0.00,
    unrealizedPLPercent: 0.00,
    currency: 'USD',
    type: 'Cash',
    source: 'Chase',
    bankName: 'Chase',
    accountName: 'Savings Account'
  },
  {
    id: 'untracked-demo-1',
    instrument: 'Untracked Private Startup',
    symbol: 'UNTRACKED_CORP_XYZ',
    quantity: 10,
    avgCost: 100.00,
    lastPrice: 0.00,
    marketValue: 1000.00,
    unrealizedPL: 0.00,
    unrealizedPLPercent: 0.00,
    currency: 'EUR',
    type: 'Equity',
    source: 'BoursoBank',
    bankName: 'BoursoBank',
    accountName: 'BoursoBank PEA'
  }
];

export const assetGroups: AssetGroup[] = [
  {
    id: 'grp1',
    name: 'Tech Giants',
    symbols: ['AAPL', 'NVDA', 'MSFT', 'GOOGL'],
    color: 'blue'
  },
  {
    id: 'grp2',
    name: 'Safe Haven',
    symbols: ['USD', 'EUR', 'XAU'],
    color: 'emerald'
  }
];

export function buildDemoTransactions(now: Date = new Date()): Transaction[] {
  return [
    {
      id: 't-untracked-demo-1',
      date: toLegacyDateTime(daysAgoISO(7, 9, 30, now)),
      type: 'Buy',
      instrument: 'Untracked Private Startup',
      symbol: 'UNTRACKED_CORP_XYZ',
      amount: 10,
      price: 100.00,
      total: 1000.00,
      currency: 'EUR',
      source: 'Boursobank',
      fees: 0.00,
      status: 'Completed',
      assetClass: 'Equity',
      bankName: 'Boursobank',
      accountName: 'PEA'
    },
    {
      id: 't1',
      date: toLegacyDateTime(yearsAgoISO(4, 11, 5, 8, 0, now)),
      type: 'Deposit',
      instrument: 'Euro Deposit',
      symbol: 'EUR',
      amount: 15000,
      price: 1.00,
      total: 15000.00,
      currency: 'EUR',
      source: 'Boursobank',
      fees: 0.00,
      status: 'Completed',
      assetClass: 'Cash',
      bankName: 'Boursobank',
      accountName: 'PEA'
    },
    {
      id: 't2',
      date: toLegacyDateTime(yearsAgoISO(4, 2, 10, 14, 30, now)),
      type: 'Buy',
      instrument: 'Apple Inc.',
      symbol: 'AAPL',
      amount: 100,
      price: 150.00,
      total: 15000.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'Equity'
    },
    {
      id: 't3',
      date: toLegacyDateTime(yearsAgoISO(3, 8, 18, 16, 0, now)),
      type: 'Buy',
      instrument: 'Microsoft Corporation',
      symbol: 'MSFT',
      amount: 20,
      price: 380.00,
      total: 7600.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'Equity'
    },
    {
      id: 't4',
      date: toLegacyDateTime(yearsAgoISO(3, 2, 10, 10, 0, now)),
      type: 'Buy',
      instrument: 'Vanguard Total World ETF',
      symbol: 'VT',
      amount: 50,
      price: 90.00,
      total: 4500.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 2.50,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't5',
      date: toLegacyDateTime(yearsAgoISO(2, 4, 15, 11, 30, now)),
      type: 'Buy',
      instrument: 'Amundi MSCI World UCITS ETF',
      symbol: 'CW8',
      amount: 30,
      price: 420.00,
      total: 12600.00,
      currency: 'EUR',
      source: 'Boursobank',
      fees: 0.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't6',
      date: toLegacyDateTime(yearsAgoISO(2, 0, 1, 16, 0, now)),
      type: 'Buy',
      instrument: 'Bitcoin',
      symbol: 'BTC',
      amount: 0.5,
      price: 45000.00,
      total: 22500.00,
      currency: 'USD',
      source: 'Binance',
      fees: 22.50,
      status: 'Completed',
      assetClass: 'Crypto'
    },
    {
      id: 't7',
      date: toLegacyDateTime(yearsAgoISO(2, 0, 1, 16, 30, now)),
      type: 'Buy',
      instrument: 'Ethereum',
      symbol: 'ETH',
      amount: 3.5,
      price: 2800.00,
      total: 9800.00,
      currency: 'USD',
      source: 'Binance',
      fees: 9.80,
      status: 'Completed',
      assetClass: 'Crypto'
    },
    // Monthly DCA purchases spread across the last 12 months
    {
      id: 't-dca-12',
      date: toLegacyDateTime(monthsAgoISO(12, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Amundi MSCI World UCITS ETF',
      symbol: 'CW8',
      amount: 2,
      price: 430.00,
      total: 860.00,
      currency: 'EUR',
      source: 'Boursobank',
      fees: 0.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-dca-11',
      date: toLegacyDateTime(monthsAgoISO(11, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Vanguard Total World ETF',
      symbol: 'VT',
      amount: 5,
      price: 92.00,
      total: 460.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-dca-10',
      date: toLegacyDateTime(monthsAgoISO(10, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Microsoft Corporation',
      symbol: 'MSFT',
      amount: 2,
      price: 390.00,
      total: 780.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'Equity'
    },
    {
      id: 't-dca-9',
      date: toLegacyDateTime(monthsAgoISO(9, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Amundi MSCI World UCITS ETF',
      symbol: 'CW8',
      amount: 2,
      price: 435.00,
      total: 870.00,
      currency: 'EUR',
      source: 'Boursobank',
      fees: 0.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-dca-8',
      date: toLegacyDateTime(monthsAgoISO(8, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Vanguard Total World ETF',
      symbol: 'VT',
      amount: 5,
      price: 95.00,
      total: 475.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-dca-7',
      date: toLegacyDateTime(monthsAgoISO(7, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Apple Inc.',
      symbol: 'AAPL',
      amount: 5,
      price: 165.00,
      total: 825.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'Equity'
    },
    {
      id: 't-dca-6',
      date: toLegacyDateTime(monthsAgoISO(6, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Amundi MSCI World UCITS ETF',
      symbol: 'CW8',
      amount: 2,
      price: 440.00,
      total: 880.00,
      currency: 'EUR',
      source: 'Boursobank',
      fees: 0.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-dca-5',
      date: toLegacyDateTime(monthsAgoISO(5, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Vanguard Total World ETF',
      symbol: 'VT',
      amount: 5,
      price: 98.00,
      total: 490.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-dca-4',
      date: toLegacyDateTime(monthsAgoISO(4, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Microsoft Corporation',
      symbol: 'MSFT',
      amount: 2,
      price: 400.00,
      total: 800.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'Equity'
    },
    {
      id: 't-dca-3',
      date: toLegacyDateTime(monthsAgoISO(3, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Amundi MSCI World UCITS ETF',
      symbol: 'CW8',
      amount: 2,
      price: 450.00,
      total: 900.00,
      currency: 'EUR',
      source: 'Boursobank',
      fees: 0.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-dca-2',
      date: toLegacyDateTime(monthsAgoISO(2, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Vanguard Total World ETF',
      symbol: 'VT',
      amount: 5,
      price: 100.00,
      total: 500.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-dca-1',
      date: toLegacyDateTime(monthsAgoISO(1, 15, 10, 0, now)),
      type: 'Buy',
      instrument: 'Apple Inc.',
      symbol: 'AAPL',
      amount: 5,
      price: 170.00,
      total: 850.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'Equity'
    },
    // Recent purchases and adjustments (between J-7 and J-1)
    {
      id: 't-recent-1',
      date: toLegacyDateTime(daysAgoISO(6, 10, 30, now)),
      type: 'Buy',
      instrument: 'Amundi MSCI World UCITS ETF',
      symbol: 'CW8',
      amount: 5,
      price: 460.00,
      total: 2300.00,
      currency: 'EUR',
      source: 'Boursobank',
      fees: 0.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-recent-2',
      date: toLegacyDateTime(daysAgoISO(4, 15, 0, now)),
      type: 'Buy',
      instrument: 'Vanguard Total World ETF',
      symbol: 'VT',
      amount: 5,
      price: 105.00,
      total: 525.00,
      currency: 'USD',
      source: 'Trade Republic',
      fees: 1.00,
      status: 'Completed',
      assetClass: 'ETF'
    },
    {
      id: 't-recent-3',
      date: toLegacyDateTime(daysAgoISO(2, 14, 15, now)),
      type: 'Sell',
      instrument: 'Ethereum',
      symbol: 'ETH',
      amount: 2.08,
      price: 3400.00,
      total: 7072.00,
      currency: 'USD',
      source: 'Binance',
      fees: 7.00,
      status: 'Completed',
      assetClass: 'Crypto'
    },
    {
      id: 't-recent-today',
      date: toLegacyDateTime(hoursAgoISO(2, now)),
      type: 'Buy',
      instrument: 'Amundi MSCI World UCITS ETF',
      symbol: 'CW8',
      amount: 1,
      price: 460.00,
      total: 460.00,
      currency: 'EUR',
      source: 'Boursobank',
      fees: 0.00,
      status: 'Completed',
      assetClass: 'ETF',
      bankName: 'Boursobank',
      accountName: 'PEA'
    }
  ];
}

export function buildDemoAlerts(now: Date = new Date()): Alert[] {
  return [
    {
      id: 'a1',
      type: 'warning',
      category: 'security',
      title: 'Mapping Issues',
      message: 'Review and resolve mapping issues for 3 imported transactions.',
      titleKey: 'notifications:demo.mappingTitle',
      messageKey: 'notifications:demo.mapping',
      params: { number: 3 },
      date: daysAgoISO(1, 9, 30, now),
      read: false,
      archived: false,
      actionUrl: '/import-history',
      dedupKey: 'seed-mapping-issues'
    },
    {
      id: 'a2',
      type: 'success',
      category: 'portfolio',
      title: 'Dividend Received',
      message: 'You received $45.20 in dividends from AAPL.',
      titleKey: 'notifications:demo.dividendTitle',
      messageKey: 'notifications:demo.dividend',
      params: { symbol: 'AAPL', amount: 45.2, currency: 'USD' },
      date: daysAgoISO(3, 14, 15, now),
      read: false,
      archived: false,
      actionUrl: '/positions',
      dedupKey: 'seed-dividend-aapl'
    }
  ];
}

export function buildDemoAlertRules(now: Date = new Date()): AlertRule[] {
  return [
    {
      id: 'rule-btc-target',
      name: 'BTC > $60,000',
      metric: 'price_above',
      symbol: 'BTC',
      threshold: 60000,
      enabled: true,
      createdAt: daysAgoISO(14, 10, 0, now)
    },
    {
      id: 'rule-aapl-pl',
      name: 'AAPL P&L > +15%',
      metric: 'pl_percent_above',
      symbol: 'AAPL',
      threshold: 15,
      enabled: true,
      createdAt: daysAgoISO(10, 12, 0, now)
    }
  ];
}

export const financialGoals: FinancialGoal[] = [
  {
    id: 'g1',
    title: 'Save for Down Payment',
    targetAmount: 100000,
    method: 'dynamic',
    linkedAssets: [
        { type: 'class', id: 'Cash', name: 'All Cash', percentage: 100 },
        { type: 'asset', id: 'AAPL', name: 'TechCorp', percentage: 50 }
    ],
    isPinned: true,
    iconType: 'home',
    color: 'blue'
  },
  {
    id: 'g2',
    title: 'Études Supérieures Enfants',
    targetAmount: 50000,
    method: 'dynamic',
    linkedAssets: [
        { type: 'class', id: 'Cash', name: 'Livret A', percentage: 50 }
    ],
    isPinned: true,
    iconType: 'other',
    color: 'blue'
  },
  {
    id: 'g3',
    title: 'Emergency Fund',
    targetAmount: 25000,
    method: 'dynamic',
    linkedAssets: [
        { type: 'class', id: 'Crypto', name: 'All Crypto', percentage: 20 }
    ],
    isPinned: true,
    iconType: 'emergency',
    color: 'emerald'
  }
];

/** Badges the demo account already has, at their first level */
const DEMO_BADGES: ReadonlySet<string> = new Set(['ac1', 'ac3', 'ac4', 'ac8']);
export const achievements: Achievement[] = ACHIEVEMENTS.map(badge => (DEMO_BADGES.has(badge.id) ? { ...badge, currentLevel: 1, unlocked: true } : badge));
