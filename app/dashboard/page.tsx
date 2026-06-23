"use client";

import { useEffect, useState, useCallback } from "react";
import {
  machineApi, api, jobApi, downtimeApi,
  Machine, LatestReading, JobSession, DowntimeStatus,
} from "@/lib/api";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Activity, Server, Wifi, WifiOff, Pause, AlertTriangle, Play, Square, Flag, CheckSquare } from "lucide-react";
import { toast } from "sonner";
import Link from "next/link";

type Live = {
  reading?: LatestReading;
  job?: JobSession | null;
  downtime?: DowntimeStatus;
};

type Status = "running" | "idle" | "nojob" | "offline" | "off";

function statusOf(m: Machine, l?: Live): Status {
  if (!m.enabled) return "off";
  if (!m.connected) return "offline";
  if (l?.downtime?.idle) return "idle";
  if (l?.reading?.job_card?.present) return "running";
  return "nojob";
}

const STATUS_META: Record<Status, { label: string; dot: string; digits: string; chip: string }> = {
  running: { label: "RUNNING", dot: "bg-emerald-500", digits: "text-emerald-400", chip: "bg-emerald-100 text-emerald-700" },
  idle:    { label: "IDLE",    dot: "bg-amber-500 animate-pulse", digits: "text-amber-400", chip: "bg-amber-100 text-amber-700" },
  nojob:   { label: "NO JOB",  dot: "bg-slate-400", digits: "text-slate-300", chip: "bg-slate-200 text-slate-600" },
  offline: { label: "OFFLINE", dot: "bg-red-500", digits: "text-red-400/70", chip: "bg-red-100 text-red-700" },
  off:     { label: "OFF",     dot: "bg-slate-300", digits: "text-slate-600", chip: "bg-slate-100 text-slate-500" },
};

function fmtDuration(s: number | null | undefined): string {
  if (s == null) return "—";
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}

