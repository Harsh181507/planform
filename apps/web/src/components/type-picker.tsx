import { PROJECT_TYPES, type ProjectType } from '@planform/contracts';
import { useId } from 'react';
import { PROJECT_TYPE } from '@/lib/format';

export function TypePicker({ value, onChange }: { value: ProjectType; onChange: (t: ProjectType) => void }) {
  const name = useId();
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Kind of space</legend>
      <div className="flex flex-wrap gap-2">
        {PROJECT_TYPES.map((t) => (
          <label key={t} className="cursor-pointer rounded-sm border border-line-strong px-3 py-1.5 text-muted has-checked:border-trace has-checked:text-text has-focus-visible:outline-2 has-focus-visible:outline-pencil">
            <input type="radio" name={name} className="sr-only" checked={value === t} onChange={() => onChange(t)} />
            {PROJECT_TYPE[t]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
