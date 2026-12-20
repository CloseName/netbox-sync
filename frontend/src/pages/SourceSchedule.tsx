import {RefreshControl} from '../ui/RefreshControl';
import {frequency} from '../ui/ScheduleCell';
import {exactTime} from '../ui/format';
import {usePermission} from '../AuthGate';
import {tr} from "../ui/i18n";
import { useEffect, useRef, useState } from "react";
import {
  ScheduleRequestError,
  updateSchedule,
  fetchSchedule,
} from "../api/schedule";
import type { Schedule, CalendarSchedule } from "../api/schedule";
import type { SourceDiagnostic } from "../api/diagnostics";
import { Badge, Timestamp, Alert, LoadingState } from "../ui/primitives";
import { interval } from "../ui/format";
import { scheduleStates, runStatus } from "../ui/status";
import {
  intervalDraft,
  intervalSeconds,
  schedulePresets,
} from "../ui/scheduleForm";
import type { TimeUnit } from "../ui/scheduleForm";
import type { Resource } from "../ui/useResource";

type ScheduleResource = Resource<Schedule> & {
  refresh: () => void;
  replaceData: (value: Schedule) => void;
};
export function ScheduleSummary({
  schedule,
  evidence,
}: {
  schedule: Schedule;
  evidence?: SourceDiagnostic;
}) {
  const last = evidence?.latest_scheduled_run;
  return (
    <dl className="source-facts">
      <div>
        <dt>{tr("Automatic sync")}{" "}</dt>
        <dd>{schedule.sync_enabled ? tr("On") : tr("Off")}</dd>
      </div>
      <div>
        <dt>{tr("Frequency")}{" "}</dt>
        <dd>{schedule.sync_calendar ? frequency(schedule) : <>{tr("Every")} {interval(schedule.sync_interval_seconds)}</>}</dd>
      </div>
      <div>
        <dt>{tr("Scheduled activity")}{" "}</dt>
        <dd>
          <Badge
            value={scheduleStates[schedule.scheduler_state]}
            code={schedule.scheduler_state}
          />
        </dd>
      </div>
      <div>
        <dt>{tr("Last scheduled run")}{" "}</dt>
        <dd>
          {last ? (
            <>
              <Badge value={runStatus(last.status)} />{" "}
              <Timestamp value={last.started_at} />
            </>
          ) : schedule.last_scheduled_run_at ? (
            <>
              <Timestamp value={schedule.last_scheduled_run_at} /> {tr("· Outcome unavailable")}{" "}</>
          ) : evidence ? (
            tr("No scheduled run recorded")
          ) : (
            tr("Unavailable")
          )}
        </dd>
      </div>
      <div className="next-run">
        <dt>{tr("Next expected")}{" "}</dt>
        <dd>
          {schedule.next_expected_at ? (
            <time dateTime={schedule.next_expected_at}>{exactTime(schedule.next_expected_at)}</time>
          ) : (
            tr("Not scheduled")
          )}
        </dd>
      </div>
    </dl>
  );
}
export function SourceSchedule({
  instance,
  sourceEnabled,
  resource,
  evidence,
  afterSave,
}: {
  instance: string;
  sourceEnabled: boolean;
  resource: ScheduleResource;
  evidence?: SourceDiagnostic;
  afterSave: () => void;
}) {
  const canSchedule = usePermission('source.schedule');
  const schedule = resource.data;
  const [clockDifference,setClockDifference]=useState(false);
  useEffect(()=>{setClockDifference(Boolean(schedule?.server_time && Math.abs(Date.now()-Date.parse(schedule.server_time))>120000));},[schedule]);
  const [phase, setPhase] = useState<
    "idle" | "editing" | "saving" | "saved" | "conflict" | "error"
  >("idle");
  const [baseline, setBaseline] = useState<Schedule | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [draft, setDraft] = useState(intervalDraft(600));
  const [calendar, setCalendar] = useState<CalendarSchedule|null>(null);
  const [message, setMessage] = useState("");
  const [reloadPending, setReloadPending] = useState(false);
  const busy = useRef(false);
  const alive = useRef(true);
  const feedback = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (message && feedback.current?.offsetParent) feedback.current.focus();
  }, [message]);
  // Initialize once. A reload must not silently overwrite a dirty draft.
  useEffect(()=>{
    if(phase!=="idle" || baseline || !canSchedule || !schedule || resource.loading || resource.error) return;
    setBaseline(schedule);
    setEnabled(schedule.sync_enabled);
    setDraft(intervalDraft(schedule.sync_interval_seconds));
    setCalendar(schedule.sync_calendar??null);
    setPhase("editing");
  },[phase,baseline,canSchedule,schedule,resource.loading,resource.error]);
  async function reloadLatest() {
    if (busy.current) return;
    busy.current = true;
    setReloadPending(true);
    setMessage("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const latest = await fetchSchedule(instance, controller.signal);
      if (!alive.current) return;
      resource.replaceData(latest);
      setBaseline(latest);
      setEnabled(latest.sync_enabled);
      setDraft(intervalDraft(latest.sync_interval_seconds));
      setCalendar(latest.sync_calendar??null);
      setPhase("editing");
      setMessage("Latest schedule loaded. Review it before saving.");
    } catch {
      if (alive.current)
        setMessage(
          "Latest schedule could not be loaded. Reload before saving again.",
        );
    } finally {
      window.clearTimeout(timeout);
      busy.current = false;
      if (alive.current) setReloadPending(false);
    }
  }
  const editing = ["editing", "saving", "conflict", "error"].includes(phase);
  const seconds = intervalSeconds(draft);
  const invalid = calendar ? (!/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(calendar.time) || (calendar.mode !== 'daily' && (!Number.isInteger(calendar.day) || calendar.day! < 1 || calendar.day! > (calendar.mode === 'weekly' ? 7 : 31)))) : seconds === null;
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!canSchedule) return;
    if (
      busy.current ||
      invalid ||
      !baseline ||
      phase === "conflict" ||
      reloadPending
    )
      return;
    busy.current = true;
    setPhase("saving");
    setMessage("");
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      const updated = await updateSchedule(
        instance,
        {
          sync_enabled: enabled,
          sync_interval_seconds: calendar ? 600 : seconds!,
          sync_calendar: calendar,
          expected_sync_calendar: baseline.sync_calendar??null,
          expected_sync_enabled: baseline.sync_enabled,
          expected_sync_interval_seconds: baseline.sync_interval_seconds,
        },
        controller.signal,
      );
      if (!alive.current) return;
      resource.replaceData(updated);
      setPhase("saved");
      setMessage("Saved");
      afterSave();
    } catch (failure) {
      if (!alive.current) return;
      setPhase(
        failure instanceof ScheduleRequestError &&
          failure.code === "SCHEDULE_CONFLICT"
          ? "conflict"
          : "error",
      );
      setMessage(
        failure instanceof Error
          ? failure.message
          : "Scheduling update failed.",
      );
    } finally {
      window.clearTimeout(timeout);
      busy.current = false;
    }
  }
  return (
    <section
      className="source-panel schedule-panel"
      aria-labelledby="schedule-title"
    >
      <h2 id="schedule-title">{tr("Schedule")}{" "}</h2>
      {resource.loading && <LoadingState label={tr("Loading schedule…")} />}
      {resource.error && (
        <Alert retry={!editing ? resource.refresh : undefined}>
          {tr("Schedule unavailable.")}{" "}{resource.data && tr(" Showing the last loaded schedule.")}
        </Alert>
      )}
      {schedule && (
        <>
          <ScheduleSummary schedule={schedule} evidence={evidence} />
              {clockDifference && <p className="alert alert-warning">{tr("Server and browser clocks differ by more than two minutes. Verify server time synchronization before relying on the schedule.")}</p>}
          {!editing && (
            <>
              <div className="page-actions">
                <button
                  disabled={!canSchedule || resource.loading || resource.error}
                  onClick={() => {
                    setBaseline(schedule);
                    setEnabled(schedule.sync_enabled);
                    setDraft(intervalDraft(schedule.sync_interval_seconds));
                    setCalendar(schedule.sync_calendar??null);
                    setMessage("");
                    setPhase("editing");
                  }}
                >
                  {tr("Edit schedule")}{" "}</button>
                <RefreshControl loading={resource.loading} refresh={resource.refresh}/>
              </div>
            </>
          )}
          {editing && (
            <form onSubmit={save} aria-label={tr("Edit schedule")} noValidate>
              <fieldset disabled={!canSchedule || phase === "saving" || reloadPending}>
                <legend>{tr("Automatic sync")}{" "}</legend>
                <label className="schedule-toggle">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                  />{" "}
                  {tr("Automatic sync")}{" "}</label>
                <p>
                  {enabled
                    ? tr("After saving, this source can be picked up by the scheduler on a future scheduler cycle.")
                    : tr("Future automatic runs are disabled. A run that has already started is not cancelled.")}
                </p>
                <label className="schedule-calendar-field">{tr("Schedule mode")}<select value={calendar?.mode??'interval'} onChange={e=>{
                  const mode=e.target.value as CalendarSchedule['mode']|'interval';
                  setCalendar(mode==='interval'?null:{mode,time:calendar?.time??'00:00',timezone:'Europe/Moscow',...(mode==='daily'?{}:{day:1})});
                }}><option value="interval">{tr("Interval")}</option><option value="daily">{tr("Daily")}</option><option value="weekly">{tr("Weekly")}</option><option value="monthly">{tr("Monthly")}</option></select></label>
                {calendar ? <>
                  <label className="schedule-calendar-field">{tr("Moscow time (MSK)")}<input type="time" value={calendar.time} onChange={e=>setCalendar({...calendar,time:e.target.value})}/></label>
                  {calendar.mode==='weekly'&&<label className="schedule-calendar-field">{tr("Weekday")}<select value={calendar.day} onChange={e=>setCalendar({...calendar,day:Number(e.target.value)})}>{['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'].map((label,i)=><option key={i} value={i+1}>{tr(label)}</option>)}</select></label>}
                  {calendar.mode==='monthly'&&<label className="schedule-calendar-field">{tr("Day of month")}<input type="number" min="1" max="31" value={calendar.day} onChange={e=>setCalendar({...calendar,day:Number(e.target.value)})}/></label>}
                  <p>{tr("Europe/Moscow, independent of the server timezone. Missing month days use the last day. After downtime, one missed run is performed. Runs for this source never overlap.")}</p>
                </> : <>
                <label htmlFor="schedule-preset">{tr("Frequency")}{" "}</label>
                <select
                  id="schedule-preset"
                  value={draft.preset}
                  onChange={(e) => {
                    setDraft(
                      e.target.value === "custom"
                        ? { ...draft, preset: "custom" }
                        : intervalDraft(Number(e.target.value)),
                    );
                  }}
                >
                  {schedulePresets.map((value) => (
                    <option key={value} value={value}>
                      {tr("Every")}{" "}{interval(value)}
                    </option>
                  ))}
                  <option value="custom">{tr("Custom")}{" "}</option>
                </select>
                {draft.preset === "custom" && (
                  <div className="schedule-custom">
                    <div>
                      <label htmlFor="schedule-amount">{tr("Custom interval")}{" "}</label>
                      <input
                        id="schedule-amount"
                        inputMode="decimal"
                        type="text"
                        value={draft.amount}
                        aria-invalid={invalid}
                        aria-describedby="schedule-range"
                        onChange={(e) =>
                          setDraft({ ...draft, amount: e.target.value })
                        }
                      />
                    </div>
                    <div>
                      <label htmlFor="schedule-unit">{tr("Unit")}{" "}</label>
                      <select
                        id="schedule-unit"
                        value={draft.unit}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            unit: e.target.value as TimeUnit,
                          })
                        }
                      >
                        <option value="seconds">{tr("Seconds")}{" "}</option>
                        <option value="minutes">{tr("Minutes")}{" "}</option>
                        <option value="hours">{tr("Hours")}{" "}</option>
                      </select>
                    </div>
                  </div>
                )}
                <p
                  id="schedule-range"
                  className={invalid ? "source-error" : "muted"}
                >
                  {invalid
                    ? tr("Enter an exact whole-second interval from 1 minute to 24 hours. The stored value has not been changed.")
                    : tr("Allowed: 1 minute to 24 hours, with exact whole-second precision.")}
                </p>
                </>}
                {baseline &&
                  (baseline.sync_interval_seconds < 60 ||
                    baseline.sync_interval_seconds > 86400) && (
                    <p className="alert alert-warning">
                      {tr("Stored frequency: every")}{" "}{" "}
                      {interval(baseline.sync_interval_seconds)}{tr(". Registration accepts a wider range than schedule updates. Choose a supported value explicitly to save, or cancel to preserve it.")}{" "}</p>
                  )}
              </fieldset>
              <div className="page-actions">
                <button
                  className="primary"
                  disabled={
                    phase === "saving" ||
                    phase === "conflict" || !canSchedule ||
                    reloadPending ||
                    invalid
                  }
                  type="submit"
                >
                  {phase === "saving" ? tr("Saving…") : tr("Save schedule")}
                </button>
                <button
                  type="button"
                  disabled={!canSchedule || phase === "saving" || reloadPending}
                  onClick={() => {
                    setPhase("idle");
                    setMessage("");
                  }}
                >
                  {tr("Cancel")}{" "}</button>
                {phase === "conflict" && (
                  <button
                    type="button"
                    disabled={reloadPending}
                    onClick={reloadLatest}
                  >
                    {tr("Reload latest schedule")}{" "}</button>
                )}
              </div>
            </form>
          )}
        </>
      )}
      {message && (
        <p
          ref={feedback}
          tabIndex={-1}
          role={phase === "error" || phase === "conflict" ? "alert" : "status"}
        >
          {tr(message)}
        </p>
      )}
      {!sourceEnabled && (
        <p className="alert alert-warning">
          {tr("Source disabled. Automatic runs cannot start while the source is disabled, even if automatic sync is configured on.")}{" "}</p>
      )}
      <p className="muted">
        {tr("Next expected is an estimate, not a guaranteed start. Schedule state is derived from persisted runs, not a live scheduler heartbeat.")}{" "}</p>
    </section>
  );
}
