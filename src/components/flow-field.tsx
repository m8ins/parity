import type { ComponentProps } from 'react';
import { Input } from './ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from './ui/input-group';

/** One labelled input of a focused flow. An error takes the place of the hint. */
export function FlowField({ id, label, unit, error, hint, live = false, ...input }: Omit<ComponentProps<'input'>, 'id'> & {
  id: string; label: string; unit?: string; error?: string; hint?: string; /** Announces the note while typing. */ live?: boolean;
}) {
  const note = error || hint;
  const props = { ...input, id, autoComplete: 'off', 'aria-invalid': Boolean(error), 'aria-describedby': note ? `${id}-note` : undefined };
  return <div className="setup-field">
    <label htmlFor={id}>{label}</label>
    {unit ? <InputGroup><InputGroupInput {...props} inputMode="decimal" /><InputGroupAddon align="inline-end"><InputGroupText>{unit}</InputGroupText></InputGroupAddon></InputGroup>
      : <Input {...props} />}
    {(live || note) && <p className={error ? 'form-error' : 'setup-hint'} id={`${id}-note`} aria-live={live ? 'polite' : undefined}>{note}</p>}
  </div>;
}
