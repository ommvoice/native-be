import type { OpportunityClubV2 } from "../../types/opportunity-v2.types";
import { AppClock } from "../app-clock";

/**
 * A club's weekly sessions, read from every place the sheet can hold its timings:
 *   fixed daily timings   club_daily_start_time / club_daily_end_time, or (several sessions a day)
 *                         club_daily_fixed_session_schedule — on the club_daily_schedule days
 *   per-day timings       club_mixed_timings_<day>_start_time / _end_time, or (several sessions that
 *                         day) club_multi_session_<day>_schedule — e.g. Tuesday "17:00-17:40, 17:40-18:20"
 * A day with several sessions is shown as one span, first start to last end: "17:00-18:20".
 * Shared by the small/large club cards (recommendation-formatter) and the detail Schedule box
 * (club-to-opportunity), so they always agree.
 */

export const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;
export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** One weekly session: day (0 = Monday .. 6 = Sunday) + "start-end" (null when only the day is known). */
export interface ClubSession {
  day: number;
  time: string | null;
}

/** "Monday" / "monday" / "Mon" → 0 (Monday) .. 6 (Sunday); anything else → -1. */
export function weekdayIndex(raw: string): number {
  const key = raw.trim().slice(0, 3).toLowerCase();
  return WEEKDAY_SHORT.findIndex((d) => d.toLowerCase() === key);
}

/** One day → "Friday"; every day → "Daily"; a run of 3+ days in a row → "Mon-Fri"; else "Tue, Thu". */
export function formatClubDays(days: number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  if (sorted.length === 1) return WEEKDAY_NAMES[sorted[0]!];
  if (sorted.length === 7) return "Daily";
  const isRun = sorted.every((d, i) => i === 0 || d === sorted[i - 1]! + 1);
  if (isRun && sorted.length >= 3) return `${WEEKDAY_SHORT[sorted[0]!]}-${WEEKDAY_SHORT[sorted[sorted.length - 1]!]}`;
  return sorted.map((d) => WEEKDAY_SHORT[d]).join(", ");
}

const slot = (start: string | null | undefined, end: string | null | undefined): string | null => {
  const s = start?.trim();
  if (!s) return null;
  const e = end?.trim();
  return e ? `${s}-${e}` : s;
};

/** "09:00-11:00, 11:30-13:30" → "09:00-13:30" (first start → last end); one session → itself; null if none parse. */
export function sessionScheduleSpan(schedule: string | null | undefined): string | null {
  if (!schedule?.trim()) return null;
  let first: { time: string; min: number } | null = null;
  let last: { time: string; min: number } | null = null;
  for (const part of schedule.split(",")) {
    const [rawStart, rawEnd] = part.split(/[-–]/).map((t) => t?.trim());
    const start = rawStart ? AppClock.parseTimeToMinutes(rawStart) : null;
    const end = rawEnd ? AppClock.parseTimeToMinutes(rawEnd) : null;
    if (rawStart && start !== null && (!first || start < first.min)) first = { time: rawStart, min: start };
    if (rawEnd && end !== null && (!last || end > last.min)) last = { time: rawEnd, min: end };
  }
  if (!first) return null;
  return last && last.min > first.min ? `${first.time}-${last.time}` : first.time;
}

const MIXED_FIELDS = WEEKDAY_NAMES.map((name) => ({
  start: `clubMixedTimings${name}StartTime`,
  end: `clubMixedTimings${name}EndTime`,
  multi: `clubMultiSession${name}Schedule`,
})) as { start: keyof OpportunityClubV2; end: keyof OpportunityClubV2; multi: keyof OpportunityClubV2 }[];

/** Every weekly session — see the module comment for which fields are read, in which order. */
export function clubSessionsOf(club: OpportunityClubV2): ClubSession[] {
  const scheduleDays = String(club.clubDailySchedule ?? "").split(",").map(weekdayIndex).filter((d) => d >= 0);
  const field = (k: keyof OpportunityClubV2) => (club[k] as unknown as string | null | undefined) ?? null;

  if (club.clubFixedDailyTimings) {
    const time = slot(club.clubDailyStartTime, club.clubDailyEndTime)
      ?? sessionScheduleSpan(club.clubDailyFixedSessionSchedule);
    if (time) return (scheduleDays.length ? scheduleDays : [0, 1, 2, 3, 4, 5, 6]).map((day) => ({ day, time }));
  }

  // Per day: mixed start/end first, then that day's multi-session schedule. Days listed in
  // club_daily_schedule without any timing stay in (time null) so the card still names them.
  const sessions: ClubSession[] = [];
  MIXED_FIELDS.forEach(({ start, end, multi }, day) => {
    const time = slot(field(start), field(end)) ?? sessionScheduleSpan(field(multi));
    if (time) sessions.push({ day, time });
    else if (scheduleDays.includes(day)) sessions.push({ day, time: null });
  });
  return sessions;
}

/** The first session from today onwards (UK time; today counts all day). */
export function nextClubSession(sessions: ClubSession[], now: Date = new Date()): ClubSession {
  const today = (AppClock.weekday(now) + 6) % 7; // AppClock: 0 = Sunday → 0 = Monday
  return [...sessions].sort((a, b) => ((a.day - today + 7) % 7) - ((b.day - today + 7) % 7))[0]!;
}
