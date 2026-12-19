import React, { useState } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import '../../../../src/i18n';
import { MultiSelectDropdown } from '../../../../src/components/ui/MultiSelectDropdown';
import { NumberStepper } from '../../../../src/components/ui/NumberStepper';

const OPTIONS = [{ id: 'a', label: 'Equities', count: 3 }, { id: 'b', label: 'ETFs', count: 2 }, { id: 'c', label: 'Crypto' }];

const Harness: React.FC<{ required?: boolean; initial?: string[] }> = ({ required, initial = [] }) => {
    const [selected, setSelected] = useState<string[]>(initial);
    return <><MultiSelectDropdown label="Class" options={OPTIONS} selected={selected} onChange={setSelected} allLabel="All" required={required} /><output>{selected.join(',')}</output></>;
};

describe('<MultiSelectDropdown /> (TGLA-335)', () => {
    it('opens a list, ticks options one by one and summarises the choice', () => {
        render(<Harness />);
        const button = screen.getByRole('button', { name: /Class\s*All/ });
        fireEvent.click(button);
        fireEvent.click(screen.getByRole('option', { name: /Equities/ }));
        expect(screen.getByRole('button', { name: /Class\s*Equities/ })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('option', { name: /ETFs/ }));
        expect(screen.getByRole('button', { name: /Class\s*2 selected/ })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('option', { name: /^All/ }));
        expect(document.querySelector('output')).toHaveTextContent('');
    });

    it('closes with Escape and keeps one option when required', () => {
        render(<Harness required initial={['a']} />);
        fireEvent.click(screen.getByRole('button', { name: /Class\s*Equities/ }));
        expect(screen.queryByRole('option', { name: /^All/ })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('option', { name: /Equities/ }));
        expect(document.querySelector('output')).toHaveTextContent('a');
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
});

describe('<NumberStepper /> (TGLA-335)', () => {
    const Stepper: React.FC = () => {
        const [value, setValue] = useState(5);
        return <NumberStepper label="Years" value={value} onChange={setValue} min={5} max={7} decimals={0} suffix="years" />;
    };

    it('steps within range and keeps typed values in range on blur', () => {
        render(<Stepper />);
        const input = screen.getByLabelText('Years');
        expect(screen.getByRole('button', { name: 'Decrease Years' })).toBeDisabled();
        fireEvent.click(screen.getByRole('button', { name: 'Increase Years' }));
        expect(input).toHaveValue('6');
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: '42' } });
        fireEvent.blur(input);
        expect(input).toHaveValue('7');
        fireEvent.keyDown(input, { key: 'ArrowDown' });
        expect(input).toHaveValue('6');
    });
});
