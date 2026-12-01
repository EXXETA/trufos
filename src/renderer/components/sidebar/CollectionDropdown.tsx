import { useCallback, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { useCollectionActions, useCollectionStore } from '@/state/collectionStore';
import { useViewActions } from '@/state/viewStore';
import { RendererEventService } from '@/services/event/renderer-event-service';
import { CollectionBase } from 'shim/objects/collection';
import { cn } from '@/lib/utils';
import { CollectionIcon, SmallArrow } from '@/components/icons';
import { TypographyLineClamp } from '@/components/shared/TypographyLineClamp';
import { CollectionImport } from '@/view/CollectionImport';
import { CollectionCreate } from '@/view/CollectionCreate';

const eventService = RendererEventService.instance;

export default function CollectionDropdown() {
  const { changeCollection } = useCollectionActions();
  const { openCollectionRunner, openCollectionExport } = useViewActions();
  const collection = useCollectionStore((state) => state.collection);
  const [collections, setCollections] = useState<CollectionBase[]>([]);
  const [showImport, setShowImport] = useState(false);
  const [showCreate, setShowCreate] = useState(false);

  const loadCollections = useCallback(async () => {
    setCollections(await eventService.listCollections());
  }, [setCollections]);

  return (
    <DropdownMenu onOpenChange={(open) => open && loadCollections()}>
      {/* while open, the trigger and the content form one shape, like a select */}
      <DropdownMenuTrigger asChild>
        <Button
          variant="secondary"
          className="group flex justify-between border-0 data-[state=open]:rounded-t-[20px] data-[state=open]:rounded-b-none"
        >
          <TypographyLineClamp>{collection?.title}</TypographyLineClamp>

          <div className="transition-transform duration-300 ease-in-out group-data-[state=open]:rotate-180">
            <SmallArrow />
          </div>
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent
        sideOffset={0}
        avoidCollisions={false}
        className={cn(
          'data-[side=bottom]:slide-in-from-top-0 w-(--radix-dropdown-menu-trigger-width) rounded-t-none',
          'border-border bg-background-secondary border p-0',
          'max-h-[75vh] overflow-hidden',
          'text-(--text-secondary)'
        )}
      >
        <div className="bg-background-secondary sticky top-0 z-10">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setShowCreate(true)} className={'px-4 py-3'}>
              <span>New Collection</span>
            </DropdownMenuItem>

            <DropdownMenuItem onClick={() => setShowImport(true)} className={'px-4 py-3'}>
              <span>Import Collection</span>
            </DropdownMenuItem>

            <DropdownMenuItem onClick={openCollectionExport} className={'px-4 py-3'}>
              <span>Export Collection</span>
            </DropdownMenuItem>

            <DropdownMenuItem onClick={openCollectionRunner} className={'px-4 py-3'}>
              <span>Run Collection</span>
            </DropdownMenuItem>
          </DropdownMenuGroup>

          <DropdownMenuSeparator />
        </div>

        <div className="tabs-scrollbar max-h-[calc(75vh-136px)] overflow-y-auto">
          <DropdownMenuGroup>
            {collections.map(({ title, dirPath }, i) => (
              <DropdownMenuItem
                key={`${title}-${i}`}
                onClick={() => changeCollection(dirPath)}
                className={cn('flex px-4 py-3', collection?.dirPath === dirPath && 'bg-divider')}
              >
                <CollectionIcon size={16} color="secondary" />

                <div className="grid items-start gap-0">
                  <TypographyLineClamp contentClassname="text-xs">{title}</TypographyLineClamp>

                  <TypographyLineClamp contentClassname="text-[8px]">{dirPath}</TypographyLineClamp>
                </div>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </div>
      </DropdownMenuContent>

      {showImport && <CollectionImport onClose={() => setShowImport(false)} />}
      {showCreate && (
        <CollectionCreate loadCollections={loadCollections} onClose={() => setShowCreate(false)} />
      )}
    </DropdownMenu>
  );
}
