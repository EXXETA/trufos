import type { ReactNode } from 'react';
import { toast } from '@/components/ui/sonner';

/** A problem with a part of a collection, e.g. of an import or an export. */
export interface ItemWarning {
  message: string;
  filePath?: string;
  itemName?: string;
}

/**
 * Shows the warnings of an import or an export in a toast, grouped by their message. Nothing is
 * shown if there are no warnings.
 * @param title the title of the toast
 * @param summary what the warnings mean for the user, shown above them
 * @param warnings the warnings to show
 */
export function showWarningsToast(
  title: string,
  summary: ReactNode,
  warnings: readonly ItemWarning[]
): void {
  if (warnings.length === 0) return;

  const groupedWarnings = warnings.reduce<Map<string, ItemWarning[]>>((groups, warning) => {
    const group = groups.get(warning.message) ?? [];
    group.push(warning);
    groups.set(warning.message, group);
    return groups;
  }, new Map());

  const visibleGroups = [...groupedWarnings.entries()].slice(0, 3);
  const hiddenGroupCount = groupedWarnings.size - visibleGroups.length;

  toast.warning(title, {
    description: (
      <div className="mt-1 space-y-2">
        <p>{summary}</p>
        <div className="space-y-1">
          {visibleGroups.map(([message, group]) => {
            const visibleItems = group
              .slice(0, 2)
              .map((warning) => warning.filePath ?? warning.itemName ?? 'Unknown item')
              .join(', ');
            const hiddenItemCount = group.length - 2;

            return (
              <div key={message}>
                <div className="text-foreground font-medium">{message}</div>
                <div className="text-muted-foreground">
                  {visibleItems}
                  {hiddenItemCount > 0 ? `, +${hiddenItemCount} more` : ''}
                </div>
              </div>
            );
          })}
        </div>
        {hiddenGroupCount > 0 ? (
          <div className="text-muted-foreground">+{hiddenGroupCount} more problem type(s)</div>
        ) : null}
      </div>
    ),
  });
}
