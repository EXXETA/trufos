import { FC, useEffect, useRef, useCallback, JSX } from 'react';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { RequestMethod } from 'shim/objects/request-method';
import { httpMethodColor } from '@/lib/http-method-color';
import { cn } from '@/lib/utils';

interface HttpMethodSelectProps {
  selectedHttpMethod: RequestMethod;
  onHttpMethodChange: (method: RequestMethod) => void;
}

export const HttpMethodSelect: FC<HttpMethodSelectProps> = ({
  selectedHttpMethod,
  onHttpMethodChange,
}) => {
  const httpMethodSelectRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (httpMethodSelectRef.current) {
      httpMethodSelectRef.current.className = httpMethodColor(selectedHttpMethod);
    }
  }, [httpMethodSelectRef?.current, selectedHttpMethod]);

  const renderItems = useCallback(() => {
    const items = [] as JSX.Element[];
    for (const method of Object.values(RequestMethod)) {
      if (method === RequestMethod.OPTIONS) {
        items.push(<SelectSeparator key="separator" />);
      }
      items.push(
        <SelectItem key={method} value={method} className={httpMethodColor(method)}>
          {method}
        </SelectItem>
      );
    }
    return items;
  }, []);

  // the longest method names need a wider trigger
  const isLongMethod = [RequestMethod.OPTIONS, RequestMethod.CONNECT].includes(selectedHttpMethod);

  return (
    <Select defaultValue={selectedHttpMethod} onValueChange={onHttpMethodChange}>
      {/* the right side joins the URL input, so its corners stay square, also while open */}
      <SelectTrigger
        className={cn(
          'ease p-[8px_8px_8px_16px] transition-colors duration-300',
          'rounded-r-none data-[state=open]:rounded-tr-none',
          { 'min-w-32': isLongMethod, 'min-w-25.5': !isLongMethod }
        )}
      >
        <SelectValue ref={httpMethodSelectRef}>
          <div className="mr-2">{selectedHttpMethod}</div>
        </SelectValue>
      </SelectTrigger>

      <SelectContent>
        <SelectGroup>{renderItems()}</SelectGroup>
      </SelectContent>
    </Select>
  );
};
