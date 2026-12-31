import type { MappingTemplate } from '../types/types.backend';

const KNOWN_SINCE = '2021-01-01T00:00:00.000Z';

/** Files the import reads without asking anything, until the user changes the list. */
export const DEFAULT_MAPPING_TEMPLATES: readonly MappingTemplate[] = [
    {
        id: 'tpl-binance-history',
        ownerId: 'default-user',
        name: 'Binance Transaction History',
        instituteId: 'inst-binance',
        mappings: {
            transactionDate: 'UTC_Time',
            type: 'Operation',
            rawType: 'Operation',
            assetSymbol: 'Coin',
            amountPrimary: 'Change',
            rawLabel: 'Remark'
        },
        isPreset: true,
        createdAt: KNOWN_SINCE,
        updatedAt: KNOWN_SINCE
    },
    {
        id: 'tpl-bourso-export',
        ownerId: 'default-user',
        name: 'BoursoBank Export',
        instituteId: 'inst-bourso',
        mappings: {
            transactionDate: 'dateOp',
            valueDate: 'dateVal',
            rawLabel: 'label',
            amountPrimary: 'amount',
            balanceAfter: 'accountBalance',
            assetSymbol: 'EUR'
        },
        dateFormat: 'DD/MM/YYYY',
        delimiter: ';',
        isPreset: true,
        createdAt: KNOWN_SINCE,
        updatedAt: KNOWN_SINCE
    },
    {
        id: 'tpl-traderepublic',
        ownerId: 'default-user',
        name: 'Trade Republic',
        instituteId: 'inst-traderepublic',
        mappings: {
            transactionDate: 'Date',
            type: 'Type',
            assetIsin: 'ISIN',
            assetSymbol: 'Name',
            quantity: 'Shares',
            priceUnit: 'Price',
            amountPrimary: 'Amount'
        },
        isPreset: true,
        createdAt: KNOWN_SINCE,
        updatedAt: KNOWN_SINCE
    }
];
