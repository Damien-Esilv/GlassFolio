/**
 * How often an asset valued by hand or estimated asks for a fresh value (TGLA-282): every 3, 6, 9 or 12 months,
 * a custom interval, or never.
 */
import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_INTERVAL_MONTHS, MIN_INTERVAL_MONTHS, REMINDER_INTERVALS, isValidInterval } from '../../services/portfolio/revaluationReminders';

export interface ReminderChoice {
    intervalMonths: number;
    off: boolean;
    /** The custom interval field is shown */
    custom: boolean;
}

interface RevaluationReminderFieldProps {
    value: ReminderChoice;
    onChange: (value: ReminderChoice) => void;
    fieldClass: string;
    labelClass: string;
}

export const reminderChoiceFrom = (reminder: { intervalMonths: number; off: boolean }): ReminderChoice => ({
    ...reminder,
    custom: !REMINDER_INTERVALS.includes(reminder.intervalMonths),
});

export const RevaluationReminderField: React.FC<RevaluationReminderFieldProps> = ({ value, onChange, fieldClass, labelClass }) => {
    const { t } = useTranslation('portfolio');
    const id = useId();
    const selected = value.off ? 'off' : value.custom ? 'custom' : String(value.intervalMonths);

    const pick = (choice: string): void => {
        if (choice === 'off') onChange({ ...value, off: true });
        else if (choice === 'custom') onChange({ ...value, off: false, custom: true });
        else onChange({ intervalMonths: Number(choice), off: false, custom: false });
    };

    return (
        <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3 items-end">
                <div>
                    <label htmlFor={`${id}-interval`} className={labelClass}>{t('reminders.label')}</label>
                    <select id={`${id}-interval`} value={selected} onChange={event => pick(event.target.value)} className={fieldClass}>
                        {REMINDER_INTERVALS.map(months => <option key={months} value={String(months)}>{t('reminders.every', { count: months })}</option>)}
                        <option value="custom">{t('reminders.custom')}</option>
                        <option value="off">{t('reminders.off')}</option>
                    </select>
                </div>
                {selected === 'custom' && (
                    <div>
                        <label htmlFor={`${id}-months`} className={labelClass}>{t('reminders.months')}</label>
                        <input
                            id={`${id}-months`}
                            type="number"
                            inputMode="numeric"
                            min={MIN_INTERVAL_MONTHS}
                            max={MAX_INTERVAL_MONTHS}
                            step={1}
                            value={Number.isFinite(value.intervalMonths) ? value.intervalMonths : ''}
                            onChange={event => onChange({ ...value, intervalMonths: parseInt(event.target.value, 10) })}
                            className={`${fieldClass} font-mono`}
                        />
                    </div>
                )}
            </div>
            <p className="text-[11px] text-tertiary">{t(value.off ? 'reminders.offHint' : 'reminders.hint')}</p>
            {!value.off && !isValidInterval(value.intervalMonths) && (
                <p className="text-xs text-error" aria-live="polite">{t('reminders.invalid', { min: MIN_INTERVAL_MONTHS, max: MAX_INTERVAL_MONTHS })}</p>
            )}
        </div>
    );
};
