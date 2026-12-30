import React from 'react';

interface TriToggleProps {
  label: string;
  value: boolean | null | undefined;
  onChange: (val: boolean | null) => void;
  yesLabel?: string;
  noLabel?: string;
  unsureLabel?: string;
  amberBorder?: boolean;
}

export const TriToggle: React.FC<TriToggleProps> = ({
  label,
  value,
  onChange,
  yesLabel = 'Yes',
  noLabel = 'No',
  unsureLabel = 'Not sure',
  amberBorder = false,
}) => {
  const options: { label: string; val: boolean | null }[] = [
    { label: yesLabel, val: true },
    { label: noLabel, val: false },
    { label: unsureLabel, val: null },
  ];

  return (
    <div className="grid grid-cols-3 gap-sm" role="group" aria-label={label}>
      {options.map((opt) => {
        const active = value === opt.val || (value === undefined && opt.val === null);
        return (
          <button
            key={opt.label}
            type="button"
            onClick={() => onChange(opt.val)}
            className={
              active
                ? 'px-md py-sm rounded-DEFAULT bg-primary text-on-primary font-label text-label-md border border-primary transition-colors duration-150'
                : `px-md py-sm rounded-DEFAULT bg-surface-card text-on-surface-subtle font-label text-label-md border ${
                    amberBorder ? 'border-amber-border' : 'border-outline'
                  } hover:bg-surface-subtle transition-colors duration-150`
            }
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
};
