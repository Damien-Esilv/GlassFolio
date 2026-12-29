import { createLucideIcon, type LucideIcon } from 'lucide-react';
import type { LiabilityKind } from '../../../types/liabilities';

/**
 * GlassFolio's own marks for asset classes and loans (TGLA-340). Drawn on lucide's 24px grid with round
 * ends and made with lucide's factory, so they take the same props (size, className), the `.lucide` class
 * and its 1.5 stroke, and sit next to any lucide icon as one family. Each class gets a mark that says what
 * the asset is (a share certificate, a basket of lines, a coupon…), not a generic chart arrow shared by
 * several classes. Colour never lives in the mark: it comes from the class's stable dot.
 */
type Shape = ['path', { d: string }] | ['circle', { cx: number; cy: number; r: number }] | ['rect', { x: number; y: number; width: number; height: number; rx: number }] | ['ellipse', { cx: number; cy: number; rx: number; ry: number }];

const mark = (name: string, shapes: Shape[]): LucideIcon =>
    createLucideIcon(name, shapes.map(([tag, attrs], index) => [tag, { ...attrs, key: `${name}-${index}` }]));

const path = (d: string): Shape => ['path', { d }];

/** A share certificate: a framed title and a seal. */
export const EquityMark = mark('gf-equity', [
    ['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }],
    path('M7 9h7'),
    path('M7 12.5h4'),
    ['circle', { cx: 16, cy: 14.5, r: 2 }],
]);

/** A basket holding several lines: one fund, many holdings. */
export const EtfMark = mark('gf-etf', [
    path('M3.5 11h17l-1.7 8.2a1 1 0 0 1-1 .8H6.2a1 1 0 0 1-1-.8Z'),
    path('M8 11V7.5'),
    path('M12 11V4.5'),
    path('M16 11V6.5'),
    path('M9.5 14.5v2.5'),
    path('M14.5 14.5v2.5'),
]);

/** A coupon: a ticket with its tear line. */
export const BondMark = mark('gf-bond', [
    path('M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6Z'),
    path('M9 5v2'),
    path('M9 11v2'),
    path('M9 17v2'),
    path('M13 15l4-6'),
]);

/** A faceted coin: a token, not any one network's logo. */
export const CryptoMark = mark('gf-crypto', [
    ['circle', { cx: 12, cy: 12, r: 9 }],
    path('M12 6.5 15.5 12 12 17.5 8.5 12Z'),
    path('M8.5 12h7'),
]);

/** A passbook: the savings book of a livret. */
export const CashMark = mark('gf-cash', [
    ['rect', { x: 5, y: 3, width: 14, height: 18, rx: 2 }],
    path('M9 3v18'),
    path('M12.5 8h3'),
    path('M12.5 11.5h3'),
]);

/** An ingot seen from the front and the top. */
export const MetalMark = mark('gf-metal', [
    path('M3 18h18l-3-8H6Z'),
    path('M6 10l2-4h8l2 4'),
]);

/** A building with its door. */
export const RealEstateMark = mark('gf-real-estate', [
    path('M3 10.5 12 3.5l9 7'),
    path('M5 9v11h14V9'),
    path('M10 20v-5h4v5'),
]);

/** A watch: what a collection is often made of. */
export const CollectibleMark = mark('gf-collectible', [
    ['circle', { cx: 12, cy: 12, r: 5.5 }],
    path('M9 7 9.5 3h5l.5 4'),
    path('M9 17l.5 4h5l.5-4'),
    path('M12 10v2l1.5 1'),
]);

/** A car seen from the side. */
export const VehicleMark = mark('gf-vehicle', [
    path('M5 17H4a1 1 0 0 1-1-1v-4l2.5-5h13l2.5 5v4a1 1 0 0 1-1 1h-1'),
    path('M9 17h6'),
    path('M3 12h18'),
    ['circle', { cx: 7, cy: 17, r: 2 }],
    ['circle', { cx: 17, cy: 17, r: 2 }],
]);

/** An unlisted share: a certificate held under lock. */
export const PrivateEquityMark = mark('gf-private-equity', [
    path('M13 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v4'),
    path('M7 8h6'),
    path('M7 11.5h4'),
    ['rect', { x: 14, y: 14, width: 7, height: 6, rx: 1 }],
    path('M15.5 14v-1.5a2 2 0 0 1 4 0V14'),
]);

/** Anything else: a plain frame with three dots. */
export const OtherAssetMark = mark('gf-other-asset', [
    ['rect', { x: 3, y: 3, width: 18, height: 18, rx: 4 }],
    path('M8 12h.01'),
    path('M12 12h.01'),
    path('M16 12h.01'),
]);

/** Property loan repaid month by month: the house and its key. */
export const MortgageMark = mark('gf-mortgage', [
    path('M3 10.5 12 3.5l9 7'),
    path('M5 9v11h7'),
    ['circle', { cx: 16.5, cy: 14.5, r: 2.5 }],
    path('M18.3 16.3 21 19'),
    path('M19.6 17.6l-1.1 1.1'),
]);

/** Interest only, capital at the end: flat, then the drop. */
export const InFineMark = mark('gf-in-fine', [
    path('M4 6h13v12'),
    path('M4 20h16'),
    path('M14 15l3 3 3-3'),
]);

/** Zero-rate loan (PTZ): the house with a zero. */
export const ZeroRateMark = mark('gf-zero-rate', [
    path('M3 10.5 12 3.5l9 7'),
    path('M5 9v11h14V9'),
    ['ellipse', { cx: 12, cy: 14.5, rx: 2, ry: 2.75 }],
]);

/** Smoothed loan: payments that change in steps. */
export const StepLoanMark = mark('gf-step-loan', [
    path('M4 19h5v-5h5V9h5V4'),
]);

/** Bridge loan (prêt relais). */
export const BridgeLoanMark = mark('gf-bridge-loan', [
    path('M2 8h20'),
    path('M5 8v12'),
    path('M19 8v12'),
    path('M5 15a7 5 0 0 1 14 0'),
]);

/** Consumer credit: a receipt. */
export const ConsumerLoanMark = mark('gf-consumer-loan', [
    path('M5 3v18l2.5-1.5L10 21l2-1.5 2 1.5 2.5-1.5L19 21V3l-2.5 1.5L14 3l-2 1.5L10 3 7.5 4.5Z'),
    path('M9 9h6'),
    path('M9 13h6'),
]);

/** A loan from family: two people. */
export const FamilyLoanMark = mark('gf-family-loan', [
    ['circle', { cx: 8, cy: 7, r: 3 }],
    ['circle', { cx: 17, cy: 9, r: 2 }],
    path('M2.5 20a5.5 5.5 0 0 1 11 0'),
    path('M14.5 20a3.5 3.5 0 0 1 7 0'),
]);

/** Revolving credit: a line that refills. */
export const RevolvingLoanMark = mark('gf-revolving-loan', [
    path('M20 12a8 8 0 1 1-2.3-5.7'),
    path('M20 4v4h-4'),
    path('M9 12h6'),
]);

/** One mark per kind of loan. */
export const LIABILITY_MARKS: Record<LiabilityKind, LucideIcon> = {
    amortizing: MortgageMark,
    in_fine: InFineMark,
    zero_rate: ZeroRateMark,
    step: StepLoanMark,
    bridge: BridgeLoanMark,
    consumer: ConsumerLoanMark,
    auto: VehicleMark,
    family: FamilyLoanMark,
    revolving: RevolvingLoanMark,
};
