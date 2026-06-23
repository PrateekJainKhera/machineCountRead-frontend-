"use client";

import { useEffect, useState, useCallback } from "react";
import {
  api,
  machineApi,
  Machine,
  MachineConfig,
  LatestReading,
  ROIConfig,
} from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ROIPicker } from "@/components/roi-picker";
import {
  Plus, Trash2, Wifi, WifiOff, Crop, Camera, Play, Square,
  Pencil, RefreshCw, Server, CheckCircle2,
} from "lucide-react";
import { toast } from "sonner";

type SourceType = "webcam" | "rtsp";

const emptyForm = {
  machineId: "",
  sourceType: "rtsp" as SourceType,
  webcamIndex: "0",
  rtspUrl: "",
  displayType: "led" as "lcd" | "led",
  maxRate: "30",
  idleThreshold: "300",
};

export default function MachinesPage() {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [loading, setLoading] = useState(true);
  const [readings, setReadings] = useState<Record<string, LatestReading>>({});
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  // ── Config panel state (add / edit) ──
  const [configOpen, setConfigOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [connecting, setConnecting] = useState(false);
  const [connected, setConnected] = useState(false);
  const [counterRoi, setCounterRoi] = useState<ROIConfig | null>(null);
  const [jobcardRoi, setJobcardRoi] = useState<ROIConfig | null>(null);
  const [showROIPicker, setShowROIPicker] = useState(false);
  const [roiTarget, setRoiTarget] = useState<"counter" | "jobcard">("counter");
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [streamKey, setStreamKey] = useState(0);

  const fetchMachines = useCallback(async () => {
    try {
      setMachines(await machineApi.list());
    } catch {
      toast.error("Cannot reach backend.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchMachines(); }, [fetchMachines]);

  // ── Live fleet polling — each machine's latest reading ──
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      const enabled = machines.filter((m) => m.enabled);
      const results = await Promise.all(
        enabled.map(async (m) => {
          try { return [m.machine_id, await api.getLatest(m.machine_id)] as const; }
          catch { return null; }
        })
      );
      if (cancelled) return;
      setReadings((prev) => {
        const next = { ...prev };
        for (const r of results) if (r) next[r[0]] = r[1];
        return next;
      });
    };
    if (machines.some((m) => m.enabled)) {
      poll();
      const id = setInterval(poll, 1500);
      return () => { cancelled = true; clearInterval(id); };
    }
  }, [machines]);

  const buildSource = (f: typeof form) =>
    f.sourceType === "webcam" ? (f.webcamIndex.trim() || "0") : f.rtspUrl.trim();

  const openAdd = () => {
    setEditingId(null);
    setForm(emptyForm);
    setCounterRoi(null);
    setJobcardRoi(null);
    setConnected(false);
    setConfigOpen(true);
  };

  const openEdit = (m: Machine) => {
    const isWebcam = /^\d+$/.test(m.source);
    setEditingId(m.machine_id);
    setForm({
      machineId: m.machine_id,
      sourceType: isWebcam ? "webcam" : "rtsp",
      webcamIndex: isWebcam ? m.source : "0",
      rtspUrl: isWebcam ? "" : m.source,
      displayType: m.display_type,
      maxRate: m.max_rate_per_second ? String(m.max_rate_per_second) : "30",
      idleThreshold: String(m.idle_threshold_s),
    });
    setCounterRoi(m.counter_roi);
    setJobcardRoi(m.jobcard_roi);
    setConnected(false);
    setConfigOpen(true);
  };

  // Connect a temporary live preview under the machine_id so ROIs can be drawn.
  const handleConnect = async () => {
    const source = buildSource(form);
    if (!form.machineId.trim()) { toast.error("Enter a Machine ID first."); return; }
    if (!source) { toast.error("Enter a camera source first."); return; }
    setConnecting(true);
    try {
      await api.registerCamera({
        camera_id: form.machineId.trim(),
        source,
        machine_id: form.machineId.trim(),
        display_type: form.displayType,
        max_rate_per_second: parseFloat(form.maxRate) > 0 ? parseFloat(form.maxRate) : undefined,
        roi: counterRoi ?? undefined,
        jobcard_roi: jobcardRoi ?? undefined,
      });
      let ok = false;
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          const s = await api.getCameraStatus(form.machineId.trim());
          if (s.has_frame) { ok = true; break; }
        } catch { /* keep waiting */ }
      }
      if (!ok) {
        toast.error("Could not open camera. Check the source and that the camera is reachable.");
        return;
      }
      setConnected(true);
      setStreamKey((k) => k + 1);
      toast.success("Connected — draw the Counter ROI and Job Card ROI, then Save.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Connect failed.");
    } finally {
      setConnecting(false);
    }
  };

  const handleSave = async () => {
    const source = buildSource(form);
    setSaving(true);
    try {
      const payload: MachineConfig = {
        machine_id: form.machineId.trim(),
        source,
        display_type: form.displayType,
        max_rate_per_second: parseFloat(form.maxRate) > 0 ? parseFloat(form.maxRate) : null,
        idle_threshold_s: Math.max(10, parseFloat(form.idleThreshold) || 300),
        enabled: true,
        counter_roi: counterRoi,
        jobcard_roi: jobcardRoi,
      };
      if (editingId) {
        const { machine_id, ...patch } = payload; void machine_id;
        await machineApi.update(editingId, patch);
        toast.success(`Machine "${editingId}" updated.`);
      } else {
        await machineApi.create(payload);
        toast.success(`Machine "${payload.machine_id}" saved — now reading.`);
      }
      setConfigOpen(false);
      fetchMachines();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleCancelConfig = async () => {
    // If adding a brand-new machine, tear down the temporary preview camera.
    if (!editingId && connected && form.machineId.trim()) {
      await api.deleteCamera(form.machineId.trim()).catch(() => {});
    }
    setConfigOpen(false);
  };

  const toggleEnabled = async (m: Machine) => {
    try {
      await machineApi.update(m.machine_id, { enabled: !m.enabled });
      toast.success(`${m.machine_id} ${m.enabled ? "disabled" : "enabled"}.`);
      fetchMachines();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed.");
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await machineApi.remove(deleteTarget);
      toast.success(`Machine "${deleteTarget}" removed.`);
      setMachines((prev) => prev.filter((m) => m.machine_id !== deleteTarget));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const openROI = (target: "counter" | "jobcard") => {
    setRoiTarget(target);
    setSnapshotUrl(`${api.getSnapshotUrl(form.machineId.trim())}?t=${Date.now()}`);
    setShowROIPicker(true);
  };

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Machine Master</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            One record per machine — camera, ROIs and settings. Saved machines auto-read on startup.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={fetchMachines}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" /> Refresh
          </Button>
          <Button size="sm" onClick={openAdd}>
            <Plus className="h-3.5 w-3.5 mr-1.5" /> Add Machine
          </Button>
        </div>
      </div>

      {/* ── Config panel (add / edit) ── */}
      {configOpen && (
        <Card className="border-2 border-blue-300 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold text-blue-700 flex items-center gap-2">
              {editingId ? <Pencil className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {editingId ? `Edit Machine — ${editingId}` : "Add Machine"}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Identity + source */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Machine ID</Label>
                <Input
                  placeholder="FLEXO-1"
                  className="font-mono text-sm"
                  value={form.machineId}
                  disabled={!!editingId || connected}
                  onChange={(e) => setForm((f) => ({ ...f, machineId: e.target.value }))}
                />
                <p className="text-xs text-slate-400">Unique name — appears on every report. Cannot change later.</p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Camera Source</Label>
                <div className="flex gap-2 mb-1.5">
                  {(["rtsp", "webcam"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      disabled={connected}
                      onClick={() => setForm((f) => ({ ...f, sourceType: t }))}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                        form.sourceType === t ? "bg-slate-900 text-white border-slate-900" : "border-slate-200 text-slate-500"
                      }`}
                    >
                      {t === "rtsp" ? <Wifi className="h-3 w-3" /> : <Camera className="h-3 w-3" />}
                      {t === "rtsp" ? "IP / RTSP" : "Webcam"}
                    </button>
                  ))}
                </div>
                {form.sourceType === "rtsp" ? (
                  <Input
                    placeholder="rtsp://admin:pass@192.168.1.64:554/Streaming/Channels/101"
                    className="font-mono text-sm"
                    value={form.rtspUrl}
                    disabled={connected}
                    onChange={(e) => setForm((f) => ({ ...f, rtspUrl: e.target.value }))}
                  />
                ) : (
                  <Input
                    placeholder="0"
                    className="font-mono text-sm w-24"
                    value={form.webcamIndex}
                    disabled={connected}
                    onChange={(e) => setForm((f) => ({ ...f, webcamIndex: e.target.value }))}
                  />
                )}
              </div>
            </div>

            {/* Settings */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Display Type</Label>
                <div className="flex gap-2">
                  {(["led", "lcd"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      disabled={connected}
                      onClick={() => setForm((f) => ({ ...f, displayType: t }))}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                        form.displayType === t ? "bg-blue-600 text-white border-blue-600" : "border-slate-200 text-slate-500"
                      }`}
                    >
                      {t.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Max Speed (/sec)</Label>
                <Input
                  type="number" min={0.1} step={0.5}
                  className="font-mono text-sm"
                  value={form.maxRate}
                  onChange={(e) => setForm((f) => ({ ...f, maxRate: e.target.value }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs font-medium">Idle Alert (sec)</Label>
                <Input
                  type="number" min={10} step={10}
                  className="font-mono text-sm"
                  value={form.idleThreshold}
                  onChange={(e) => setForm((f) => ({ ...f, idleThreshold: e.target.value }))}
                />
              </div>
            </div>

            {/* Connect → preview + ROI */}
            {!connected ? (
              <Button onClick={handleConnect} disabled={connecting} className="gap-1.5">
                {connecting
                  ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  : <Play className="h-3.5 w-3.5" />}
                {connecting ? "Connecting…" : "Connect & Preview"}
              </Button>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    key={streamKey}
                    src={api.getStreamUrl(form.machineId.trim())}
                    alt="preview"
                    className="w-full object-contain bg-black rounded-lg"
                    style={{ maxHeight: "300px" }}
                  />
                  <div className="space-y-2">
                    <div className="flex gap-2 flex-wrap">
                      <Button variant="outline" className="gap-1.5 border-red-300 text-red-600 hover:bg-red-50" onClick={() => openROI("counter")}>
                        <Crop className="h-3.5 w-3.5" /> Counter ROI {counterRoi && "✓"}
                      </Button>
                      <Button variant="outline" className="gap-1.5 border-blue-300 text-blue-600 hover:bg-blue-50" onClick={() => openROI("jobcard")}>
                        <Crop className="h-3.5 w-3.5" /> Job Card ROI {jobcardRoi && "✓"}
                      </Button>
                    </div>
                    <div className="rounded-lg bg-slate-50 border border-slate-100 divide-y divide-slate-100 text-xs">
                      <div className="flex justify-between px-3 py-2">
                        <span className="text-slate-500">Counter ROI</span>
                        <span className="font-mono">{counterRoi ? `${counterRoi.width}×${counterRoi.height}` : "not set"}</span>
                      </div>
                      <div className="flex justify-between px-3 py-2">
                        <span className="text-slate-500">Job Card ROI</span>
                        <span className="font-mono">{jobcardRoi ? `${jobcardRoi.width}×${jobcardRoi.height}` : "not set"}</span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-400">
                      Zoom onto the counter, draw both ROIs, then Save. ROIs are stored with the machine and reused every startup.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ROI picker */}
            {showROIPicker && snapshotUrl && (
              <Card className={`border-2 ${roiTarget === "jobcard" ? "border-blue-300" : "border-red-300"}`}>
                <CardHeader className="pb-2 pt-4">
                  <CardTitle className={`text-sm font-semibold ${roiTarget === "jobcard" ? "text-blue-600" : "text-red-600"}`}>
                    {roiTarget === "jobcard" ? "Draw JOB CARD ROI" : "Draw COUNTER ROI"}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ROIPicker
                    imageSrc={snapshotUrl}
                    onConfirm={async (r) => {
                      setShowROIPicker(false);
                      const mid = form.machineId.trim();
                      if (roiTarget === "jobcard") {
                        setJobcardRoi(r);
                        await api.updateJobcardRoi(mid, r).catch(() => {});
                      } else {
                        setCounterRoi(r);
                        await api.updateRoi(mid, r).catch(() => {});
                      }
                      setStreamKey((k) => k + 1);
                      toast.success(`${roiTarget === "jobcard" ? "Job Card" : "Counter"} ROI set`);
                    }}
                    onCancel={() => setShowROIPicker(false)}
                  />
                </CardContent>
              </Card>
            )}

            <Separator />
            <div className="flex gap-2 justify-end">
              <Button variant="outline" onClick={handleCancelConfig} disabled={saving}>Cancel</Button>
              <Button onClick={handleSave} disabled={saving || !connected} className="gap-1.5">
                {saving
                  ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  : <CheckCircle2 className="h-3.5 w-3.5" />}
                {editingId ? "Save Changes" : "Save Machine"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Fleet list ── */}
      <Card className="border border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold text-slate-700 flex items-center gap-2">
              <Server className="h-4 w-4 text-slate-500" /> Machines
            </CardTitle>
            <Badge variant="secondary">{machines.length}</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-3">{[1, 2].map((i) => <Skeleton key={i} className="h-20 w-full rounded-lg" />)}</div>
          ) : machines.length === 0 ? (
            <div className="flex flex-col items-center py-10 text-center">
              <Server className="h-8 w-8 text-slate-300 mb-2" />
              <p className="text-sm text-slate-400">No machines yet — click <b>Add Machine</b> to set one up.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {machines.map((m) => {
                const r = readings[m.machine_id];
                const live = m.enabled && m.connected;
                return (
                  <div key={m.machine_id} className="rounded-xl border border-slate-200 p-4 space-y-3">
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        <span className={`h-2.5 w-2.5 rounded-full ${live ? "bg-green-500" : m.enabled ? "bg-amber-400" : "bg-slate-300"}`} />
                        <div>
                          <p className="font-semibold text-slate-800">{m.machine_id}</p>
                          <p className="text-xs text-slate-400 font-mono truncate max-w-[220px]">{m.source}</p>
                        </div>
                      </div>
                      <div className="flex gap-1">
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-slate-400 hover:text-blue-600" onClick={() => openEdit(m)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-slate-400 hover:text-red-500" onClick={() => setDeleteTarget(m.machine_id)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>

                    {/* Live reading */}
                    {m.enabled ? (
                      <div className="flex items-end justify-between">
                        <div>
                          <p className="text-3xl font-bold font-mono text-slate-900 leading-none">
                            {r?.value != null ? r.value.toLocaleString() : "—"}
                          </p>
                          <p className="text-xs text-slate-400 mt-1">
                            {r?.value != null
                              ? <>conf {Math.round((r.confidence ?? 0) * 100)}%{r.rate_per_second != null && ` · ${r.rate_per_second}/sec`}</>
                              : (m.connected ? "waiting for reading…" : "camera offline")}
                          </p>
                        </div>
                        <div className="text-right">
                          {r?.job_card?.present ? (
                            <Badge className="bg-blue-100 text-blue-700 hover:bg-blue-100 font-mono">{r.job_card.value}</Badge>
                          ) : r?.job_card ? (
                            <Badge variant="outline" className="text-amber-600 border-amber-300">no job card</Badge>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400 italic py-2">Disabled — not reading</p>
                    )}

                    {/* Footer badges + toggle */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <Badge variant={live ? "default" : "secondary"} className="text-xs h-5">
                          {live ? <Wifi className="h-2.5 w-2.5 mr-1" /> : <WifiOff className="h-2.5 w-2.5 mr-1" />}
                          {live ? "Live" : m.enabled ? "Connecting" : "Off"}
                        </Badge>
                        <Badge variant="outline" className="text-xs h-5">{m.display_type.toUpperCase()}</Badge>
                        {m.counter_roi && <Badge variant="outline" className="text-xs h-5">ROI ✓</Badge>}
                      </div>
                      <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => toggleEnabled(m)}>
                        {m.enabled ? <><Square className="h-3 w-3 mr-1" /> Disable</> : <><Play className="h-3 w-3 mr-1" /> Enable</>}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Delete confirm */}
      <Dialog open={deleteTarget !== null} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Machine</DialogTitle>
            <DialogDescription>
              Remove <span className="font-semibold text-slate-800">{deleteTarget}</span> and stop its camera?
              This deletes its saved configuration and ROIs.
            </DialogDescription>
          </DialogHeader>
          <Separator />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting ? "Removing…" : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
