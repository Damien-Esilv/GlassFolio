/**
 * "Where your money goes" (TGLA-251): income sources → income → taxes / savings / spending →
 * details. Links are drawn in a gradient from the colour of their source to the colour of their target.
 */
import React, { useMemo } from 'react';
import { ResponsiveContainer, Sankey, Tooltip } from 'recharts';
import type { LinkProps, NodeProps } from 'recharts/types/chart/Sankey';
import { centredColumnOffsets } from '../../services/cashflow/sankeyLayout';
import { useTranslation } from 'react-i18next';
import { STAGGER_DELAY_MS } from '../../constants/animations';
import { CASHFLOW_ROLE_TOKENS } from '../../constants/cashflowPalette';
import { getCashflowCategoryTokens } from '../../constants/cashflowCategories';
import type { CashflowSankey, CashflowSankeyNode, CustomCashflowCategory } from '../../types/cashflow';
import type { CashflowLabels } from './useCashflowLabels';

/** Colour of a node, from its role in the flow. */
export function sankeyNodeColor(node: CashflowSankeyNode, custom: readonly CustomCashflowCategory[] = []): string {
    const roles = CASHFLOW_ROLE_TOKENS;
    if (node.kind === 'income') return roles.income.cssVar;
    if (node.categoryId === 'others') return roles.transfer.cssVar;
    if (node.categoryId === 'from_savings' || node.categoryId === 'group_savings') return roles.savings.cssVar;
    if (node.categoryId === 'available') return roles.available.cssVar;
    if (node.categoryId === 'group_expenses') return roles.expense.cssVar;
    if (node.categoryId === 'group_taxes' || node.id.startsWith('tax:')) return getCashflowCategoryTokens('taxes').cssVar;
    if (node.id.startsWith('savings:')) return roles.savings.cssVar;
    return node.categoryId ? getCashflowCategoryTokens(node.categoryId, custom).cssVar : roles.transfer.cssVar;
}

type SankeyPayload = CashflowSankeyNode & { name: string };

interface ShapeExtras {
    labels: CashflowLabels;
    custom: readonly CustomCashflowCategory[];
}

/** Node: a rounded bar and its "Name: amount" label (left of the first column, right of the others). */
const shorten = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Text drawn over the ribbons keeps a halo of the card colour so it stays readable. */
const HALO = { paintOrder: 'stroke' as const, stroke: 'var(--bg-card)', strokeWidth: 4, strokeLinejoin: 'round' as const };

/**
 * Entrance: the columns appear from left to right (two stagger steps apart), each ribbon drawn from its source one
 * step after its column. Node fade and ribbon drawing take the common duration (animate-fade-in, animate-flow-draw).
 */
const COLUMN_DELAY_MS = STAGGER_DELAY_MS * 2;
const NODE_PADDING = 18;
const MARGIN = { top: 12, right: 200, bottom: 12, left: 190 };
const columnOf = (node: unknown): number => {
    const depth = (node as { depth?: unknown } | undefined)?.depth;
    return typeof depth === 'number' ? depth : 0;
};

const SankeyNodeShape: React.FC<Partial<NodeProps> & ShapeExtras & { offsets: readonly number[] }> = ({ x = 0, y: rawY = 0, width = 0, height = 0, payload, labels, custom, offsets }) => {
    if (!payload) return null;
    // Each column centred on the chart's middle
    const y = rawY + (offsets[columnOf(payload)] ?? 0);
    const node = payload as unknown as SankeyPayload;
    const color = sankeyNodeColor(node, custom);
    const onLeft = node.kind === 'source';
    const name = shorten(labels.nodeName(node), node.kind === 'detail' ? 24 : 28);
    const textX = onLeft ? x - 8 : x + width + 8;
    const anchor = onLeft ? 'end' : 'start';
    const midY = y + height / 2;
    const tall = height >= 26;
    return (
        <g className="animate-fade-in" style={{ animationDelay: `${columnOf(payload) * COLUMN_DELAY_MS}ms` }}>
            <rect x={x} y={y} width={width} height={Math.max(height, 2)} rx={3} fill={color} />
            {tall ? (
                <>
                    <text x={textX} y={midY - 3} textAnchor={anchor} fontSize={12} fontWeight={500} fill="var(--text-primary)" {...HALO}>{name}</text>
                    <text x={textX} y={midY + 12} textAnchor={anchor} fontSize={12} fill="var(--text-secondary)" className="tabular-nums" {...HALO}>{labels.money(node.value)}</text>
                </>
            ) : (
                <text x={textX} y={midY + 4} textAnchor={anchor} fontSize={12} fill="var(--text-secondary)" {...HALO}>
                    <tspan fontWeight={500} fill="var(--text-primary)">{name}</tspan>
                    {` ${labels.money(node.value)}`}
                </text>
            )}
        </g>
    );
};

