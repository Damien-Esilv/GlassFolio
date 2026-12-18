/**
 * Symbol field of the manual entry form (TGLA-268): suggests the assets already held, then searches online
 * (Yahoo Finance, CoinGecko) while typing. Picking a suggestion fills the symbol and the name. With no match,
 * a warning says the asset will be created without an automatic price; saving stays allowed.
 */
import React, { useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2, Search } from 'lucide-react';
import { searchLiveAssetsWithStatus, type SearchResultItem } from '../../services/assetSearchService';

export interface AssetSuggestion {
    symbol: string;
    name: string;
    /** Held already, or found online (with its market and type). */
    source: 'held' | 'online';
    exchange?: string;
    type?: SearchResultItem['type'];
}

interface AssetSymbolFieldProps {
    value: string;
    onChange: (symbol: string) => void;
    onPick: (asset: AssetSuggestion) => void;
    heldAssets: { symbol: string; name: string }[];
    inputClassName: string;
    labelClassName: string;
}

const MIN_QUERY = 2;
const DEBOUNCE_MS = 350;
const MAX_HELD = 5;

const AssetSymbolField: React.FC<AssetSymbolFieldProps> = ({ value, onChange, onPick, heldAssets, inputClassName, labelClassName }) => {
    const { t } = useTranslation('transactions');
    const listId = useId();
    const [open, setOpen] = useState(false);
    const [active, setActive] = useState(-1);
    const [online, setOnline] = useState<SearchResultItem[]>([]);
    const [searching, setSearching] = useState(false);
    /** Query the online results belong to, so a stale answer never shows under a newer text. */
    const [searchedFor, setSearchedFor] = useState('');
    const [picked, setPicked] = useState<string | null>(null);
    /** False when the online search could not answer (rate limit, outage): no result proves nothing then. */
    const [answered, setAnswered] = useState(true);

    const query = value.trim();
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;

    // Online search, debounced; skipped right after a pick and while offline
    useEffect(() => {
        if (query.length < MIN_QUERY || picked === query || offline) {
            setSearching(false);
            return;
        }
        let cancelled = false;
        setSearching(true);
        const timer = window.setTimeout(() => {
            searchLiveAssetsWithStatus(query)
                .catch(() => ({ results: [] as SearchResultItem[], answered: false }))
                .then(({ results, answered: reached }) => {
                    if (cancelled) return;
                    setOnline(results);
                    setAnswered(reached);
                    setSearchedFor(query);
                    setSearching(false);
                });
        }, DEBOUNCE_MS);
        return () => { cancelled = true; window.clearTimeout(timer); };
    }, [query, picked, offline]);

    const suggestions = useMemo((): AssetSuggestion[] => {
        if (!query) return [];
        const needle = query.toLowerCase();
        const held = heldAssets
            .filter(asset => asset.symbol.toLowerCase().includes(needle) || asset.name.toLowerCase().includes(needle))
            .slice(0, MAX_HELD)
            .map((asset): AssetSuggestion => ({ ...asset, source: 'held' }));
        const heldSymbols = new Set(held.map(asset => asset.symbol.toUpperCase()));
        const found = searchedFor === query
            ? online
                .filter(item => !heldSymbols.has(item.symbol.toUpperCase()))
                .map((item): AssetSuggestion => ({ symbol: item.symbol, name: item.name, exchange: item.exchange, type: item.type, source: 'online' }))
            : [];
        return [...held, ...found];
    }, [query, heldAssets, online, searchedFor]);

    const knownSymbol = useMemo(() => {
        const upper = query.toUpperCase();
        return heldAssets.some(asset => asset.symbol.toUpperCase() === upper)
            || (searchedFor === query && online.some(item => item.symbol.toUpperCase() === upper));
    }, [query, heldAssets, online, searchedFor]);

    const settled = !offline && query.length >= MIN_QUERY && picked !== query && !searching && searchedFor === query;
    const unavailable = settled && !answered && suggestions.length === 0;
    const noMatch = settled && answered && suggestions.length === 0;
    const notPicked = !noMatch && !unavailable && !offline && query.length >= MIN_QUERY && picked !== query && !searching && searchedFor === query && !knownSymbol;

    const pick = (asset: AssetSuggestion): void => {
        setPicked(asset.symbol.toUpperCase());
        onPick(asset);
        setOpen(false);
        setActive(-1);
    };

    const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
        if (!open) return;
        // Escape closes the list even while the search is still running
        if (event.key === 'Escape') {
            setOpen(false);
            return;
        }
        if (suggestions.length === 0) return;
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActive(index => (index + 1) % suggestions.length);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive(index => (index <= 0 ? suggestions.length - 1 : index - 1));
        } else if (event.key === 'Enter' && active >= 0) {
            event.preventDefault();
            pick(suggestions[active]);
        }
    };

    const showList = open && query.length > 0 && (suggestions.length > 0 || searching);

    return (
        <div className={labelClassName}>
            <label htmlFor={`${listId}-input`}>{t('importWizard.manualEntry.symbol')}</label>
            <div className="relative">
                <input
                    id={`${listId}-input`}
                    type="text"
                    role="combobox"
                    aria-expanded={showList}
                    aria-controls={listId}
                    aria-autocomplete="list"
                    aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
                    value={value}
                    autoComplete="off"
                    placeholder={t('importWizard.manualEntry.symbolPlaceholder')}
                    onChange={event => { onChange(event.target.value.toUpperCase()); setOpen(true); setActive(-1); }}
                    onFocus={() => setOpen(true)}
                    onBlur={() => window.setTimeout(() => setOpen(false), 150)}
                    onKeyDown={onKeyDown}
                    className={`${inputClassName} font-mono pr-9`}
                    required
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-tertiary pointer-events-none">
                    {searching ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
                </span>
                {showList && (
                    <div className="absolute z-20 mt-1 w-full max-h-72 overflow-y-auto bg-card border border-subtle rounded-lg shadow-xl">
                    {/* Only options in the listbox: the search status is announced beside it */}
                    <ul id={listId} role="listbox" aria-label={t('importWizard.manualEntry.symbol')} aria-busy={searching}>
                        {suggestions.map((asset, index) => (
                            <li
                                key={`${asset.source}-${asset.symbol}`}
                                id={`${listId}-${index}`}
                                role="option"
                                aria-selected={index === active}
                                onMouseDown={event => { event.preventDefault(); pick(asset); }}
                                className={`px-3 py-2 cursor-pointer flex items-center justify-between gap-3 ${index === active ? 'bg-card-hover' : 'hover:bg-card-hover'}`}
                            >
                                <span className="min-w-0">
                                    <span className="font-mono text-primary">{asset.symbol}</span>
                                    <span className="block text-secondary font-normal truncate">{asset.name}</span>
                                </span>
                                <span className="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-sm bg-subtle text-secondary">
                                    {asset.source === 'held'
                                        ? t('importWizard.manualEntry.search.held')
                                        : [asset.type ? t(`importWizard.manualEntry.search.types.${asset.type}`) : null, asset.exchange].filter(Boolean).join(' · ')}
                                </span>
                            </li>
                        ))}
                    </ul>
                    {searching && (
                        <div role="status" className="px-3 py-2 text-tertiary font-normal flex items-center gap-2">
                            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                            {t('importWizard.manualEntry.search.searching')}
                        </div>
                    )}
                    </div>
                )}
            </div>
            {unavailable ? (
                <span className="flex items-start gap-1.5 font-normal text-warning">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    {t('importWizard.manualEntry.search.unavailable')}
                </span>
            ) : noMatch ? (
                <span className="flex items-start gap-1.5 font-normal text-warning">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    {t('importWizard.manualEntry.search.noMatch', { symbol: query })}
                </span>
            ) : notPicked ? (
                <span className="block font-normal text-tertiary">{t('importWizard.manualEntry.search.pickHint')}</span>
            ) : offline ? (
                <span className="block font-normal text-tertiary">{t('importWizard.manualEntry.search.offline')}</span>
            ) : (
                <span className="block font-normal text-tertiary">{t('importWizard.manualEntry.symbolHint')}</span>
            )}
        </div>
    );
};

export default AssetSymbolField;
