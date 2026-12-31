import { useState } from 'react';

/**
 * What is being typed over a saved value. When that value changes, it takes the place of the text in the same render:
 * an effect would do it a little after the field shows, and wipe out what was typed in between.
 */
export function useDraft(value: string): [string, (text: string) => void] {
    const [text, setText] = useState(value);
    const [over, setOver] = useState(value);
    if (over !== value) {
        setOver(value);
        setText(value);
    }
    return [text, setText];
}