export default function DashboardPage() {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [live, setLive] = useState<Record<string, Live>>({});
  const [loading, setLoading] = useState(true);

  const poll = useCallback(async () => {
    try {
      const list = await machineApi.list();
      setMachines(list);
      const entries = await Promise.all(
        list.filter((m) => m.enabled).map(async (m) => {
          const [reading, job, downtime] = await Promise.all([
            api.getLatest(m.machine_id).catch(() => undefined),
            jobApi.getCurrent(m.machine_id).catch(() => undefined),
            downtimeApi.getStatus(m.machine_id).catch(() => undefined),
          ]);
          return [m.machine_id, { reading, job, downtime } as Live] as const;
        })
      );
      setLive(Object.fromEntries(entries));
    } catch {
      /* backend unreachable — keep last values */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    poll();
    const id = setInterval(poll, 2000);
    return () => clearInterval(id);
  }, [poll]);

  // Lifecycle actions (Start/Stop OCR, Start/End Job) — re-poll right after.
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (machineId: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(machineId);
    try { await fn(); toast.success(ok); await poll(); }
    catch (e) { toast.error(e instanceof Error ? e.message : "Action failed"); }
    finally { setBusy(null); }
  };

  const counts = machines.reduce(
    (acc, m) => {
      const s = statusOf(m, live[m.machine_id]);
      acc[s] = (acc[s] ?? 0) + 1;
      return acc;
    },
    {} as Record<Status, number>
  );

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto">
      {/* Header + summary */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Activity className="h-5 w-5 text-blue-600" /> Production Dashboard
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">All machine counters, live.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <SummaryPill label="Machines" value={machines.length} tone="slate" icon={<Server className="h-3.5 w-3.5" />} />
          <SummaryPill label="Running" value={counts.running ?? 0} tone="emerald" />
          <SummaryPill label="Idle" value={counts.idle ?? 0} tone="amber" />
          <SummaryPill label="Offline" value={counts.offline ?? 0} tone="red" />
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => <Skeleton key={i} className="h-44 w-full rounded-xl" />)}
        </div>
      ) : machines.length === 0 ? (
        <div className="flex flex-col items-center py-20 text-center rounded-xl border border-dashed border-slate-200">
          <Server className="h-10 w-10 text-slate-300 mb-3" />
          <p className="text-sm font-medium text-slate-500">No machines configured yet.</p>
          <Link href="/machines" className="text-sm text-blue-600 hover:underline mt-1">Go to Machine Master to add one →</Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {machines.map((m) => {
            const l = live[m.machine_id];
            const status = statusOf(m, l);
            const meta = STATUS_META[status];
            const value = l?.reading?.value;
            const production = l?.job?.production;
            const job = l?.reading?.job_card?.present ? l.reading.job_card.value : null;
            const rate = l?.reading?.rate_per_second;
            const jobActive = !!l?.job && l.job.status === "active";
            return (
              <Card key={m.machine_id} className="border border-slate-200 shadow-sm overflow-hidden">
                <CardContent className="p-4 space-y-3">
                  {/* Title row */}
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`h-2.5 w-2.5 rounded-full flex-shrink-0 ${meta.dot}`} />
                      <span className="font-semibold text-slate-800 truncate">{m.machine_id}</span>
                    </div>
                    <Badge className={`text-xs ${meta.chip} hover:${meta.chip}`}>
                      {status === "idle" && <AlertTriangle className="h-2.5 w-2.5 mr-1" />}
                      {status === "offline" && <WifiOff className="h-2.5 w-2.5 mr-1" />}
                      {status === "running" && <Wifi className="h-2.5 w-2.5 mr-1" />}
                      {status === "nojob" && <Pause className="h-2.5 w-2.5 mr-1" />}
                      {meta.label}
                    </Badge>
                  </div>

                  {/* Big digit panel */}
                  <div className="rounded-lg bg-slate-950 px-4 py-4 text-center">
                    <span className={`font-mono text-4xl font-bold tabular-nums tracking-wider ${meta.digits}`}>
                      {value != null ? value.toLocaleString() : "— — —"}
                    </span>
                    <div className="mt-1 text-[11px] font-mono text-slate-500">
                      {value != null
                        ? <>conf {Math.round((l?.reading?.confidence ?? 0) * 100)}%{rate != null && rate > 0 && ` · ${rate}/sec`}</>
                        : status === "off" ? "disabled" : "waiting…"}
                    </div>
                  </div>

                  {/* Job + production */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                      <p className="text-slate-400">Job</p>
                      <p className="font-mono font-semibold text-slate-800 truncate">{job ?? "—"}</p>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2">
                      <p className="text-slate-400">Production</p>
                      <p className="font-mono font-semibold text-slate-800">
                        {production != null ? production.toLocaleString() : "—"}
                      </p>
                    </div>
                  </div>

                  {/* Idle reason line */}
                  {status === "idle" && l?.downtime?.active_event && (
                    <p className="text-xs text-amber-700">
                      Stopped {fmtDuration(l.downtime.idle_seconds)}
                      {l.downtime.active_event.reason
                        ? ` · ${l.downtime.active_event.reason.replace("_", " ")}`
                        : " · reason pending"}
                    </p>
                  )}

                  {/* Lifecycle controls — Start OCR → Start Job → End Job → Stop OCR */}
                  {m.enabled && (
                    <div className="flex gap-2 pt-1">
                      {m.ocr_running ? (
                        <Button
                          size="sm" variant="outline"
                          className="flex-1 h-8 text-xs border-slate-300 text-slate-600"
                          disabled={busy === m.machine_id}
                          onClick={() => act(m.machine_id, () => api.stopOCR(m.machine_id), `${m.machine_id}: OCR stopped`)}
                        >
                          <Square className="h-3 w-3 mr-1" /> Stop OCR
                        </Button>
                      ) : (
                        <Button
                          size="sm" variant="outline"
                          className="flex-1 h-8 text-xs border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                          disabled={busy === m.machine_id}
                          onClick={() => act(m.machine_id, () => api.startOCR(m.machine_id), `${m.machine_id}: OCR started`)}
                        >
                          <Play className="h-3 w-3 mr-1" /> Start OCR
                        </Button>
                      )}
                      {jobActive ? (
                        <Button
                          size="sm" variant="outline"
                          className="flex-1 h-8 text-xs border-amber-300 text-amber-700 hover:bg-amber-50"
                          disabled={busy === m.machine_id}
                          onClick={() => act(m.machine_id, () => jobApi.endCurrent(m.machine_id), `${m.machine_id}: job ended`)}
                        >
                          <CheckSquare className="h-3 w-3 mr-1" /> End Job
                        </Button>
                      ) : (
                        <Button
                          size="sm" variant="outline"
                          className="flex-1 h-8 text-xs border-blue-300 text-blue-700 hover:bg-blue-50"
                          disabled={busy === m.machine_id || !m.ocr_running}
                          title={!m.ocr_running ? "Start OCR first" : undefined}
                          onClick={() => act(m.machine_id, () => jobApi.startJob(m.machine_id), `${m.machine_id}: job started`)}
                        >
                          <Flag className="h-3 w-3 mr-1" /> Start Job
                        </Button>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function SummaryPill({
  label, value, tone, icon,
}: {
  label: string; value: number; tone: "slate" | "emerald" | "amber" | "red"; icon?: React.ReactNode;
}) {
  const tones = {
    slate: "bg-slate-100 text-slate-700",
    emerald: "bg-emerald-100 text-emerald-700",
    amber: "bg-amber-100 text-amber-700",
    red: "bg-red-100 text-red-700",
  };
  return (
    <div className={`flex items-center gap-2 rounded-lg px-3 py-1.5 ${tones[tone]}`}>
      {icon}
      <span className="text-lg font-bold tabular-nums">{value}</span>
      <span className="text-xs font-medium opacity-80">{label}</span>
    </div>
  );
}
