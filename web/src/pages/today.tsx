import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ListOrdered, Moon, Plus } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { TapLink } from '@/components/auth/busy-button';
import { EmptyState } from '@/components/empty-state';
import { Campfire, flareMs } from '@/components/fire/campfire';
import { useReminderReach, useReminderSettingsHash } from '@/components/habits/reminder-reach';
import { FiresideToday } from '@/components/fireside/fireside-today';
import { showsPicture } from '@/components/habit-visuals/pictures/habit-picture';
import {
  pillChangeOf,
  pillChangeText,
} from '@/components/habit-visuals/pictures/pill-slot-text';
import { DayJournal } from '@/components/journal/day-journal';
import { LetGoSection } from '@/components/letgo/letgo-section';
import { DeviceNotices } from '@/components/local/device-notices';
import { LiveRegion } from '@/components/live-region';
import { MomentDoor } from '@/components/moment/moment-door';
import { useDayPhase } from '@/components/scene/day-phase';
import { DayScene } from '@/components/scene/day-scene';
import { routineTitle } from '@/components/routines/routine-title';
import { TipSlot } from '@/components/tips/tip-slot';
import { checkButtonId } from '@/components/today/check-button';
import { HabitRow, habitRowId } from '@/components/today/habit-row';
import { NoteSheet, useNotedHabits } from '@/components/today/note-sheet';
import { RoutineRow, routineHeadingId } from '@/components/today/routine-row';
import { SectionToggle } from '@/components/today/section-toggle';
import { GraceNote } from '@/components/grace-note';
import { ListMenu, RowMenu, rowMenuButton } from '@/components/today/row-menu';
import { useReorder } from '@/components/today/use-reorder';
import { HearthIllustration } from '@/components/today/hearth-illustration';
import { readReward, type RewardKeyword } from '@/components/today/reward';
import { flySpark } from '@/components/today/spark-flight';
import { EmberLine, useEmberFire } from '@/components/today/todays-ember';
import { WhatsNewCard } from '@/components/today/whats-new-card';
import { YesterdayOpen } from '@/components/today/yesterday-open';
import { Button } from '@/components/ui/button';
import { Card, cardVariants } from '@/components/ui/card';
import { Notice } from '@/components/ui/notice';
import { Skeleton } from '@/components/ui/skeleton';
import { type ServerWait, UpgradeInProgress } from '@/components/upgrade-in-progress';
import { checkedIn, type DayEdit, reachedTarget, withDayEdit } from '@/lib/device-store';
import { sameSlots, slotsOf } from '@/lib/day-slots';
import { highlightMs } from '@/lib/guide/highlight';
import { clampCount } from '@/lib/habit-visuals/progress';
import { addDays, formatDate } from '@/lib/local-date';
import { useTopSky } from '@/lib/native/status-bar';
import { pulse } from '@/lib/moment/voice';
import {
  buildHabits,
  type Habit,
  isLetGo,
  type LocalDateString,
  offersNote,
  type Routine,
} from '@/lib/models';
import { dismissedNotices as dismissedNoticeIds, dismissNotice } from '@/lib/notices';
import { isPeriodic } from '@/lib/periods';
import { ApiError, asApiError, problemToMessage, unreachableKind } from '@/lib/problem';
import { habitQueryKey, historyKey, routinesKey, type TodayData, todayKey } from '@/lib/query-keys';
import { loadFreshMe } from '@/components/today/fresh-me';
import { api, auth, deviceSync } from '@/lib/services';
import { useStore } from '@/lib/store';
import { showToast } from '@/lib/toast';
import {
  notTodayOpen,
  openRoutines,
  rememberNotTodayOpen,
  rememberRoutineOpen,
  useCalmMode,
} from '@/lib/theme';
import {
  habitKey,
  moveKey,
  type NotTodayReason,
  orderAfterMove,
  planToday,
  routineKey,
  routineOrderAfterMove,
  type TodayItem,
} from '@/lib/today-plan';
import { cn } from '@/lib/utils';
import { weeklyFooterShown, weeklyHeadline } from '@/lib/weekly';

const unheardNoticeId = 'today-reminders-unheard';

/** Today's body: one column, from `lg` the door, notices and habits left and the day's cards right. */
const columns =
  'flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start 2xl:grid-cols-[minmax(0,1.8fr)_minmax(24rem,1fr)] 2xl:gap-8';

/** Someone is typing, or has a menu or dialog open. */
const busyElsewhere = () =>
  !!document.activeElement?.closest('input, textarea, select, [contenteditable], [role="menu"], [role="dialog"]');

interface Problem {
  heading: string;
  message: string;
}

/** A pill box tap's slots to save; `restore` puts back what an Undo took, without the reward or the note offer. */
interface SlotEdit {
  slots: number[];
  restore?: boolean;
}

async function loadToday(): Promise<TodayData> {
  await loadFreshMe().catch(() => null);
  const today = auth.me.get()?.localToday ?? null;
  const [habits, lowDays, weekly, routines] = await Promise.allSettled([
    api.listHabits(),
    today ? api.listLowDays(today, today) : Promise.reject(new Error('no local day')),
    api.weeklyStats(),
    api.listRoutines(),
  ]);
  if (habits.status === 'rejected') throw habits.reason;
  return {
    habits: buildHabits(habits.value),
    letGo: habits.value.filter(isLetGo),
    lowDayToday: lowDays.status === 'fulfilled' && today ? lowDays.value.includes(today) : null,
    weekly: weekly.status === 'fulfilled' ? weekly.value : null,
    routines: routines.status === 'fulfilled' ? routines.value : null,
  };
}

