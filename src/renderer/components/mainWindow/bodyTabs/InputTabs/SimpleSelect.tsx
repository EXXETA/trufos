import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export interface SimpleSelectProps<T> {
  value?: T;
  onValueChange: (value: T) => void;
  placeholder?: string;
  items: [T, string][];
}

export function SimpleSelect<T extends string>(props: SimpleSelectProps<T>) {
  const { value, onValueChange, placeholder, items } = props;

  return (
    <Select value={value} onValueChange={(value) => onValueChange(value as T)}>
      <SelectTrigger className="h-fit w-fit border-0 p-0">
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>

      <SelectContent>
        <SelectGroup>
          {items.map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
