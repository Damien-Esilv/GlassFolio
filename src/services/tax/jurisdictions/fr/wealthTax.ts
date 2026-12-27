/**
 * The property wealth tax (IFI), estimated from the properties of the portfolio and the loans linked to them
 * (Epic E57 — TGLA-397). Values are today's, when the law looks at 1 January; professional and partly exempt
 * properties are not told apart: enough to know whether a return is due. Pure; every figure from the registry.
 */
import type { LeverProperty } from '../../engine/levers';
import type { FrParams } from '../../registry/schema';

export interface FrWealthTax {
    /** Taxable value of the properties, after the allowance of the main residence */
    gross: number;
    debts: number;
    net: number;
    /** Above the limit: a return is due */
    due: boolean;
    tax: number;
}

export function frWealthTax(properties: readonly LeverProperty[], params: Pick<FrParams, 'wealthTax'>): FrWealthTax {
    const rules = params.wealthTax;
    // In bare ownership, the holder of the usufruct declares the whole value
    const taxed = properties.filter(({ holding }) => holding !== 'bare_ownership')
        .map(({ kind, value, debt }) => ({ value: kind === 'main_residence' ? value * (1 - rules.mainResidenceAllowance.value) : value, debt }));
    const gross = Math.round(taxed.reduce((sum, { value }) => sum + value, 0));
    const debts = Math.round(taxed.reduce((sum, { value, debt }) => sum + Math.min(value, debt), 0));
    const net = Math.max(0, gross - debts);
    const due = net > rules.realEstateThreshold.value;
    const scale = due ? rules.brackets.value.reduce((sum, { from, to, rate }) => sum + Math.max(0, Math.min(net, to ?? net) - from) * rate, 0) : 0;
    const relief = due && net < rules.reliefBelow.value ? Math.max(0, rules.reliefBase.value - net * rules.reliefRate.value) : 0;
    return { gross, debts, net, due, tax: Math.round(Math.max(0, scale - relief)) };
}