/** `/today`: today's habits with check-ins, the low-day switch, Today's ember and the weekly summary. */
export default function TodayPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: todayKey, queryFn: loadToday, structuralSharing: false });
  const { data, refetch } = query;
  const loadError = query.error instanceof ApiError ? query.error : null;
  const [heldWait, setHeldWait] = useState<{ error: ApiError; wait: ServerWait } | null>(null);
  const loadKind = loadError && unreachableKind(loadError);
  const waiting = data
    ? null
    : query.error
      ? loadError && (loadKind === 'updating' || loadKind === 'unreachable')
        ? { error: loadError, wait: loadKind }
        : null
      : heldWait;
  if (waiting?.error !== heldWait?.error) setHeldWait(waiting);
  const me = useStore(auth.me);
  const today: LocalDateString | null = me?.localToday ?? null;
  const showStreaks = me?.showStreaks !== false;
  const synced = useStore(deviceSync.synced);
  const firstSynced = useRef(synced);
  const reduceMotion = useReducedMotion();
  const reach = useReminderReach();
  const dismissedNotices = useStore(dismissedNoticeIds);
  const reminderHash = useReminderSettingsHash();
  const yesterday = today ? addDays(today, -1) : null;
  const focusAfter = useRef<string | null>(null);

  const inFlight = useRef(new Set<string>());
  const latestToggle = useRef<
    ((habit: Habit, to?: number, focusCheckAfter?: boolean, slotEdit?: SlotEdit) => Promise<void>) | null
  >(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [rewards, setRewards] = useState<ReadonlyMap<string, RewardKeyword>>(new Map());
  const [lowDayBusy, setLowDayBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** The name of the habit whose note offer "Not for this habit" just turned off. */
  const [offerOffFor, setOfferOffFor] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const openHabit = searchParams.get('habit');
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const calm = useCalmMode();
  const order = me?.todayOrder ?? null;
  const [laterOpen, setLaterOpen] = useState(notTodayOpen);
  const [routinesOpen, setRoutinesOpen] = useState(openRoutines);
  const [note, setNote] = useState<{
    habit: { id: string; name: string };
    afterCheckIn: boolean;
    session: number;
  } | null>(null);
  const noted = useNotedHabits(today, !!data);
  const [noteOpen, setNoteOpen] = useState(false);
  const playing = useRef(new Set<string>());
  const lastCheckIn = useRef<string | null>(null);
  const pendingNote = useRef<Habit | null>(null);
  const noteOffer = useRef(0);
  /** Runs while the campfire flares, until `flareEnds`. */
  const flaring = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flareEnds = useRef(0);
  const orderSeq = useRef(0);
  const orderChain = useRef<Promise<unknown>>(Promise.resolve());
  const ordersSaving = useRef(0);
  const confirmedOrder = useRef<string[] | null>(null);
  const routineChain = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (synced !== firstSynced.current) void refetch();
  }, [synced, refetch]);

  useEffect(() => {
    const target = focusAfter.current && document.getElementById(focusAfter.current);
    if (!target) return;
    focusAfter.current = null;
    target.focus();
  });

  useEffect(() => {
    if (!data || query.isFetching || openHabit === null) return;
    const target = data.habits.find((h) => h.id === openHabit);
    const row = target && document.getElementById(habitRowId(target.id));
    const closed = row?.closest<HTMLElement>('ul[hidden]');
    if (closed) {
      const routineId = closed.dataset['routineId'];
      // eslint-disable-next-line react-hooks/set-state-in-effect -- opens the routine or the Not for today list the linked habit sits in
      if (routineId) setRoutinesOpen((open) => new Set(open).add(routineId));
      else setLaterOpen(true);
      return;
    }
    setSearchParams(
      (params) => {
        params.delete('habit');
        return params;
      },
      { replace: true, preventScrollReset: true },
    );
    if (!target || !row) return;
    row.scrollIntoView({ block: 'center', behavior: reduceMotion || calm ? 'auto' : 'smooth' });
    setHighlighted(target.id);
  }, [
    data,
    query.isFetching,
    openHabit,
    setSearchParams,
    reduceMotion,
    calm,
    laterOpen,
    routinesOpen,
  ]);

  useEffect(() => {
    if (highlighted === null) return;
    const timer = setTimeout(() => setHighlighted(null), highlightMs);
    return () => clearTimeout(timer);
  }, [highlighted]);

  const nativeCheckIn = useStore(deviceSync.nativeCheckIn);
  useEffect(() => {
    if (nativeCheckIn) void refetch();
  }, [nativeCheckIn, refetch]);

  const setData = (fn: (data: TodayData) => TodayData) =>
    queryClient.setQueryData<TodayData>(todayKey, (current) => current && fn(current));
  const updateHabit = (id: string, fn: (current: Habit) => Habit) =>
    setData((d) => ({ ...d, habits: d.habits.map((h) => (h.id === id ? fn(h) : h)) }));
  const mark = (id: string, on: boolean) =>
    setBusy((set) => {
      const next = new Set(set);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const setReward = (id: string, reward: RewardKeyword | null) => {
    if (reward) playing.current.add(id);
    else playing.current.delete(id);
    setRewards((map) => {
      const next = new Map(map);
      if (reward) next.set(id, reward);
      else next.delete(id);
      return next;
    });
  };
  const rewardEnded = (id: string) => {
    setReward(id, null);
    offerPendingNote(id);
  };
  /**
   * Opens the note that waits for `id`'s check-in, once its reward has ended and the campfire's flare is over, unless
   * someone is already typing or in a menu or dialog.
   */
  const offerPendingNote = (id: string) => {
    const pending = pendingNote.current;
    if (pending?.id !== id || playing.current.has(id) || flaring.current) return;
    pendingNote.current = null;
    if (offersNoteNow(pending) && !busyElsewhere()) openNote(pending, true);
  };
  /** A check-in that finishes `habit`'s day offers a note while the account's switch and the habit's own are on. */
  const offersNoteNow = (habit: Habit) => !!auth.me.get()?.offerHabitNote && offersNote(habit);

  /** Puts back the slots a pill box tap took back ("Undo"), on the habit as it is now. */
  async function retakeSlots(habitId: string, slots: number[]) {
    for (let wait = 0; wait < 30 && inFlight.current.has(habitId); wait++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    const fresh = queryClient.getQueryData<TodayData>(todayKey)?.habits.find((h) => h.id === habitId);
    if (fresh) await latestToggle.current?.(fresh, undefined, false, { slots, restore: true });
  }

  /**
   * Saves a check-in change: without `to` the check button's toggle, else today's count set to `to` (clamped to 0 to
   * `timesPerDay`), as "take one off" and the habit's picture send it; an unchanged count sends nothing. With `slots`
   * (a pill box tap) exactly those slots are saved, the count being how many there are.
   */
  async function toggle(habit: Habit, to?: number, focusCheckAfter = false, slotEdit?: SlotEdit) {
    if (inFlight.current.has(habit.id) || !data) return;
    const slots = slotEdit?.slots;
    const restore = slotEdit?.restore === true;
    const target = habit.timesPerDay;
    const multi = target > 1;
    const current = Math.min(habit.today.count, target);
    const done = reachedTarget(habit);
    const set = slots ? slots.length : to === undefined ? null : clampCount(to, target);
    if (set !== null && set === (done && !multi ? 1 : current)) {
      if (!slots || sameSlots(slots, slotsOf(habit.today))) return;
    }
    inFlight.current.add(habit.id);
    if (focusCheckAfter) focusAfter.current = checkButtonId(habit.id);
    const nextCount = !multi ? null : (set ?? (done ? 0 : Math.min(current + 1, target)));
    const checkIn = nextCount === null ? (set === null ? !done : set === 1) : nextCount > current;
    const reaches = nextCount === null ? checkIn : nextCount >= target;
    const edit: DayEdit =
      nextCount === null
        ? { habitId: habit.id, date: habit.today.date, completed: checkIn ? true : null }
        : slots
          ? { habitId: habit.id, date: habit.today.date, completed: null, slots }
          : { habitId: habit.id, date: habit.today.date, completed: null, count: nextCount };
    const optimistic = withDayEdit(habit, edit, data.lowDayToday === true);
    mark(habit.id, true);
    setProblem(null);
    setOfferOffFor(null);
    setReward(habit.id, checkIn && !restore ? readReward(reduceMotion) : null);
    if (checkIn && !restore) {
      lastCheckIn.current = habit.id;
      if (!calm) pulse();
    }
    if (!checkIn) dropPendingNote(habit.id);
    const offeredBefore = noteOffer.current;
    const offer = checkIn && reaches && !restore ? ++noteOffer.current : null;
    if (offer !== null) pendingNote.current = null;
    const refetching = queryClient.isFetching({ queryKey: todayKey }) > 0;
    await queryClient.cancelQueries({ queryKey: todayKey });
    updateHabit(habit.id, () => optimistic);
    try {
      const updated =
        nextCount !== null
          ? slots
            ? await api.setDaySlots(habit.id, habit.today.date, slots)
            : await api.setDayCount(habit.id, habit.today.date, nextCount)
          : checkIn
            ? await api.setDay(habit.id, habit.today.date, true)
            : await api.clearDay(habit.id, habit.today.date);
      updateHabit(habit.id, () => updated);
      if (offer === noteOffer.current && offersNoteNow(updated)) {
        pendingNote.current = habit;
        offerPendingNote(habit.id);
      }
      const pillChange =
        habit.picture === 'pills' && showsPicture(habit)
          ? pillChangeOf(habit, slotsOf(habit.today), slotsOf(updated.today))
          : null;
      if (pillChange) {
        const said = pillChangeText(habit, slotsOf(updated.today), pillChange);
        if (pillChange.kind === 'takeBack')
          showToast(said, {
            label: t('habitVisuals.today.pills.undo'),
            run: () => void retakeSlots(habit.id, slotsOf(habit.today)),
          });
        else setAnnouncement(said);
      } else if (!showsPicture(habit) || habit.picture === 'pills')
        setAnnouncement(
          nextCount === null
            ? checkIn
              ? t('today.announce.checkedIn', { name: habit.name })
              : t('today.announce.cleared', { name: habit.name })
            : nextCount === 0
              ? t('today.announce.allCleared', { name: habit.name })
              : t(reaches ? 'today.announce.countDone' : 'today.announce.count', {
                  name: habit.name,
                  n: nextCount,
                  target,
                }),
        );
    } catch (error) {
      updateHabit(habit.id, (current) => (current === optimistic ? habit : current));
      setReward(habit.id, null);
      dropPendingNote(habit.id);
      if (offer === noteOffer.current) noteOffer.current = offeredBefore;
      const apiError = asApiError(error);
      if (!apiError.handled) {
        setProblem({
          heading: checkIn
            ? t('today.problem.checkIn', { name: habit.name })
            : t('today.problem.change', { name: habit.name }),
          message: problemToMessage(apiError).message,
        });
      }
    } finally {
      inFlight.current.delete(habit.id);
      mark(habit.id, false);
      if (refetching) void queryClient.invalidateQueries({ queryKey: todayKey });
    }
  }

  /**
   * Saves how many of yesterday's check-ins `habit` has, then reloads the recap, whose seven days end yesterday. Today's
   * own check-ins, its reward and its note offer stay out of it.
   */
  async function saveYesterday(habit: Habit, count: number) {
    const date = habit.yesterday?.date;
    if (!date || inFlight.current.has(habit.id)) return;
    const target = habit.timesPerDay;
    const checkIn = count > (habit.yesterday?.count ?? 0);
    const edit: DayEdit =
      target > 1
        ? { habitId: habit.id, date, completed: null, count }
        : { habitId: habit.id, date, completed: count > 0 ? true : null };
    const optimistic = withDayEdit(habit, edit);
    inFlight.current.add(habit.id);
    mark(habit.id, true);
    setProblem(null);
    if (checkIn && !calm) pulse();
    const refetching = queryClient.isFetching({ queryKey: todayKey }) > 0;
    await queryClient.cancelQueries({ queryKey: todayKey });
    updateHabit(habit.id, () => optimistic);
    try {
      const updated = await (target > 1
        ? api.setDayCount(habit.id, date, count)
        : count > 0
          ? api.setDay(habit.id, date, true)
          : api.clearDay(habit.id, date));
      updateHabit(habit.id, () => updated);
      setAnnouncement(
        target > 1
          ? t('today.yesterday.count', { name: habit.name, n: count, target })
          : t(checkIn ? 'today.yesterday.checkedIn' : 'today.yesterday.cleared', {
              name: habit.name,
            }),
      );
      void queryClient.invalidateQueries({ queryKey: historyKey });
      void api.weeklyStats().then(
        (stats) => setData((d) => ({ ...d, weekly: stats })),
        () => undefined,
      );
    } catch (error) {
      updateHabit(habit.id, (current) => (current === optimistic ? habit : current));
      const apiError = asApiError(error);
      if (!apiError.handled)
        setProblem({
          heading: t(checkIn ? 'today.problem.checkIn' : 'today.problem.change', {
            name: habit.name,
          }),
          message: problemToMessage(apiError).message,
        });
    } finally {
      inFlight.current.delete(habit.id);
      mark(habit.id, false);
      if (refetching) void queryClient.invalidateQueries({ queryKey: todayKey });
    }
  }

  function dropPendingNote(habitId: string) {
    if (pendingNote.current?.id === habitId) pendingNote.current = null;
  }

  /**
   * Opens the note sheet for `habit`. After a check-in it comes from `toggle` (or the end of that habit's reward); a
   * note opened from a row menu cancels any note still waiting for its save or its reward.
   */
  function openNote(habit: { id: string; name: string }, afterCheckIn = false) {
    if (!afterCheckIn) {
      pendingNote.current = null;
      noteOffer.current++;
    }
    setNote((current) => ({
      habit: { id: habit.id, name: habit.name },
      afterCheckIn,
      session: (current?.session ?? 0) + 1,
    }));
    setNoteOpen(true);
  }

  function adoptOrder(next: string[] | null) {
    const current = auth.me.get();
    if (current) auth.setMe({ ...current, todayOrder: next });
  }

  /**
   * Saves the full account order (null: by time again) after showing it, one request at a time; a failure puts back the
   * last order the server confirmed.
   */
  function saveOrder(next: string[] | null, announcement: string) {
    const seq = ++orderSeq.current;
    if (ordersSaving.current++ === 0) confirmedOrder.current = auth.me.get()?.todayOrder ?? null;
    adoptOrder(next);
    setProblem(null);
    setAnnouncement(announcement);
    orderChain.current = orderChain.current.then(async () => {
      try {
        const kept = await api.setTodayOrder(next);
        confirmedOrder.current = kept;
        if (seq === orderSeq.current) adoptOrder(kept);
      } catch (error) {
        if (seq !== orderSeq.current) return;
        adoptOrder(confirmedOrder.current);
        const apiError = asApiError(error);
        if (!apiError.handled)
          setProblem({
            heading: t('today.order.failed'),
            message: problemToMessage(apiError).message,
          });
      } finally {
        ordersSaving.current--;
      }
    });
  }

  /**
   * Saves a routine's full `habitIds` after its shown members were rearranged, one request at a time, and hands the
   * saved routine to the Routines screens; a failure puts them back.
   */
  function saveRoutineOrder(routine: Routine, shown: string[], announcement: string) {
    const habitIds = routineOrderAfterMove(routine.habitIds, shown);
    const moved = { ...routine, habitIds };
    const put = (from: Routine, to: Routine) =>
      setData((d) => ({
        ...d,
        routines: d.routines?.map((r) => (r.id === from.id && r === from ? to : r)) ?? null,
      }));
    put(routine, moved);
    setProblem(null);
    setAnnouncement(announcement);
    routineChain.current = routineChain.current.then(async () => {
      try {
        const saved = await api.updateRoutine(routine.id, { habitIds });
        put(moved, saved);
        queryClient.setQueryData<Routine[]>(routinesKey, (list) =>
          list?.map((r) => (r.id === saved.id ? saved : r)),
        );
      } catch (error) {
        put(moved, routine);
        const apiError = asApiError(error);
        if (!apiError.handled)
          setProblem({
            heading: t('today.order.failed'),
            message: problemToMessage(apiError).message,
          });
      }
    });
  }

  async function toggleLowDay() {
    if (!today || !data || lowDayBusy) return;
    const marking = !data.lowDayToday;
    setLowDayBusy(true);
    setProblem(null);
    try {
      if (marking) await api.markLowDay(today);
      else await api.clearLowDay(today);
      setData((d) => ({ ...d, lowDayToday: marking }));
      setAnnouncement(marking ? t('today.lowDay.marked') : t('today.lowDay.cleared'));
      const habits = await api.listHabits().catch(() => null);
      if (habits)
        setData((d) => ({ ...d, habits: buildHabits(habits), letGo: habits.filter(isLetGo) }));
    } catch (error) {
      const apiError = asApiError(error);
      if (!apiError.handled) {
        setProblem({
          heading: marking ? t('today.lowDay.markFailed') : t('today.lowDay.clearFailed'),
          message: problemToMessage(apiError).message,
        });
      }
    } finally {
      setLowDayBusy(false);
    }
  }

  useEffect(() => {
    latestToggle.current = toggle;
  });

  const doneCount = data?.habits.filter(reachedTarget).length ?? 0;
  const checkedInCount = data?.habits.filter((h) => checkedIn(h.today)).length ?? 0;
  const lowDay = data?.lowDayToday === true;
  const allDone =
    doneCount > 0 &&
    (lowDay ||
      !!data?.habits.every(
        (h) =>
          ['done', 'offday', 'lowday', 'paused', 'beforestart'].includes(h.today.state) ||
          h.pausedToday ||
          (isPeriodic(h.frequency) && h.today.state === 'pending'),
      ));
  const oldestStart = data?.habits.reduce<LocalDateString | null>(
    (min, h) => (min === null || h.startDate < min ? h.startDate : min),
    null,
  );
  const showWeekly =
    !!data?.weekly &&
    data.weekly.totalPossible > 0 &&
    !!today &&
    !!oldestStart &&
    oldestStart <= addDays(today, -7);
  const remindersUnheard =
    reach === 'none' &&
    !dismissedNotices.includes(unheardNoticeId) &&
    !!data?.habits.some((h) => h.reminderTime);
  const ember = { count: checkedInCount, lowDay, allDone, stepping: rewards.size > 0 };
  const headerFire = useEmberFire(ember);
  const phase = useDayPhase();
  const scene = useRef<HTMLElement>(null);
  useTopSky(scene, phase);
  const flareOver = useEffectEvent(() => {
    flaring.current = undefined;
    if (pendingNote.current) offerPendingNote(pendingNote.current.id);
  });
  useEffect(() => {
    if (!headerFire.flare) return;
    clearTimeout(flaring.current);
    const now = performance.now();
    flareEnds.current = Math.max(flareEnds.current, now + flareMs(headerFire.flare));
    flaring.current = setTimeout(() => flareOver(), flareEnds.current - now);
    const check = lastCheckIn.current && document.getElementById(checkButtonId(lastCheckIn.current));
    const fire = scene.current?.querySelector('[data-fire-state]');
    if (check && fire) flySpark(check, fire);
  }, [headerFire.flare]);
  const hasHabits = !!data && data.habits.length > 0;
  const planDate = today ?? data?.habits[0]?.today.date ?? data?.letGo[0]?.today.date ?? '';
  const plan = data
    ? planToday([...data.habits, ...data.letGo], data.routines, order, planDate)
    : null;
  const sections = plan
    ? [
        plan.today.map((item) => item.key),
        plan.letGo.map((h) => habitKey(h.id)),
        plan.notToday.map((item) => item.key),
      ]
    : [[], [], []];
  const nameOf = (list: string, key: string): string => {
    if (key.startsWith('r:'))
      return routineTitle(data?.routines?.find((r) => routineKey(r.id) === key)?.name ?? '');
    const id = list.startsWith('routine-') ? key : key.slice(2);
    return [...(data?.habits ?? []), ...(data?.letGo ?? [])].find((h) => h.id === id)?.name ?? '';
  };
  const moveSection = (index: 0 | 1, next: string[], announcement: string) =>
    saveOrder(orderAfterMove(order, sections, index, next), announcement);
  const reorder = useReorder({
    onLift(list, key) {
      pulse();
      setAnnouncement(t('today.order.moving', { name: nameOf(list, key) }));
    },
    onDrop(list, next) {
      const dropped = t('today.order.dropped');
      if (list === 'today') moveSection(0, next, dropped);
      else if (list === 'letGo') moveSection(1, next, dropped);
      else {
        const routine = data?.routines?.find((r) => `routine-${r.id}` === list);
        if (routine) saveRoutineOrder(routine, next, dropped);
      }
    },
    onCancel: () => setAnnouncement(t('today.order.cancelled')),
  });
  const moving = reorder.moving;
  const liftClass = (list: string, key: string) =>
    moving?.list === list && moving.key === key
      ? cn(
          'relative z-10 rounded-xl ring-2 ring-primary shadow-[0_10px_28px_color-mix(in_oklch,var(--foreground)_20%,transparent)]',
          !reduceMotion &&
            !calm &&
            'scale-[1.02] motion-safe:transition-transform motion-safe:duration-150',
        )
      : undefined;
  const listClass = 'flex select-none flex-col gap-3 [-webkit-touch-callout:none]';
  const movedText = (name: string, by: -1 | 1) =>
    t(by < 0 ? 'today.order.movedUp' : 'today.order.movedDown', { name });
  const sectionMove = (index: 0 | 1, keys: string[], key: string, name: string) => ({
    up: keys.indexOf(key) > 0,
    down: keys.indexOf(key) < keys.length - 1,
    onMove: (by: -1 | 1) => moveSection(index, moveKey(keys, key, by), movedText(name, by)),
  });
  const habitRow = (
    habit: Habit,
    headingLevel: 'h3' | 'h4',
    extras: {
      list?: string;
      reorderKey?: string;
      menu: ReactNode;
      notToday?: NotTodayReason;
      backOn?: LocalDateString | undefined;
      checkInPaused?: boolean;
    },
  ) => (
    <HabitRow
      key={habit.id}
      habit={habit}
      headingLevel={headingLevel}
      showStreaks={showStreaks}
      busy={busy.has(habit.id)}
      highlight={highlighted === habit.id}
      reward={rewards.get(habit.id) ?? null}
      onToggle={() => void toggle(habit)}
      onUndoOne={() => {
        const current = Math.min(habit.today.count, habit.timesPerDay);
        void toggle(habit, current - 1, current === 1);
      }}
      onSetCount={(count) => void toggle(habit, count)}
      onSetSlots={(slots) => void toggle(habit, undefined, false, { slots })}
      onRewardEnd={() => rewardEnded(habit.id)}
      menu={extras.menu}
      noted={noted.has(habit.id)}
      onAnnounce={setAnnouncement}
      notToday={extras.notToday}
      backOn={extras.backOn}
      checkInPaused={extras.checkInPaused}
      reorderKey={extras.reorderKey}
      grip={!!extras.list && moving?.list === extras.list}
      className={
        extras.list && extras.reorderKey ? liftClass(extras.list, extras.reorderKey) : undefined
      }
    />
  );
  const endRewards = (habits: Habit[]) => {
    for (const habit of habits) if (playing.current.has(habit.id)) rewardEnded(habit.id);
  };
  const toggleRoutine = (id: string, open: boolean, habits: Habit[]) => {
    if (!open) endRewards(habits);
    rememberRoutineOpen(id, open);
    setRoutinesOpen((current) => {
      const next = new Set(current);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const routineBlock = (item: Extract<TodayItem, { kind: 'routine' }>, keys: string[]) => {
    const { routine } = item;
    const list = `routine-${routine.id}`;
    const ids = item.habits.map((h) => h.id);
    const title = routineTitle(routine.name);
    const open = routinesOpen.has(routine.id);
    const membersId = `routine-habits-${routine.id}`;
    return (
      <li key={item.key} data-reorder-key={item.key} className={liftClass('today', item.key)}>
        <section aria-labelledby={routineHeadingId(routine.id)} className="flex flex-col gap-3">
          <RoutineRow
            routineId={routine.id}
            name={routine.name}
            habits={item.habits}
            date={planDate}
            lowDay={lowDay}
            open={open}
            onToggle={() => toggleRoutine(routine.id, !open, item.habits)}
            controls={membersId}
            menu={
              <RowMenu
                name={title}
                editTo={`/routines/${routine.id}/edit`}
                move={sectionMove(0, keys, item.key, title)}
                onNote={null}
              />
            }
          />
          <ul
            id={membersId}
            role="list"
            hidden={!open}
            data-routine-id={routine.id}
            className={cn(listClass, 'ms-2 border-s-2 border-border ps-3')}
            {...reorder.listProps(list, ids)}
          >
            {reorder.orderOf(list, ids).map((id) => {
              const habit = item.habits.find((h) => h.id === id)!;
              const onMove = (by: -1 | 1) =>
                saveRoutineOrder(
                  routine,
                  moveKey(ids, id, by),
                  movedText(habit.name, by),
                );
              return habitRow(habit, 'h4', {
                list,
                reorderKey: id,
                menu: (
                  <RowMenu
                    habitId={habit.id}
                    name={habit.name}
                    editTo={`/habits/${habit.id}/edit`}
                    move={{
                      up: ids.indexOf(id) > 0,
                      down: ids.indexOf(id) < ids.length - 1,
                      onMove,
                    }}
                    onNote={() => openNote(habit)}
                  />
                ),
              });
            })}
          </ul>
        </section>
      </li>
    );
  };

  const top = (
    <>
      <FiresideToday />
      <LiveRegion message={announcement} />
      {problem && (
        <Notice tone="notice" heading={problem.heading}>
          <p>{problem.message}</p>
        </Notice>
      )}
      {offerOffFor !== null && (
        <Notice tone="info" aria-live="off">
          <p>{t('habitNote.habitOffersOff', { name: offerOffFor })}</p>
        </Notice>
      )}
      <DeviceNotices />
      <WhatsNewCard />
      <TipSlot
        place="top"
        habits={data?.habits}
        routines={data?.routines}
        forToday={plan?.today.flatMap((item) =>
          item.kind === 'habit' ? [item.habit] : item.habits,
        )}
      />
    </>
  );

  let body: ReactNode;
  if (!data) {
    const loadProblem = query.isError && !query.isFetching ? asApiError(query.error) : null;
    body = (
      <div className={columns}>
        <div className="flex min-w-0 flex-col gap-6">
          {top}
          {waiting ? (
            <UpgradeInProgress
              withHeading
              wait={waiting.wait}
              retry={refetch}
              error={() => asApiError(queryClient.getQueryState(todayKey)?.error ?? waiting.error)}
            />
          ) : loadProblem ? (
            !loadProblem.handled && (
              <Notice tone="notice" heading={t('today.loadFailed')}>
                <p>{problemToMessage(loadProblem).message}</p>
                <Button variant="secondary" onClick={() => void refetch()}>
                  {t('today.tryAgain')}
                </Button>
              </Notice>
            )
          ) : (
            <div aria-busy="true" className="flex flex-col gap-3">
              <span role="status" className="sr-only">
                {t('today.loading')}
              </span>
              {[1, 2, 3].map((i) => (
                <Skeleton
                  key={i}
                  className="h-[calc(76px+var(--border-width)*2)] rounded-xl"
                />
              ))}
            </div>
          )}
        </div>
      </div>
    );
  } else if (!hasHabits && !data.letGo.length) {
    body = (
      <div className={columns}>
        <div className="flex min-w-0 flex-col gap-6">
          {top}
          <Card className="items-center">
            <EmptyState
              illustration={<HearthIllustration />}
              title={t('today.empty.title')}
              action={
                <>
                  <Button asChild>
                    <Link to="/habits/new">{t('today.empty.create')}</Link>
                  </Button>
                  <p className="text-[0.875rem] text-muted-foreground">{t('today.empty.never')}</p>
                </>
              }
            >
              <p>{t('today.empty.body')}</p>
            </EmptyState>
          </Card>
        </div>
        <div className="flex flex-col gap-6">
          {today && <DayJournal date={today} />}
          <TipSlot place="journal" habits={data.habits} routines={data.routines} />
        </div>
      </div>
    );
  } else {
    body = (
      <div className={columns}>
        <div className="flex min-w-0 flex-col gap-6">
          {top}
          {lowDay && (
            <Notice tone="lowday" heading={t('today.lowDay.heading')}>
              <p>{t('today.lowDay.body')}</p>
            </Notice>
          )}
          {yesterday && (
            <YesterdayOpen
              key={yesterday}
              date={yesterday}
              habits={data.habits}
              routines={data.routines}
              order={order}
              busy={busy}
              onSetCount={(habit, count) => void saveYesterday(habit, count)}
              onHidden={() => {
                document.getElementById('for-today-heading')?.focus();
                setAnnouncement(t('today.yesterday.hidden'));
              }}
            />
          )}
          {moving && (
            <p className="fixed inset-x-4 top-[calc(env(safe-area-inset-top)+0.5rem)] z-50 mx-auto max-w-[32rem] rounded-lg border-[length:max(1px,var(--border-width))] border-border bg-card px-4 py-3 text-card-foreground shadow-card">
              {t('today.order.moving', { name: nameOf(moving.list, moving.key) })}
            </p>
          )}
          {plan && hasHabits && (
            <section aria-labelledby="for-today-heading" className="flex flex-col gap-3">
              <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2">
                <h2
                  id="for-today-heading"
                  tabIndex={-1}
                  className="text-[1.25rem] focus:outline-none"
                >
                  {t('today.forToday')}
                </h2>
                <div className="ms-auto flex shrink-0 items-center gap-1">
                  <Button asChild variant="outline" className="px-3">
                    <Link to="/habits/new">
                      <Plus aria-hidden />
                      {t('today.newHabit')}
                    </Link>
                  </Button>
                  {order && (
                    <ListMenu
                      onSortByTime={() => {
                        focusAfter.current = 'for-today-heading';
                        saveOrder(null, t('today.order.byTime'));
                      }}
                    />
                  )}
                </div>
              </div>
              {plan.today.length ? (
                <ul role="list" className={listClass} {...reorder.listProps('today', sections[0])}>
                  {reorder.orderOf('today', sections[0]).map((key) => {
                    const item = plan.today.find((i) => i.key === key)!;
                    if (item.kind === 'routine') return routineBlock(item, sections[0]);
                    return habitRow(item.habit, 'h3', {
                      list: 'today',
                      reorderKey: key,
                      menu: (
                        <RowMenu
                          habitId={item.habit.id}
                          name={item.habit.name}
                          editTo={`/habits/${item.habit.id}/edit`}
                          move={sectionMove(0, sections[0], key, item.habit.name)}
                          onNote={() => openNote(item.habit)}
                        />
                      ),
                    });
                  })}
                </ul>
              ) : (
                <p className="text-muted-foreground">{t('today.nothingToday')}</p>
              )}
            </section>
          )}
          {plan && (
            <LetGoSection
              habits={reorder
                .orderOf('letGo', sections[1])
                .map((key) => plan.letGo.find((h) => habitKey(h.id) === key)!)}
              listProps={{ ...reorder.listProps('letGo', sections[1]), className: listClass }}
              extras={(habit) => {
                const key = habitKey(habit.id);
                return {
                  reorderKey: key,
                  className: liftClass('letGo', key),
                  noted: noted.has(habit.id),
                  menu: (
                    <RowMenu
                      habitId={habit.id}
                      name={habit.name}
                      editTo={`/habits/${habit.id}/edit`}
                      move={sectionMove(1, sections[1], key, habit.name)}
                      onNote={() => openNote(habit)}
                    />
                  ),
                };
              }}
            />
          )}
          {plan && plan.notToday.length > 0 && (
            <section aria-labelledby="not-today-heading" className="flex flex-col gap-3">
              <h2 id="not-today-heading" className="text-[1.25rem]">
                <SectionToggle
                  open={laterOpen}
                  controls="not-today-list"
                  onToggle={() => {
                    if (laterOpen) endRewards(plan.notToday.map((item) => item.habit));
                    rememberNotTodayOpen(!laterOpen);
                    setLaterOpen(!laterOpen);
                  }}
                  className="text-muted-foreground"
                >
                  {t('today.notToday', { count: plan.notToday.length })}
                </SectionToggle>
              </h2>
              <ul
                id="not-today-list"
                role="list"
                hidden={!laterOpen}
                className="flex flex-col gap-3 opacity-85"
              >
                {plan.notToday.map((item) =>
                  habitRow(item.habit, 'h3', {
                    checkInPaused: true,
                    notToday: item.reason,
                    backOn: item.backOn,
                    menu: (
                      <RowMenu
                        habitId={item.habit.id}
                        name={item.habit.name}
                        editTo={`/habits/${item.habit.id}/edit`}
                        move={null}
                        onNote={() => openNote(item.habit)}
                      />
                    ),
                  }),
                )}
              </ul>
            </section>
          )}
          {note && today && (
            <NoteSheet
              key={note.session}
              habit={note.habit}
              date={today}
              open={noteOpen}
              onOpenChange={setNoteOpen}
              afterCheckIn={note.afterCheckIn}
              returnFocus={() =>
                note.afterCheckIn
                  ? document.getElementById(checkButtonId(note.habit.id))
                  : rowMenuButton(note.habit.id)
              }
              onOfferOff={(updated) => {
                if (!isLetGo(updated)) updateHabit(updated.id, () => updated);
                queryClient.setQueryData(habitQueryKey(updated.id), updated);
                dropPendingNote(updated.id);
                setOfferOffFor(updated.name);
                setAnnouncement(t('habitNote.habitOffersOff', { name: updated.name }));
              }}
            />
          )}
          {data.lowDayToday !== null && (
            <Button
              id="low-day-toggle"
              variant="ghost"
              className="self-start text-muted-foreground"
              aria-disabled={lowDayBusy || undefined}
              onClick={() => void toggleLowDay()}
            >
              <Moon aria-hidden />
              {lowDay ? t('today.lowDay.clear') : t('today.lowDay.mark')}
            </Button>
          )}
          {remindersUnheard && (
            <Notice tone="info" heading={t('today.unheard.heading')}>
              <p>{t('today.unheard.body')}</p>
              <TapLink to={{ pathname: '/settings', hash: reminderHash }}>
                {t('today.unheard.link')}
              </TapLink>
              <Button
                variant="ghost"
                className="-ml-3 text-muted-foreground"
                onClick={() => dismissNotice(unheardNoticeId)}
              >
                {t('today.unheard.none')}
              </Button>
            </Notice>
          )}
          {showStreaks && data.habits.some((h) => (h.stats.streak ?? 0) > 0) && <GraceNote />}
          <TipSlot place="below" habits={data.habits} routines={data.routines} />
          <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap">
            {!hasHabits && (
              <Button asChild variant="secondary" className="w-full lg:w-auto">
                <Link to="/habits/new">
                  <Plus aria-hidden />
                  {t('today.newHabit')}
                </Link>
              </Button>
            )}
            <Button asChild variant="ghost" className="w-full lg:w-auto">
              <Link to="/routines">
                <ListOrdered aria-hidden />
                {t('today.routines')}
              </Link>
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-6">
          {showWeekly && data.weekly && (
            <section aria-labelledby="weekly-heading" className={cardVariants()}>
              <h2 id="weekly-heading" className="text-[1.375rem]">
                {t('weekly.heading')}
              </h2>
              <p className="whitespace-pre-line">{weeklyHeadline(data.weekly)}</p>
              {weeklyFooterShown(data.weekly) && (
                <p className="whitespace-pre-line text-[0.875rem] text-muted-foreground">
                  {data.weekly.footer}
                </p>
              )}
            </section>
          )}
          {today && <DayJournal date={today} />}
          <TipSlot place="journal" habits={data.habits} routines={data.routines} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <DayScene
        as="header"
        ref={scene}
        variant="today"
        phase={phase}
        fire={hasHabits ? <Campfire state={headerFire.state} flare={headerFire.flare} /> : undefined}
      >
        <h1
          tabIndex={-1}
          className="text-[2rem] [overflow-wrap:anywhere] focus:outline-none md:text-[2.75rem]"
        >
          {t('today.title')}
        </h1>
        {today && (
          <p className="font-medium text-(--scene-soft)">
            <span className="sm:whitespace-nowrap">
              {formatDate(today, { weekday: 'long', day: 'numeric', month: 'long' })}
            </span>
          </p>
        )}
        {(hasHabits || query.isPending) && (
          <p
            aria-hidden={hasHabits ? undefined : true}
            className="min-h-[2.75em] text-[0.9375rem] leading-snug text-(--scene-soft)"
          >
            {hasHabits && <EmberLine {...ember} />}
          </p>
        )}
        <div className="mt-auto pt-3">
          <MomentDoor variant="today" />
        </div>
      </DayScene>
      {body}
    </div>
  );
}