/**
 * Link: a ribbon with a source-to-target gradient. The gradient is placed in the chart's coordinates
 * (`userSpaceOnUse`): with the default bounding-box units, a perfectly horizontal ribbon (both ends at the
 * same height, as when two centred columns line up) has a zero-height box and SVG draws nothing at all.
 */
export const SankeyLinkShape: React.FC<Partial<LinkProps> & { custom: readonly CustomCashflowCategory[]; offsets: readonly number[]; idPrefix: string }> = ({
    sourceX = 0, targetX = 0, sourceY: rawSourceY = 0, targetY: rawTargetY = 0, sourceControlX = 0, targetControlX = 0, linkWidth = 0, index = 0, payload, custom, offsets, idPrefix,
}) => {
    if (!payload) return null;
    const sourceY = rawSourceY + (offsets[columnOf(payload.source)] ?? 0);
    const targetY = rawTargetY + (offsets[columnOf(payload.target)] ?? 0);
    const from = sankeyNodeColor(payload.source as unknown as CashflowSankeyNode, custom);
    const to = sankeyNodeColor(payload.target as unknown as CashflowSankeyNode, custom);
    const id = `${idPrefix}-link-${index}`;
    return (
        <g>
            <defs>
                <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={sourceX} y1={sourceY} x2={targetX} y2={sourceY}>
                    <stop offset="0%" stopColor={from} stopOpacity={0.45} />
                    <stop offset="100%" stopColor={to} stopOpacity={0.45} />
                </linearGradient>
            </defs>
            <path
                d={`M${sourceX},${sourceY} C${sourceControlX},${sourceY} ${targetControlX},${targetY} ${targetX},${targetY}`}
                fill="none"
                stroke={`url(#${id})`}
                strokeWidth={Math.max(linkWidth, 1)}
                pathLength={1}
                className="animate-flow-draw transition-opacity hover:opacity-80"
                style={{ animationDelay: `${columnOf(payload.source) * COLUMN_DELAY_MS + STAGGER_DELAY_MS}ms` }}
            />
        </g>
    );
};

const SankeyTooltip: React.FC<{ payload?: ReadonlyArray<{ payload?: unknown }>; labels: CashflowLabels }> = ({ payload, labels }) => {
    const { t } = useTranslation();
    const item = payload?.[0]?.payload as { source?: SankeyPayload; target?: SankeyPayload; value?: number } & Partial<SankeyPayload> | undefined;
    if (!item) return null;
    const title = item.source && item.target
        ? t('cashflow:sankey.tooltip', { from: labels.nodeName(item.source), to: labels.nodeName(item.target) })
        : labels.nodeName(item as SankeyPayload);
    return (
        <div className="bg-card border border-border px-3 py-2 rounded-xl text-xs">
            <p className="font-bold text-primary">{title}</p>
            <p className="text-secondary tabular-nums">{labels.money(item.value ?? 0)}</p>
        </div>
    );
};

export const CashflowSankeyChart: React.FC<{
    sankey: CashflowSankey;
    labels: CashflowLabels;
    customCategories: readonly CustomCashflowCategory[];
}> = ({ sankey, labels, customCategories }) => {
    const detailCount = sankey.nodes.filter(n => n.kind === 'detail' || n.kind === 'source').length;
    const height = Math.max(420, detailCount * 34);
    const data = useMemo(() => ({
        nodes: sankey.nodes.map(node => ({ ...node, name: labels.nodeName(node) })),
        links: sankey.links,
    }), [sankey, labels]);
    const offsets = centredColumnOffsets(data, height - MARGIN.top - MARGIN.bottom, NODE_PADDING);
    // Gradient ids unique to this chart, so two charts on one page never share a ribbon colour
    const idPrefix = `cashflow-${React.useId().replace(/:/g, '')}`;
    return (
        <div style={{ height }} className="w-full">
            <ResponsiveContainer width="100%" height="100%">
                <Sankey
                    data={data}
                    nodeWidth={12}
                    nodePadding={NODE_PADDING}
                    linkCurvature={0.5}
                    verticalAlign="top"
                    sort={false}
                    margin={MARGIN}
                    node={<SankeyNodeShape labels={labels} custom={customCategories} offsets={offsets} />}
                    link={<SankeyLinkShape custom={customCategories} offsets={offsets} idPrefix={idPrefix} />}
                >
                    <Tooltip content={({ payload }) => <SankeyTooltip payload={payload as ReadonlyArray<{ payload?: unknown }>} labels={labels} />} />
                </Sankey>
            </ResponsiveContainer>
        </div>
    );
};
