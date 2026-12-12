import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { pillSlots, slotTap } from '@/lib/habit-visuals/progress';
import { cn } from '@/lib/utils';
import { pillSlotText } from './pill-slot-text';
import { type PictureProps, ProgressText } from './shared';

const wellFill = 'color-mix(in oklch, var(--foreground) 14%, var(--card))';
const capsuleTail = 'color-mix(in oklch, var(--primary) 30%, var(--card))';

/**
 * One compartment of the box: a filled well with a coloured capsule while open and the lid standing up behind it; once
 * taken the capsule is gone, a check sits in the well and the lid has tilted back behind it.
 */
function Compartment({ taken }: { taken: boolean }) {
  return (
    <svg
      viewBox="0 0 40 34"
      aria-hidden="true"
      className="h-[34px] w-[40px] shrink-0 overflow-visible"
      fill="none"
      strokeLinejoin="round"
    >
      <path
        d="M7 14L10 2H30L33 14Z"
        strokeWidth="2"
        stroke={taken ? 'var(--done)' : 'var(--input)'}
        className="pill-lid picture-move"
        style={{ fill: 'var(--muted)', transform: taken ? 'scaleY(0.3)' : 'scaleY(1)' }}
      />
      <rect
        x="4"
        y="14"
        width="32"
        height="18"
        rx="5"
        strokeWidth="2.5"
        stroke={taken ? 'var(--done)' : 'var(--input)'}
        style={{ fill: wellFill }}
      />
      <g
        className="pill-capsule picture-move"
        style={{
          opacity: taken ? 0 : 1,
          transform: taken ? 'translateY(3px) scale(0.5)' : 'rotate(-16deg)',
        }}
      >
        <path d="M20 19.5h-5a4.5 4.5 0 0 0 0 9h5z" style={{ fill: 'var(--primary)' }} />
        <path d="M20 19.5h5a4.5 4.5 0 0 1 0 9h-5z" style={{ fill: capsuleTail }} />
        <rect
          x="10.5"
          y="19.5"
          width="19"
          height="9"
          rx="4.5"
          stroke="var(--primary)"
          strokeWidth="1.5"
        />
      </g>
      <path
        d="M14 23l4 4 8-8"
        stroke="var(--done)"
        strokeWidth="2.5"
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={taken ? 0 : 1}
        className="picture-move"
      />
    </svg>
  );
}

/** Columns of the box: one row up to four compartments, two even rows from five. */
function columns(slots: number): number {
  return slots <= 4 ? slots : Math.ceil(slots / 2);
}

/**
 * The pill box: a full-width day box under the habit's name with one toggle compartment per check-in, labelled with
 * the slot names the user gave (with the slot's time), else the slot's own reminder time, else "1st", "2nd", … (a lone
 * slot shows no label, its button is named "Today's pill"), with a slot's note under its label. Each tap names the slot it
 * ticks: only the next open slot can be taken and only the last taken slot can be taken back; any other tap changes
 * nothing and says why. The next open slot is outlined, and the line under the box names it (the row already shows the
 * count).
 */
export function Pills({ habit, busy, slots: ticked, onSetSlots, animate }: PictureProps) {
  const { t } = useTranslation();
  const [hint, setHint] = useState<{ text: string; forSlots: string } | null>(null);
  const slots = pillSlots(habit, ticked);
  const next = slots.find((slot) => !slot.taken);
  const tickedKey = ticked.join(',');
  const labelOf = (index: number) =>
    pillSlotText(slots[index]?.label ?? { kind: 'ordinal', position: index + 1 });
  const say = (text: string) => {
    setHint({ text: '', forSlots: tickedKey });
    requestAnimationFrame(() => setHint({ text, forSlots: tickedKey }));
  };
  const tapSlot = (slot: (typeof slots)[number]) => {
    if (busy) return;
    const tap = slotTap(slot.index, ticked, habit.timesPerDay);
    if (tap.kind === 'ahead')
      say(t('habitVisuals.today.pills.blockedAhead', { slot: labelOf(tap.next) }));
    else if (tap.kind === 'earlier')
      say(t('habitVisuals.today.pills.blockedEarlier', { slot: labelOf(tap.last) }));
    else onSetSlots(tap.slots, { kind: tap.kind, slot: pillSlotText(slot.label) });
  };
  const cols = columns(slots.length);
  const line = next
    ? t('habitVisuals.today.pills.progressNext', { slot: pillSlotText(next.label) })
    : t('habitVisuals.today.pills.progressAll');

  return (
    <div
      className="flex w-full min-w-0 flex-col gap-2"
      data-picture-motion={animate ? '' : undefined}
    >
      <ul
        className={cn(
          'grid rounded-xl border border-border bg-muted p-1',
          slots.length === 1 && 'w-[9rem]',
        )}
        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      >
        {slots.map((slot) => {
          const text = pillSlotText(slot.label);
          const isNext = slot === next;
          return (
            <li
              key={slot.index}
              className={cn(
                'flex min-w-0 border-dashed border-border',
                slot.index % cols !== 0 && 'border-l',
                slot.index >= cols && 'border-t',
              )}
            >
              <button
                type="button"
                aria-pressed={slot.taken}
                aria-disabled={busy || undefined}
                aria-label={
                  slot.note
                    ? t('habitVisuals.today.pills.slotNote', {
                        name: habit.name,
                        slot: text,
                        note: slot.note,
                      })
                    : t('habitVisuals.today.pills.slot', { name: habit.name, slot: text })
                }
                data-next={isNext ? '' : undefined}
                onClick={() => tapSlot(slot)}
                className={cn(
                  'flex min-h-[76px] w-full min-w-0 touch-manipulation select-none flex-col items-center justify-start gap-1.5 rounded-lg px-1 pt-2 pb-1.5 text-center hover:bg-[color-mix(in_oklch,var(--foreground)_6%,transparent)] aria-disabled:cursor-progress',
                  slot.label.kind === 'single' && 'justify-center',
                  isNext &&
                    'bg-[color-mix(in_oklch,var(--primary)_10%,transparent)] shadow-[inset_0_0_0_2px_var(--primary)]',
                )}
              >
                <Compartment taken={slot.taken} />
                {slot.label.kind !== 'single' && (
                  <span
                    className={cn(
                      'max-w-full text-[0.8125rem] leading-tight font-semibold tabular-nums [overflow-wrap:anywhere]',
                      slot.taken ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {text}
                  </span>
                )}
                {slot.note && (
                  <>
                    {' '}
                    <span className="-mt-1 line-clamp-2 max-w-full text-[0.75rem] leading-tight text-muted-foreground [overflow-wrap:anywhere]">
                      {slot.note}
                    </span>
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <ProgressText text={line} live={false} />
      <p role="status" className="text-[0.8125rem] text-muted-foreground empty:hidden">
        {hint?.forSlots === tickedKey ? hint.text : ''}
      </p>
    </div>
  );
}
