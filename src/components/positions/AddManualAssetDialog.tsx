/**
 * "Add an asset" (Epic E34): an asset held outside the market — coins and bars, jewellery, and the other
 * classes — with its purchase. A precious metal follows its metal's price; the others take a value entered
 * by hand, kept in their dated history.
 */
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import Button from '../Button';
import { useData } from '../../context/DataContext';
import { useAuth } from '../../context/AuthContext';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { accountService } from '../../services/instituteService';
import {
    MANUAL_ASSET_TYPES,
    createManualAsset,
    ensureHoldingAccount,
    type ManualAssetError,
    type ManualAssetInput,
    type ManualAssetType,
} from '../../services/portfolio/manualAssetService';
import { buildMetalDetails } from '../../services/portfolio/metalValuation';
import { localDay } from '../../services/portfolio/valuationHistory';
import { MetalDetailsFields, metalInputFrom } from './MetalDetailsFields';
import { RealEstateDetailsFields, realEstateInputFrom } from './RealEstateDetailsFields';
import {
    CollectibleDetailsFields, PrivateEquityDetailsFields, VehicleDetailsFields, collectibleInputFrom, privateEquityInputFrom, vehicleInputFrom,
} from './ObjectDetailsFields';
import { buildPrivateEquityDetails, isLentAmount, valuationBasisOf } from '../../services/portfolio/privateAssets';
import { buildCollectibleDetails } from '../../services/portfolio/collectibles';
import { buildVehicleDetails } from '../../services/portfolio/vehicleValuation';
import { buildRealEstateDetails, isSharedProperty, isValidShare, propertyPurchase } from '../../services/portfolio/realEstate';
import { formatCurrency } from '../../utils/currency';

interface AddManualAssetDialogProps {
    onClose: () => void;
    /** Class selected when the dialog opens */
    initialType?: ManualAssetType;
    /** 'page': the form inside the Add page (TGLA-331), without overlay, focus trap or close button */
    variant?: 'dialog' | 'page';
}

const NEW_ACCOUNT = '__new__';
const fieldClass = 'w-full bg-subtle text-primary border border-subtle text-sm rounded-lg p-2.5 focus:ring-primary focus:border-primary';
const labelClass = 'block text-xs font-medium text-secondary mb-1';

const parseNumber = (text: string): number | undefined => {
    const value = parseFloat(text.replace(',', '.'));
    return Number.isFinite(value) ? value : undefined;
};

interface AccountOption {
    id: string;
    name: string;
    currency: string;
}

