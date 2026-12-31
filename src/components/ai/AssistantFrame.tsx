import React from 'react';

interface AssistantFrameProps extends React.ComponentProps<'aside'> {
  /** On a wide screen, in pixels */
  width: number;
}

/** Where the assistant sits: beside the page on a wide screen, over it on a phone. */
export const AssistantFrame: React.FC<AssistantFrameProps> = ({ width, className = '', ...aside }) => (
  <aside
    role="complementary"
    style={{ '--gf-ai-panel-w': `${width}px` } as React.CSSProperties}
    className={`fixed inset-0 lg:inset-auto lg:top-16 lg:right-0 lg:bottom-0 w-full lg:w-(--gf-ai-panel-w) bg-card lg:border-l border-subtle z-50 lg:z-30 flex flex-col shadow-float ${className}`}
    {...aside}
  />
);

export default AssistantFrame;
