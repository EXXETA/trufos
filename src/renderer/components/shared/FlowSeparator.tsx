import type { ReactElement } from 'react';

/** A line with an arrow pointing down, from the source of an import or export to its target. */
export const FlowSeparator = (): ReactElement => (
  <div className="flex items-center justify-center">
    <div className="bg-separator h-px flex-1" />
    <div className="border-t-separator mx-5 h-0 w-0 border-x-[6px] border-t-8 border-x-transparent" />
    <div className="bg-separator h-px flex-1" />
  </div>
);
