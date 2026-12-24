/**
 * Who files a return of their own (Epic E58 — TGLA-379; service-public F369 and F3085): a minor is on their parents'
 * one, a young adult chooses, anyone else files, even without income. Pure function.
 */
import { ageOn } from '../../household/household';
import type { FrParams } from '../../registry/schema';

const ADULT_AGE = 18;

/** `tax:prepare.duty.<status>` */
export type FilingStatus = 'minor' | 'choiceAtMajority' | 'choice' | 'choiceStudent' | 'required' | 'attached' | 'attachmentNotAllowed' | 'unknown';

export interface FilingDuty {
    status: FilingStatus;
    /** Being attached to the parents' return is still open to them */
    attachable: boolean;
}

export interface FilingFacts {
    birthDate?: string;
    studying: boolean;
    disabled: boolean;
    filing: 'own' | 'attached';
}

export function frFilingDuty(facts: FilingFacts, taxYear: string, youth: Pick<FrParams['youth'], 'attachmentBeforeAge' | 'studentAttachmentBeforeAge'>): FilingDuty {
    const status = ownStatus(facts, taxYear, youth);
    const attachable = status !== 'required' && status !== 'unknown';
    if (facts.filing === 'attached' && status !== 'minor') {
        return { status: status === 'required' ? 'attachmentNotAllowed' : 'attached', attachable };
    }
    return { status, attachable };
}

function ownStatus({ birthDate, studying, disabled }: FilingFacts, taxYear: string, youth: Pick<FrParams['youth'], 'attachmentBeforeAge' | 'studentAttachmentBeforeAge'>): FilingStatus {
    if (!birthDate) return 'unknown';
    if (ageOn(birthDate, `${taxYear}-12-31`) < ADULT_AGE) return 'minor';
    const age = ageOn(birthDate, `${taxYear}-01-01`);
    if (age < ADULT_AGE) return 'choiceAtMajority';
    if (age < youth.attachmentBeforeAge.value || disabled) return 'choice';
    return studying && age < youth.studentAttachmentBeforeAge.value ? 'choiceStudent' : 'required';
}
