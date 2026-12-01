import type { ReactElement, ReactNode } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

const FILE_TYPE_LIST = new Intl.ListFormat('en', { type: 'disjunction' });

/**
 * Describes the file types of an importer or exporter.
 * @param name the name of the format, e.g. "Postman"
 * @param extensions the file extensions of the format, without the dot
 * @returns e.g. "Postman exports .json or .yaml files", or undefined if there are no extensions
 */
export function describeFileTypes(name: string, extensions: readonly string[]): string | undefined {
  if (extensions.length === 0) return undefined;
  return `${name} exports ${FILE_TYPE_LIST.format(extensions.map((extension) => `.${extension}`))} files`;
}

/** A tab of the {@link ImportExportDialog}, e.g. an importer or exporter. */
export interface ImportExportTab {
  id: string;
  name: string;
}

export interface ImportExportDialogProps {
  title: string;
  description?: string;
  tabs: ImportExportTab[];
  /** The ID of the shown tab. */
  value: string;
  onValueChange: (value: string) => void;
  tabsDisabled?: boolean;
  /** Called when the user closes the dialog. */
  onClose: () => void;
  /** The content of the shown tab. */
  children: ReactNode;
  /** Shown centered below the tab, e.g. the button that starts the import or export. */
  footer: ReactNode;
}

/**
 * The dialog of an import or export: a tab per format, the content of the shown tab and a footer.
 * It is always open: mount it while it should be shown.
 */
export const ImportExportDialog = ({
  title,
  description,
  tabs,
  value,
  onValueChange,
  tabsDisabled,
  onClose,
  children,
  footer,
}: ImportExportDialogProps): ReactElement => (
  <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent className="flex max-h-[90vh] w-190 max-w-3xl flex-col border-none shadow-none">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description && <DialogDescription>{description}</DialogDescription>}
      </DialogHeader>

      <Tabs value={value} onValueChange={onValueChange} className="flex min-h-0 flex-1 flex-col">
        <TabsList className="mt-1 mb-2 ml-0.5 overflow-visible">
          {tabs.map(({ id, name }) => (
            <TabsTrigger key={id} value={id} disabled={tabsDisabled}>
              {name}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent
          value={value}
          className="min-h-0 flex-1 overflow-auto rounded-none bg-transparent"
        >
          <div className="flex flex-col gap-6 pr-2">{children}</div>
        </TabsContent>
      </Tabs>

      <DialogFooter className="mt-2 justify-center gap-2 sm:justify-center">
        <div className="flex w-full justify-center">{footer}</div>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);
