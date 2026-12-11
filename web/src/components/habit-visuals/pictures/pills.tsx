import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { pillSlots, slotTap } from '@/lib/habit-visuals/progress';
import { cn } from '@/lib/utils';
import { pillSlotText } from './pill-slot-text';
import { type PictureProps, ProgressText } from './shared';

/** One compartment of the box: lid closed over a pill while open, lid flipped back with a check once taken. */
function Compartment({ taken }: { taken: boolean }) {
  return (
    <svg
      viewBox="0 0 40 30"
      aria-hidden="true"
      className="h-[30px] w-[40px] shrink-0 overflow-visible"
      fill="none"
      strokeWidth="2.5"
      strokeLinejoin="round"
    >
      <rect
        x="4"
        y="12"
        width="32"
        height="16"
        rx="5"
        stroke={taken ? 'var(--done)' : 'var(--input)'}
      />
      <rect
        x="14"
        y="17"
        width="12"
        height="7"
        rx="3.5"
        stroke="var(--muted-foreground)"
        strokeWidth="2"
        className="picture-move"
        opacity={taken ? 0 : 1}
      />
      <path
        d="M14 20l4 4 8-8"
        stroke="var(--done)"
        strokeLinecap="round"
        pathLength={1}
        strokeDasharray={1}
        strokeDashoffset={taken ? 0 : 1}
        className="picture-move"
      />
      <path
        d="M6 12 L10 2 L34 2 L36 12"
        stroke="var(--done)"
        className="pill-lid picture-move"
        opacity={taken ? 1 : 0}
        style={{ transform: taken ? undefined : 'scaleY(0)' }}
      />
      <rect
        x="4"
        y="6"
        width="32"
        height="8"
        rx="3"
        fill="var(--muted)"
        stroke="var(--input)"
        className="pill-lid picture-move"
        opacity={taken ? 0 : 1}
        style={{ transform: taken ? 'scaleY(0)' : undefined }}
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
 * the slot names the user gave (with the slot's time), else the slot's own reminder time, else "1st", "2nd", …, with a
 * slot's note under its label. Each tap names the slot it ticks: only the next open slot can be taken and only the last
 * taken slot can be taken back; any other tap changes nothing and says why. The next open slot is outlined, and the
 * line under the box names it (the row already shows the count).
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
        className="grid rounded-xl border border-border bg-muted p-1"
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
                  isNext &&
                    'bg-[color-mix(in_oklch,var(--primary)_10%,transparent)] shadow-[inset_0_0_0_2px_var(--primary)]',
                )}
              >
                <Compartment taken={slot.taken} />
                <span
                  className={cn(
                    'max-w-full text-[0.8125rem] leading-tight font-semibold tabular-nums [overflow-wrap:anywhere]',
                    slot.taken ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {text}
                </span>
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
