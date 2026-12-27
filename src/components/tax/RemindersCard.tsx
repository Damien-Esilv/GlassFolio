/** What has a date to be done by, from what the user told the app (TGLA-404). Absent when there is nothing to do. */
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import Button from '../Button';
import type { FiscalProfile } from '../../types/types.backend';
import { taxReminderService } from '../../services/tax/reminders/reminderService';
import type { TaxReminder } from '../../services/tax/reminders/reminders';
import { reminderText } from '../../services/tax/reminders/reminderText';
import { Card, OfficialLink } from './prepare/shared';

export const RemindersCard: React.FC<{ profile: FiscalProfile; currency: string }> = ({ profile, currency }) => {
    const { t, i18n } = useTranslation();
    const [reminders, setReminders] = useState<TaxReminder[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    const [failed, setFailed] = useState<string | null>(null);

    const read = useCallback(() => taxReminderService.list(profile), [profile]);
    useEffect(() => {
        let current = true;
        // The page says nothing about reminders it could not work out: the rest of it stays useful
        read().then(found => { if (current) setReminders(found); }).catch(() => { if (current) setReminders([]); });
        return () => { current = false; };
    }, [read]);

    const complete = async (id: string): Promise<void> => {
        setBusy(id);
        setFailed(null);
        try {
            if (await taxReminderService.complete(profile, id)) setReminders(await read());
            else setFailed(id);
        } catch {
            setFailed(id);
        } finally {
            setBusy(null);
        }
    };

    if (reminders.length === 0) return null;
    return (
        <Card id="tax-reminders" title={t('tax:reminders.title')} intro={t('tax:reminders.intro')}>
            <ul className="divide-y divide-subtle">
                {reminders.map(reminder => {
                    const { title, body, due, amount } = reminderText(reminder, (key, values) => t(key, values ?? {}), i18n.language, currency);
                    return (
                        <li key={reminder.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between">
                            <div className="min-w-0 space-y-1">
                                <p className="text-sm font-medium text-primary">{title}{amount && <span className="tabular-nums"> · {amount}</span>}</p>
                                <p className="text-xs leading-relaxed text-secondary">{body}</p>
                                {due && <p className={`text-xs font-medium ${reminder.late ? 'text-negative' : 'text-warning'}`}>{due}</p>}
                                {failed === reminder.id && <p role="alert" className="text-xs text-negative">{t('tax:reminders.failed')}</p>}
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1">
                                    {reminder.page && <Link to={reminder.page} className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">{t('tax:reminders.open')}<ArrowRight size={14} aria-hidden="true" /></Link>}
                                    {reminder.officialUrl && <OfficialLink href={reminder.officialUrl}>{t('tax:reminders.official')}</OfficialLink>}
                                </div>
                            </div>
                            <Button size="sm" variant="secondary" className="shrink-0 self-start" disabled={busy === reminder.id} aria-label={t('tax:reminders.doneNamed', { title })} onClick={() => { void complete(reminder.id); }}>
                                <Check size={14} aria-hidden="true" />{t('tax:reminders.done')}
                            </Button>
                        </li>
                    );
                })}
            </ul>
        </Card>
    );
};