export const AddManualAssetDialog: React.FC<AddManualAssetDialogProps> = ({ onClose, initialType = 'precious_metal', variant = 'dialog' }) => {
    const { t, i18n } = useTranslation('portfolio');
    const { refreshData } = useData();
    const { user } = useAuth();
    const prefCurrency = (user?.preferences?.currency || 'EUR').toUpperCase();
    const dialogRef = useRef<HTMLDivElement>(null);
    const isPage = variant === 'page';
    useFocusTrap(dialogRef, !isPage);
    useEscapeKey(onClose, !isPage);
    const id = useId();

    const [type, setType] = useState<ManualAssetType>(initialType);
    const [metal, setMetal] = useState(() => metalInputFrom(undefined));
    const [property, setProperty] = useState(() => realEstateInputFrom(undefined));
    // Share of the property held, in percent (50 for a property bought as a couple)
    const [share, setShare] = useState('100');
    const [object, setObject] = useState(() => collectibleInputFrom(undefined));
    const [vehicle, setVehicle] = useState(() => vehicleInputFrom(undefined));
    const [holding, setHolding] = useState(() => privateEquityInputFrom(undefined));
    const [name, setName] = useState('');
    const [nameEdited, setNameEdited] = useState(false);
    const [accounts, setAccounts] = useState<AccountOption[] | null>(null);
    const [accountId, setAccountId] = useState('');
    const [newAccountName, setNewAccountName] = useState(() => t('positions.addAsset.defaultAccount'));
    const [purchaseDate, setPurchaseDate] = useState(localDay());
    const [quantity, setQuantity] = useState('1');
    const [unitPrice, setUnitPrice] = useState('');
    const [fees, setFees] = useState('');
    const [currentValue, setCurrentValue] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<ManualAssetError | 'save_failed' | null>(null);

    useEffect(() => {
        let cancelled = false;
        void accountService.getAccounts().then(list => {
            if (cancelled) return;
            const usable = list.filter(item => item.isActive !== false && item.type !== 'checking');
            // Accounts that hold physical assets come first: a brokerage account is rarely where a house belongs
            const holding = usable.filter(item => item.type === 'other');
            const options = [...holding, ...usable.filter(item => item.type !== 'other')]
                .map(item => ({ id: item.id, name: item.name, currency: (item.defaultCurrency || 'EUR').toUpperCase() }));
            setAccounts(options);
            setAccountId(current => current || holding[0]?.id || NEW_ACCOUNT);
        });
        return () => { cancelled = true; };
    }, []);

    const isMetal = type === 'precious_metal';
    const builtMetal = isMetal ? buildMetalDetails(metal) : null;
    const isProperty = type === 'real_estate';
    const builtProperty = isProperty ? buildRealEstateDetails(property) : null;
    // A property is bought by a share of the whole; SCPI parts by the unit
    const shared = isProperty && isSharedProperty(property);
    const sharePercent = parseNumber(share);
    const isVehicle = type === 'vehicle';
    // Details of an object or a vehicle (TGLA-280)
    const isUnlisted = type === 'private_equity';
    const builtOther = type === 'collectible'
        ? buildCollectibleDetails(object)
        : isVehicle ? buildVehicleDetails(vehicle) : isUnlisted ? buildPrivateEquityDetails(holding) : null;
    // A crowdfunding loan is bought by the amount lent: quantity = amount, unit price = 1 (TGLA-281)
    const lent = isUnlisted && isLentAmount(holding.vehicle);
    const basis = isUnlisted && builtOther?.ok && builtOther.details.kind === 'private_equity' ? valuationBasisOf(builtOther.details) : null;
    const builtDetails = builtMetal ?? builtOther;
    // A coin or bar of the catalog, or a brand and model, names the asset until the user types a name
    const brandAndModel = type === 'collectible'
        ? [object.brand, object.model]
        : isVehicle ? [vehicle.make, vehicle.model] : isUnlisted ? [holding.company] : [];
    const suggestedName = isMetal && metal.productId && metal.form !== 'jewellery'
        ? t(`metals.products.${metal.productId}`)
        : brandAndModel.map(part => part?.trim()).filter(Boolean).join(' ');
    const shownName = nameEdited ? name : suggestedName || name;
    const currency = accounts?.find(item => item.id === accountId)?.currency ?? prefCurrency;

    const input = useMemo((): ManualAssetInput | null => {
        const price = parseNumber(unitPrice);
        // An amount lent counts in units of 1: its value is entered for the whole claim
        const qty = lent ? price : parseNumber(quantity);
        if (qty === undefined || price === undefined) return null;
        const entered = parseNumber(currentValue);
        const value = lent && entered !== undefined ? (qty > 0 ? entered / qty : undefined) : entered;
        const fee = parseNumber(fees);
        if (isProperty) {
            if (!builtProperty?.ok || (shared && !isValidShare(sharePercent))) return null;
            const purchase = propertyPurchase({ details: builtProperty.details, price, sharePercent, parts: qty, fees: fee });
            return {
                type,
                name: shownName,
                accountId,
                purchaseDate,
                quantity: purchase.quantity,
                unitPrice: purchase.unitPrice,
                currency,
                ...(purchase.fees ? { fees: purchase.fees } : {}),
                details: builtProperty.details,
                ...(value !== undefined ? { currentValue: value } : {}),
            };
        }
        return {
            type,
            name: shownName,
            accountId,
            purchaseDate,
            quantity: qty,
            unitPrice: lent ? 1 : price,
            currency,
            ...(fee ? { fees: fee } : {}),
            ...(builtDetails?.ok ? { details: builtDetails.details } : {}),
            ...(!isMetal && value !== undefined ? { currentValue: value } : {}),
        };
    }, [type, shownName, accountId, purchaseDate, quantity, unitPrice, currency, fees, currentValue, isMetal, builtDetails, isProperty, builtProperty, shared, sharePercent, lent]);

    const canSave = Boolean(input && shownName.trim() && builtDetails?.ok !== false && (!isProperty || builtProperty?.ok) && accountId && !saving);

    const save = async (event: React.FormEvent): Promise<void> => {
        event.preventDefault();
        if (!input || !canSave) return;
        setSaving(true);
        setError(null);
        try {
            const account = accountId === NEW_ACCOUNT
                ? await ensureHoldingAccount({ institute: t('positions.addAsset.defaultInstitute'), account: newAccountName || t('positions.addAsset.defaultAccount') }, currency)
                : accountId;
            const result = await createManualAsset({ ...input, accountId: account });
            if (result.success === false) {
                setError(result.error);
                return;
            }
            await refreshData();
            onClose();
        } catch {
            setError('save_failed');
        } finally {
            setSaving(false);
        }
    };

    const form = (
                <form onSubmit={event => void save(event)} aria-labelledby={`${id}-title`} className="space-y-4">
                    <div className={`flex items-center justify-between border-b border-subtle pb-3 ${isPage ? 'hidden' : ''}`}>
                        <div>
                            <h3 id={`${id}-title`} className="text-lg font-bold text-primary">{t('positions.addAsset.title')}</h3>
                            <p className="text-xs text-tertiary">{t('positions.addAsset.subtitle')}</p>
                        </div>
                        <button type="button" onClick={onClose} className="p-1 rounded-lg hover:bg-subtle text-secondary" aria-label={t('positions.manualModal.cancel')}>
                            <X size={18} />
                        </button>
                    </div>

                    <div>
                        <label htmlFor={`${id}-type`} className={labelClass}>{t('positions.addAsset.type')}</label>
                        <select id={`${id}-type`} value={type} onChange={event => setType(event.target.value as ManualAssetType)} className={fieldClass}>
                            {MANUAL_ASSET_TYPES.map(value => <option key={value} value={value}>{t(`positions.editAsset.types.${value}`)}</option>)}
                        </select>
                    </div>

                    {isMetal && <MetalDetailsFields value={metal} onChange={setMetal} fieldClass={fieldClass} labelClass={labelClass} currency={currency} />}
                    {type === 'collectible' && <CollectibleDetailsFields value={object} onChange={setObject} fieldClass={fieldClass} labelClass={labelClass} currency={currency} />}
                    {isVehicle && <VehicleDetailsFields value={vehicle} onChange={setVehicle} fieldClass={fieldClass} labelClass={labelClass} />}
                    {isUnlisted && <PrivateEquityDetailsFields value={holding} onChange={setHolding} fieldClass={fieldClass} labelClass={labelClass} />}
                    {isProperty && <RealEstateDetailsFields value={property} onChange={setProperty} fieldClass={fieldClass} labelClass={labelClass} showCosts currency={currency} />}

                    <div>
                        <label htmlFor={`${id}-name`} className={labelClass}>{t('positions.addAsset.name')}</label>
                        <input
                            id={`${id}-name`}
                            type="text"
                            value={shownName}
                            maxLength={120}
                            onChange={event => { setName(event.target.value); setNameEdited(true); }}
                            className={fieldClass}
                            required
                        />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                        <div>
                            <label htmlFor={`${id}-account`} className={labelClass}>{t('positions.addAsset.account')}</label>
                            <select id={`${id}-account`} value={accountId} onChange={event => setAccountId(event.target.value)} className={fieldClass} disabled={accounts === null}>
                                {(accounts ?? []).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                                <option value={NEW_ACCOUNT}>{t('positions.addAsset.newAccount')}</option>
                            </select>
                        </div>
                        <div>
                            <label htmlFor={`${id}-date`} className={labelClass}>{t('positions.addAsset.purchaseDate')}</label>
                            <input id={`${id}-date`} type="date" value={purchaseDate} max={localDay()} onChange={event => setPurchaseDate(event.target.value)} className={fieldClass} required />
                        </div>
                    </div>
                    {accountId === NEW_ACCOUNT && (
                        <div>
                            <label htmlFor={`${id}-new-account`} className={labelClass}>{t('positions.addAsset.newAccountName')}</label>
                            <input id={`${id}-new-account`} type="text" value={newAccountName} maxLength={80} onChange={event => setNewAccountName(event.target.value)} className={fieldClass} />
                        </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                        {shared ? (
                            <div>
                                <label htmlFor={`${id}-share`} className={labelClass}>{t('positions.addAsset.share')}</label>
                                <input id={`${id}-share`} type="number" inputMode="decimal" min="0" max="100" step="any" value={share} onChange={event => setShare(event.target.value)} className={`${fieldClass} font-mono`} required />
                            </div>
                        ) : lent ? null : (
                            <div>
                                <label htmlFor={`${id}-quantity`} className={labelClass}>{t(isMetal ? 'positions.addAsset.units' : isProperty ? 'positions.addAsset.parts' : isUnlisted ? 'positions.addAsset.shares' : 'positions.addAsset.quantity')}</label>
                                <input id={`${id}-quantity`} type="number" inputMode="decimal" min="0" step="any" value={quantity} onChange={event => setQuantity(event.target.value)} className={`${fieldClass} font-mono`} required />
                            </div>
                        )}
                        <div className={lent ? 'col-span-2' : undefined}>
                            <label htmlFor={`${id}-price`} className={labelClass}>{t(shared ? 'positions.addAsset.propertyPrice' : isProperty ? 'positions.addAsset.partPrice' : lent ? 'positions.addAsset.amountLent' : isUnlisted ? 'positions.addAsset.subscriptionPrice' : 'positions.addAsset.unitPrice', { currency })}</label>
                            <input id={`${id}-price`} type="number" inputMode="decimal" min="0" step="any" value={unitPrice} onChange={event => setUnitPrice(event.target.value)} className={`${fieldClass} font-mono`} required />
                        </div>
                        <div>
                            <label htmlFor={`${id}-fees`} className={labelClass}>{t(shared ? 'positions.addAsset.otherFees' : 'positions.addAsset.fees')}</label>
                            <input id={`${id}-fees`} type="number" inputMode="decimal" min="0" step="any" value={fees} onChange={event => setFees(event.target.value)} className={`${fieldClass} font-mono`} />
                        </div>
                    </div>

                    {shared && input && (
                        <p className="text-xs text-secondary" aria-live="polite">
                            {t('positions.addAsset.propertyCost', {
                                share: (input.quantity * 100).toLocaleString(i18n.language, { maximumFractionDigits: 2 }),
                                amount: formatCurrency(input.quantity * input.unitPrice + (input.fees ?? 0), currency, i18n.language),
                            })}
                        </p>
                    )}

                    {isMetal ? (
                        <p className="text-[11px] text-tertiary">{t('positions.addAsset.metalValueHint')}</p>
                    ) : (
                        <div>
                            <label htmlFor={`${id}-value`} className={labelClass}>{t(shared ? 'positions.addAsset.propertyValue' : lent ? 'positions.addAsset.claimValue' : basis ? `positions.addAsset.basisValue.${basis}` : 'positions.addAsset.currentValue', { currency })}</label>
                            <input id={`${id}-value`} type="number" inputMode="decimal" min="0" step="any" value={currentValue} onChange={event => setCurrentValue(event.target.value)} aria-describedby={`${id}-value-hint`} className={`${fieldClass} font-mono`} />
                            <p id={`${id}-value-hint`} className="text-[11px] text-tertiary mt-1">{t(isVehicle ? 'positions.addAsset.vehicleValueHint' : 'positions.addAsset.currentValueHint')}</p>
                        </div>
                    )}

                    {error && (
                        <p role="alert" className="text-xs text-error">
                            {t(`positions.addAsset.errors.${error}`, { defaultValue: t('positions.addAsset.errors.save_failed') })}
                        </p>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-subtle">
                        <Button type="button" variant="ghost" size="sm" onClick={onClose}>{t('positions.manualModal.cancel')}</Button>
                        <Button type="submit" size="sm" disabled={!canSave}>{t('positions.addAsset.save')}</Button>
                    </div>
                </form>
    );

    if (isPage) {
        return (
            <div ref={dialogRef} className="rounded-2xl bg-card p-6 shadow-lg border border-border max-w-3xl" data-testid="add-asset-form">
                {form}
            </div>
        );
    }
    if (typeof document === 'undefined') return null;
    return createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className="bg-card border border-subtle rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl">
                {form}
            </div>
        </div>,
        document.body
    );
};
