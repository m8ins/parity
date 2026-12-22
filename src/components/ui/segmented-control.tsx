'use client';

import * as React from 'react';
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group';

import { cn } from '@/lib/utils';

/** Either/or choice in a form. Radix RadioGroup supplies roles, arrow keys and
 * the form value; without a value no thumb is shown. */
function SegmentedControl({ options, value, className, ...props }: Omit<React.ComponentProps<typeof RadioGroupPrimitive.Root>, 'children'> & {
  options: { value: string; label: string; /** Focus target. */ id?: string }[];
}) {
  const index = options.findIndex(option => option.value === value);
  return (
    <RadioGroupPrimitive.Root data-slot="segmented-control" value={value} className={cn('parity-segmented', className)}
      style={{ '--segment-count': options.length, '--segment-index': index } as React.CSSProperties} {...props}>
      {index >= 0 && <span className="parity-segment-thumb" aria-hidden="true" />}
      {options.map(option => (
        <RadioGroupPrimitive.Item key={option.value} id={option.id} value={option.value} className="parity-segment">{option.label}</RadioGroupPrimitive.Item>
      ))}
    </RadioGroupPrimitive.Root>
  );
}

export { SegmentedControl };
