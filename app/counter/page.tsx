"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import {
  api,
  downtimeApi,
  jobApi,
  MultiOCRResponse,
  OCRResponse,
  LatestReading,
  DowntimeStatus,
  DowntimeEvent,
  DowntimeReason,
  JobSession,
} from "@/lib/api";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { ROIPicker } from "@/components/roi-picker";
import {
  Upload,
  ImageIcon,
  CheckCircle,
  XCircle,
  Hash,
  Video,
  Play,
  Square,
  // FolderOpen, Monitor — used only by the hidden Video File / Screen sources
  ChevronDown,
  ChevronUp,
  Crop,
  Camera,
  Wifi,
  Maximize2,
} from "lucide-react";
import { toast } from "sonner";

type Tab = "image" | "video";
type ImageMode = "all" | "single";
type VideoSourceType = "file" | "screen" | "webcam" | "rtsp";

const VIDEO_CAM_ID = "counter_monitor_temp";
// Live sources stream indefinitely — no auto-stop when disconnected
const LIVE_SOURCES: VideoSourceType[] = ["webcam", "rtsp", "screen"];

// Operator-selectable downtime reasons (must match backend DOWNTIME_REASONS)
const DOWNTIME_REASONS: { value: DowntimeReason; label: string }[] = [
  { value: "makeready",    label: "Makeready" },
  { value: "changeover",   label: "Changeover" },
  { value: "tea_break",    label: "Tea Break" },
  { value: "lunch_break",  label: "Lunch Break" },
  { value: "maintenance",  label: "Maintenance" },
  { value: "breakdown",    label: "Breakdown" },
  { value: "idle",         label: "Idle" },
  { value: "planned_stop", label: "Planned Stop" },
  { value: "other",        label: "Other" },
];

function fmtDuration(s: number | null): string {
  if (s == null) return "—";
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return m > 0 ? `${m}m ${sec}s` : `${sec}s`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export default function CounterPage() {
  const [tab, setTab] = useState<Tab>("video");

  // ── Image test state ────────────────────────────────────────────────
  const [imageMode, setImageMode] = useState<ImageMode>("all");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [allResult, setAllResult] = useState<MultiOCRResponse | null>(null);
  const [singleResult, setSingleResult] = useState<OCRResponse | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // ── Video / live state ───────────────────────────────────────────────
  // Default to webcam — Screen / Video File are hidden for field use (only
  // Webcam + IP/RTSP are used at the client). See source-type toggle below.
  const [videoSourceType, setVideoSourceType] = useState<VideoSourceType>("webcam");
  const [videoPath, setVideoPath] = useState("");
  const [webcamIndex, setWebcamIndex] = useState("0");
  const [rtspUrl, setRtspUrl] = useState("");
  const [screenRegion, setScreenRegion] = useState({ x: 0, y: 0, w: 800, h: 400 });
  const [roiEnabled, setRoiEnabled] = useState(false);
  const [roi, setRoi] = useState({ x: 0, y: 0, width: 400, height: 100 });
  const [displayType, setDisplayType] = useState<"lcd" | "led">("led");
  const [maxRate, setMaxRate] = useState("30");
  const [machineId, setMachineId] = useState("MACHINE-1");
  const [idleThreshold, setIdleThreshold] = useState("30");

  // ── Downtime state ──
  const [downtime, setDowntime] = useState<DowntimeStatus | null>(null);
  const [downtimeEvents, setDowntimeEvents] = useState<DowntimeEvent[]>([]);
  const [reasonNote, setReasonNote] = useState("");
  const [savingReason, setSavingReason] = useState(false);

  // ── Job session state ──
  const [currentJob, setCurrentJob] = useState<JobSession | null>(null);
  const [jobSessions, setJobSessions] = useState<JobSession[]>([]);
  const [jobcardRoi, setJobcardRoi] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [roiTarget, setRoiTarget] = useState<"counter" | "jobcard">("counter");
  // videoLoaded = camera registered & stream live (Step 1)
  // videoRunning = OCR polling active (Step 2, requires videoLoaded)
  const [videoLoaded, setVideoLoaded] = useState(false);
  const [videoLoading, setVideoLoading] = useState(false);
  const [videoRunning, setVideoRunning] = useState(false);
  const [videoReading, setVideoReading] = useState<LatestReading | null>(null);
  const [readingHistory, setReadingHistory] = useState<{ value: number; confidence: number; time: string }[]>([]);
  const [showROIPicker, setShowROIPicker] = useState(false);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [streamKey, setStreamKey] = useState(0);
  const streamImgRef = useRef<HTMLImageElement>(null);

  // Unmount cleanup — delete camera if still loaded
  useEffect(() => {
    return () => {
      api.deleteCamera(VIDEO_CAM_ID).catch(() => {});
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Polling effect — runs while videoRunning=true, stops on false (camera stays loaded)
  useEffect(() => {
    if (!videoRunning) return;

    let cancelled = false;
    // After the video file ends (camera disconnects), keep polling for a short
    // window so we still catch the backend's drain reads on the last frame.
    let drainPollsLeft = 0;

    const doPoll = async () => {
      if (cancelled) return;
      try {
        // Fetch the latest reading first — this captures any cached value the backend
        // has, including the final reading from a just-completed video file.
        const r = await api.getLatest(VIDEO_CAM_ID);
        if (cancelled) return;
        setVideoReading(r);
        if (r.value != null) {
          setReadingHistory((prev) => {
            // Only log when the value actually changes — avoids flooding the history
            // with identical readings when the machine is idle or the video loops.
            if (prev[0]?.value === r.value) return prev;
            return [
              {
                value: r.value!,
                confidence: r.confidence,
                time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
              },
              ...prev,
            ].slice(0, 50);
          });
        }

        // Downtime + job status (cheap in-memory backend calls)
        try {
          const dt = await downtimeApi.getStatus(VIDEO_CAM_ID);
          if (!cancelled) setDowntime(dt);
          const evs = await downtimeApi.getEvents(VIDEO_CAM_ID);
          if (!cancelled) setDowntimeEvents(evs);
          const cj = await jobApi.getCurrent(VIDEO_CAM_ID);
          if (!cancelled) setCurrentJob(cj);
          const js = await jobApi.getSessions(VIDEO_CAM_ID);
          if (!cancelled) setJobSessions(js);
        } catch { /* downtime/job endpoints not critical for reading flow */ }

        // For video files: after capturing any pending reading, check if the video
        // has ended (camera disconnects in one-shot mode). Do NOT do this for RTSP
        // cameras which also disconnect briefly during reconnect.
        if (videoSourceType === "file") {
          const status = await api.getCameraStatus(VIDEO_CAM_ID);
          if (cancelled) return;
          if (!status.connected && drainPollsLeft === 0) {
            // Video just ended — give backend ~2s to finish drain reads before stopping.
            drainPollsLeft = 7; // 7 × 300ms ≈ 2.1s
          }
        }
      } catch {
        // camera not ready yet or transient error — keep polling
      }

      // Count down drain window and stop when exhausted
      if (drainPollsLeft > 0) {
        drainPollsLeft--;
        if (drainPollsLeft === 0) {
          cancelled = true;
          setVideoRunning(false);
          toast.info("Video completed.");
        }
      }
    };

    doPoll();
    const id = setInterval(doPoll, 300);
    return () => { cancelled = true; clearInterval(id); };
  }, [videoRunning]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Image handlers ───────────────────────────────────────────────────
  const handleFile = (f: File) => {
    setFile(f);
    setAllResult(null);
    setSingleResult(null);
    setPreview(URL.createObjectURL(f));
  };

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files[0];
    if (f && f.type.startsWith("image/")) handleFile(f);
    else toast.error("Please drop an image file.");
  }, []);

  const handleRunImage = async () => {
    if (!file) return;
    setLoading(true);
    try {
      if (imageMode === "all") {
        const res = await api.readImageAll(file);
        setAllResult(res);
        toast.success(`Detected ${res.count} number${res.count !== 1 ? "s" : ""}`);
      } else {
        const res = await api.readImage(file);
        setSingleResult(res);
        if (res.success) toast.success(`Read: ${res.value}`);
        else toast.error(res.error || "OCR failed");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Request failed");
    } finally {
      setLoading(false);
    }
  };

  // ── Video handlers ───────────────────────────────────────────────────
  const buildSource = () => {
    if (videoSourceType === "screen") {
      const { x, y, w, h } = screenRegion;
      return x === 0 && y === 0 && w === 800 && h === 400
        ? "screen"
        : `screen:${x},${y},${w},${h}`;
    }
    if (videoSourceType === "webcam") return webcamIndex.trim() || "0";
    if (videoSourceType === "rtsp") return rtspUrl.trim();
    return videoPath.trim();
  };

  // Step 1 — register camera, wait for first frame, then show stream
  const handleLoadVideo = async () => {
    const source = buildSource();
    if (!source) { toast.error("Enter a source first."); return; }
    setVideoLoading(true);
    try {
      await api.deleteCamera(VIDEO_CAM_ID).catch(() => {});
      await api.registerCamera({
        camera_id: VIDEO_CAM_ID,
        source,
        machine_id: machineId.trim() || undefined,
        display_type: displayType,
        max_rate_per_second: parseFloat(maxRate) > 0 ? parseFloat(maxRate) : undefined,
      });
      const thr = parseFloat(idleThreshold);
      if (thr >= 10) await downtimeApi.setThreshold(VIDEO_CAM_ID, thr).catch(() => {});

      // Wait up to 8 seconds for the camera to open and deliver its first frame.
      // If it never does, the path is wrong or the backend can't open the file.
      let hasFrame = false;
      for (let i = 0; i < 16; i++) {
        await new Promise((r) => setTimeout(r, 500));
        try {
          const status = await api.getCameraStatus(VIDEO_CAM_ID);
          if (status.has_frame) { hasFrame = true; break; }
        } catch { /* camera may not exist yet — keep polling */ }
      }

      if (!hasFrame) {
        await api.deleteCamera(VIDEO_CAM_ID).catch(() => {});
        toast.error(
          "Could not open video source. Check the file path and make sure the backend is running."
        );
        return;
      }

      setReadingHistory([]);
      setVideoReading(null);
      setVideoLoaded(true);
      toast.success(
        LIVE_SOURCES.includes(videoSourceType)
          ? "Camera connected — pick your ROI, then click Start OCR"
          : "Video loaded — pick your ROI, then click Start OCR"
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setVideoLoading(false);
    }
  };

  // Step 2 — start OCR polling (live cameras just apply ROI; video files re-register)
  const handleStartOCR = async () => {
    const source = buildSource();
    setVideoLoading(true);
    try {
      if (LIVE_SOURCES.includes(videoSourceType)) {
        // Live camera: already streaming. Just apply ROI if set — no re-register needed.
        if (roiEnabled) {
          await api.updateRoi(VIDEO_CAM_ID, roi);
        }
      } else {
        // Video file: re-register with loop=false + ROI so the video restarts cleanly
        // from frame 0 and the old cache is cleared.
        await api.deleteCamera(VIDEO_CAM_ID).catch(() => {});
        await api.registerCamera({
          camera_id: VIDEO_CAM_ID,
          source,
          machine_id: machineId.trim() || undefined,
          roi: roiEnabled ? roi : undefined,
          loop: false,
          jobcard_roi: jobcardRoi ?? undefined,
          display_type: displayType,
          max_rate_per_second: parseFloat(maxRate) > 0 ? parseFloat(maxRate) : undefined,
        });
        const thr2 = parseFloat(idleThreshold);
        if (thr2 >= 10) await downtimeApi.setThreshold(VIDEO_CAM_ID, thr2).catch(() => {});
        // Wait for first frame from the new camera instance
        for (let i = 0; i < 20; i++) {
          await new Promise((r) => setTimeout(r, 300));
          try {
            const status = await api.getCameraStatus(VIDEO_CAM_ID);
            if (status.has_frame) break;
          } catch { /* keep waiting */ }
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start OCR");
      setVideoLoading(false);
      return;
    }
    setVideoLoading(false);
    setReadingHistory([]);
    setVideoReading(null);
    setStreamKey((k) => k + 1);
    setVideoRunning(true);
    toast.success(
      LIVE_SOURCES.includes(videoSourceType)
        ? "OCR started — click Stop OCR when finished"
        : "OCR started — video will stop automatically when done"
    );
  };

  const handleStopOCR = () => {
    setVideoRunning(false); // stops frontend polling
    api.stopOCR(VIDEO_CAM_ID).catch(() => {}); // stops backend poller thread
  };

  const submitReason = async (eventId: number, reason: DowntimeReason) => {
    setSavingReason(true);
    try {
      await downtimeApi.setReason(eventId, reason, reasonNote.trim());
      setReasonNote("");
      toast.success(`Downtime reason saved: ${reason.replace("_", " ")}`);
      const [dt, evs] = await Promise.all([
        downtimeApi.getStatus(VIDEO_CAM_ID),
        downtimeApi.getEvents(VIDEO_CAM_ID),
      ]);
      setDowntime(dt);
      setDowntimeEvents(evs);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save reason");
    } finally {
      setSavingReason(false);
    }
  };

  const handleUnloadVideo = async () => {
    setVideoRunning(false);
    setVideoLoaded(false);
    setVideoReading(null);
    setReadingHistory([]);
    setShowROIPicker(false);
    setJobcardRoi(null);
    await api.deleteCamera(VIDEO_CAM_ID).catch(() => {});
    toast.info(LIVE_SOURCES.includes(videoSourceType) ? "Camera disconnected." : "Video unloaded.");
  };

  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Counter Monitor</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Read a fast-changing machine counter from screen, camera, video, or image
        </p>
      </div>

      {/* Tab switcher */}
      <div className="flex gap-2 border-b border-slate-200 pb-0">
        <TabBtn
          active={tab === "video"}
          onClick={() => setTab("video")}
          icon={<Video className="h-3.5 w-3.5" />}
          label="Live Camera"
        />
        {/* Image Test hidden for field use — re-enable when testing static images.
        <TabBtn
          active={tab === "image"}
          onClick={() => setTab("image")}
          icon={<ImageIcon className="h-3.5 w-3.5" />}
          label="Image Test"
        />
        */}
      </div>

      {/* ── IMAGE TAB ── */}
      {tab === "image" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="flex gap-2">
              <Button
                variant={imageMode === "all" ? "default" : "outline"}
                size="sm"
                onClick={() => setImageMode("all")}
              >
                Detect All Numbers
              </Button>
              <Button
                variant={imageMode === "single" ? "default" : "outline"}
                size="sm"
                onClick={() => setImageMode("single")}
              >
                Single Counter
              </Button>
            </div>

            {/* Drop zone */}
            <div
              onDrop={handleDrop}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onClick={() => inputRef.current?.click()}
              className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed cursor-pointer transition-colors min-h-[200px] ${
                dragging
                  ? "border-blue-500 bg-blue-50"
                  : preview
                  ? "border-slate-200 bg-slate-50"
                  : "border-slate-300 bg-slate-50 hover:border-blue-400 hover:bg-blue-50"
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); }}
              />
              {preview ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview} alt="preview" className="max-h-48 rounded-lg object-contain" />
              ) : (
                <div className="text-center px-4">
                  <Upload className="h-8 w-8 text-slate-400 mx-auto mb-2" />
                  <p className="text-sm font-medium text-slate-600">Drop image here or click to browse</p>
                  <p className="text-xs text-slate-400 mt-1">PNG, JPG, JPEG supported</p>
                </div>
              )}
            </div>

            {preview && (
              <div className="flex gap-2">
                <Button className="flex-1" onClick={handleRunImage} disabled={loading || !file}>
                  {loading ? (
                    <span className="flex items-center gap-2">
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      Running OCR...
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <ImageIcon className="h-4 w-4" />Run OCR
                    </span>
                  )}
                </Button>
                <Button variant="outline" onClick={() => { setFile(null); setPreview(null); setAllResult(null); setSingleResult(null); }}>
                  Clear
                </Button>
              </div>
            )}
          </div>

          <div>
            {loading && <ResultsSkeleton />}
            {!loading && imageMode === "all" && allResult && <AllResults result={allResult} />}
            {!loading && imageMode === "single" && singleResult && <SingleResult result={singleResult} />}
            {!loading && !allResult && !singleResult && <EmptyResults />}
          </div>
        </div>
      )}

      {/* ── VIDEO TAB ── */}
      {tab === "video" && (
        <div className="space-y-5">
          <Card className="border border-slate-200 shadow-sm">
            <CardContent className="pt-5 space-y-4">

              {/* Source type toggle */}
              <div className="flex gap-2 flex-wrap">
                {(
                  [
                    // Screen + Video File hidden for field use — only Webcam and
                    // IP/RTSP are used at the client. Re-add the lines below to restore.
                    // { type: "screen", icon: <Monitor className="h-3.5 w-3.5" />, label: "Screen" },
                    { type: "webcam", icon: <Camera className="h-3.5 w-3.5" />, label: "Webcam" },
                    { type: "rtsp",   icon: <Wifi    className="h-3.5 w-3.5" />, label: "IP / RTSP" },
                    // { type: "file",   icon: <FolderOpen className="h-3.5 w-3.5" />, label: "Video File" },
                  ] as const
                ).map(({ type, icon, label }) => (
                  <button
                    key={type}
                    onClick={() => !videoLoaded && setVideoSourceType(type)}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      videoSourceType === type
                        ? "bg-slate-900 text-white border-slate-900"
                        : "border-slate-200 text-slate-500 hover:border-slate-300"
                    }`}
                  >
                    {icon} {label}
                  </button>
                ))}
              </div>

              {/* Webcam index input */}
              {videoSourceType === "webcam" && (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Camera Index</Label>
                  <Input
                    className="font-mono text-sm w-24"
                    placeholder="0"
                    value={webcamIndex}
                    onChange={(e) => setWebcamIndex(e.target.value)}
                    disabled={videoLoaded}
                  />
                  <p className="text-xs text-slate-400">0 = default webcam. Use 1, 2… for additional cameras connected to this PC.</p>
                </div>
              )}

              {/* RTSP / IP camera URL input */}
              {videoSourceType === "rtsp" && (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Camera URL</Label>
                  <Input
                    className="font-mono text-sm"
                    placeholder="rtsp://admin:password@192.168.1.100:554/stream"
                    value={rtspUrl}
                    onChange={(e) => setRtspUrl(e.target.value)}
                    disabled={videoLoaded}
                  />
                  <p className="text-xs text-slate-400">Full RTSP URL — include credentials if required (admin:password@…).</p>
                </div>
              )}

              {/* File path input */}
              {videoSourceType === "file" && (
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Video File Path</Label>
                  <Input
                    className="font-mono text-sm"
                    placeholder="C:\Users\hp\Downloads\machine_display.mp4"
                    value={videoPath}
                    onChange={(e) => setVideoPath(e.target.value)}
                    disabled={videoLoaded}
                  />
                  <p className="text-xs text-slate-400">Full path to .mp4 / .avi / .mov — loops during preview, stops automatically when done</p>
                </div>
              )}

              {/* Screen region input */}
              {videoSourceType === "screen" && (
                <div className="space-y-2">
                  <Label className="text-xs font-medium">Screen Region (pixels)</Label>
                  <div className="grid grid-cols-4 gap-2">
                    {(["x", "y", "w", "h"] as const).map((k) => (
                      <div key={k} className="space-y-1">
                        <Label className="text-xs text-slate-400 capitalize">{k === "w" ? "Width" : k === "h" ? "Height" : k.toUpperCase()}</Label>
                        <Input
                          type="number"
                          min={0}
                          value={screenRegion[k]}
                          onChange={(e) => setScreenRegion((r) => ({ ...r, [k]: parseInt(e.target.value) || 0 }))}
                          disabled={videoLoaded}
                        />
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-slate-400">
                    Open the machine display software, position it on screen, then enter the coordinates of just the display area.
                    Leave all zeros to capture the full primary screen.
                  </p>
                </div>
              )}

              {/* Display type toggle — affects counter preprocessing */}
              <div className="flex flex-wrap gap-6">
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Counter Display Type</Label>
                  <div className="flex gap-2">
                    {(
                      [
                        { type: "led", label: "LED / 7-segment", hint: "glowing digits" },
                        { type: "lcd", label: "LCD / Monitor", hint: "screen display" },
                      ] as const
                    ).map(({ type, label, hint }) => (
                      <button
                        key={type}
                        onClick={() => !videoLoaded && setDisplayType(type)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          displayType === type
                            ? "bg-blue-600 text-white border-blue-600"
                            : "border-slate-200 text-slate-500 hover:border-slate-300"
                        }`}
                      >
                        {label} <span className="opacity-60">({hint})</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Max counter speed — tightens jump validation to THIS counter */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Max Counter Speed (units/sec)</Label>
                  <Input
                    type="number"
                    min={0.1}
                    step={0.5}
                    className="w-28 font-mono text-sm"
                    value={maxRate}
                    onChange={(e) => setMaxRate(e.target.value)}
                    disabled={videoLoaded}
                  />
                  <p className="text-xs text-slate-400 max-w-[260px]">
                    Fastest this counter can physically move. Meters counter ≈ 2,
                    labels counter ≈ 30. Lower = stricter misread rejection.
                  </p>
                </div>

                {/* Machine identity — shown on downtime events and reports */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Machine ID</Label>
                  <Input
                    className="w-36 font-mono text-sm"
                    placeholder="FLEXO-1"
                    value={machineId}
                    onChange={(e) => setMachineId(e.target.value)}
                    disabled={videoLoaded}
                  />
                  <p className="text-xs text-slate-400 max-w-[200px]">
                    Which machine this camera watches — appears on downtime entries.
                  </p>
                </div>

                {/* Idle threshold — counter unchanged this long = downtime */}
                <div className="space-y-1.5">
                  <Label className="text-xs font-medium">Idle Alert After (sec)</Label>
                  <Input
                    type="number"
                    min={10}
                    step={10}
                    className="w-28 font-mono text-sm"
                    value={idleThreshold}
                    onChange={(e) => setIdleThreshold(e.target.value)}
                    disabled={videoLoaded}
                  />
                  <p className="text-xs text-slate-400 max-w-[220px]">
                    Counter unchanged this long → downtime event opens + reason form.
                    Production: 300–600. Testing: 30.
                  </p>
                </div>
              </div>

              {/* ROI toggle */}
              <div>
                <button
                  type="button"
                  onClick={() => !videoRunning && setRoiEnabled((v) => !v)}
                  className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-700"
                >
                  {roiEnabled ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  Crop to counter region (ROI) — <span className="text-blue-600">recommended to avoid reading wrong numbers</span>
                </button>
                {roiEnabled && (
                  <div className="mt-3 grid grid-cols-4 gap-2">
                    {(["x", "y", "width", "height"] as const).map((k) => (
                      <div key={k} className="space-y-1">
                        <Label className="text-xs text-slate-400 capitalize">{k}</Label>
                        <Input
                          type="number"
                          min={0}
                          value={roi[k]}
                          onChange={(e) => setRoi((r) => ({ ...r, [k]: parseInt(e.target.value) || 0 }))}
                          disabled={videoLoaded}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Step buttons */}
              <div className="flex gap-2 pt-1 flex-wrap">
                {!videoLoaded && (
                  <Button onClick={handleLoadVideo} disabled={videoLoading} className="gap-1.5">
                    {videoLoading
                      ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                      : <Play className="h-3.5 w-3.5" />}
                    {videoLoading ? "Connecting…" : LIVE_SOURCES.includes(videoSourceType) ? "Connect" : "Load Video"}
                  </Button>
                )}

                {videoLoaded && !videoRunning && (
                  <>
                    <Button onClick={handleStartOCR} className="gap-1.5">
                      <Play className="h-3.5 w-3.5" /> Start OCR
                    </Button>
                    <Button
                      variant="outline"
                      className="gap-1.5 border-red-300 text-red-600 hover:bg-red-50"
                      onClick={() => {
                        setRoiTarget("counter");
                        setSnapshotUrl(`${api.getSnapshotUrl(VIDEO_CAM_ID)}?t=${Date.now()}`);
                        setShowROIPicker(true);
                      }}
                    >
                      <Crop className="h-3.5 w-3.5" /> Counter ROI
                    </Button>
                    <Button
                      variant="outline"
                      className="gap-1.5 border-blue-300 text-blue-600 hover:bg-blue-50"
                      onClick={() => {
                        setRoiTarget("jobcard");
                        setSnapshotUrl(`${api.getSnapshotUrl(VIDEO_CAM_ID)}?t=${Date.now()}`);
                        setShowROIPicker(true);
                      }}
                    >
                      <Crop className="h-3.5 w-3.5" /> Job Card ROI {jobcardRoi && "✓"}
                    </Button>
                    <Button variant="outline" onClick={handleUnloadVideo} className="gap-1.5">
                      <Square className="h-3.5 w-3.5" /> Unload
                    </Button>
                  </>
                )}

                {videoRunning && (
                  <>
                    <Button variant="destructive" onClick={handleStopOCR} className="gap-1.5">
                      <Square className="h-3.5 w-3.5" /> Stop OCR
                    </Button>
                    <Button
                      variant="outline"
                      className="gap-1.5 border-red-300 text-red-600 hover:bg-red-50"
                      onClick={() => {
                        setRoiTarget("counter");
                        setSnapshotUrl(`${api.getSnapshotUrl(VIDEO_CAM_ID)}?t=${Date.now()}`);
                        setShowROIPicker(true);
                      }}
                    >
                      <Crop className="h-3.5 w-3.5" /> Counter ROI
                    </Button>
                    <Button
                      variant="outline"
                      className="gap-1.5 border-blue-300 text-blue-600 hover:bg-blue-50"
                      onClick={() => {
                        setRoiTarget("jobcard");
                        setSnapshotUrl(`${api.getSnapshotUrl(VIDEO_CAM_ID)}?t=${Date.now()}`);
                        setShowROIPicker(true);
                      }}
                    >
                      <Crop className="h-3.5 w-3.5" /> Job Card ROI {jobcardRoi && "✓"}
                    </Button>
                  </>
                )}
              </div>
            </CardContent>
          </Card>

          {/* ROI Picker — used for both the counter ROI and the job card ROI */}
          {showROIPicker && snapshotUrl && (
            <Card className={`border-2 shadow-sm ${roiTarget === "jobcard" ? "border-blue-300" : "border-red-300"}`}>
              <CardHeader className="pb-2 pt-4">
                <CardTitle className={`text-sm font-semibold flex items-center gap-2 ${roiTarget === "jobcard" ? "text-blue-600" : "text-red-600"}`}>
                  <Crop className="h-4 w-4" />
                  {roiTarget === "jobcard"
                    ? "Draw JOB CARD ROI — drag over the magnet slot below the counter"
                    : "Draw COUNTER ROI — drag over the counter digits"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <ROIPicker
                  imageSrc={snapshotUrl}
                  onConfirm={async (r) => {
                    setShowROIPicker(false);
                    if (roiTarget === "jobcard") {
                      setJobcardRoi(r);
                      try {
                        await api.updateJobcardRoi(VIDEO_CAM_ID, r);
                        toast.success(`Job card ROI applied: x=${r.x} y=${r.y} w=${r.width} h=${r.height}`);
                      } catch {
                        toast.error("Could not apply job card ROI");
                      }
                      return;
                    }
                    setRoi(r);
                    setRoiEnabled(true);
                    // New ROI = new counter context — old readings are meaningless
                    setReadingHistory([]);
                    setVideoReading(null);
                    // Apply ROI to live camera immediately — no Stop/Start needed
                    try {
                      await api.updateRoi(VIDEO_CAM_ID, r);
                      toast.success(`ROI applied: x=${r.x} y=${r.y} w=${r.width} h=${r.height}`);
                    } catch {
                      toast.error("Could not apply ROI — click Stop then Start to apply manually");
                    }
                  }}
                  onCancel={() => setShowROIPicker(false)}
                />
              </CardContent>
            </Card>
          )}

          {/* ── MACHINE IDLE banner + downtime reason form ── */}
          {downtime?.idle && downtime.active_event && (
            <Card className="border-2 border-amber-400 bg-amber-50 shadow-md">
              <CardHeader className="pb-2 pt-4">
                <CardTitle className="text-sm font-bold text-amber-800 flex items-center justify-between flex-wrap gap-2">
                  <span className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-500 animate-pulse" />
                    ⏸ {downtime.active_event.machine_id} IS IDLE — {fmtDuration(downtime.idle_seconds)}
                  </span>
                  <span className="text-xs font-normal text-amber-700">
                    counter stuck at {downtime.active_event.counter_value?.toLocaleString()} since {fmtTime(downtime.active_event.started_at)}
                    {downtime.active_event.job_card && ` · job ${downtime.active_event.job_card}`}
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {downtime.active_event.reason ? (
                  <p className="text-sm text-amber-800">
                    Reason recorded: <b className="uppercase">{downtime.active_event.reason.replace("_", " ")}</b>
                    {downtime.active_event.note && ` — ${downtime.active_event.note}`}.
                    Event will close automatically when the counter moves.
                  </p>
                ) : (
                  <>
                    <p className="text-xs font-semibold text-amber-800">
                      Why is the machine idle? Select a reason:
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {DOWNTIME_REASONS.map(({ value, label }) => (
                        <Button
                          key={value}
                          size="sm"
                          variant="outline"
                          disabled={savingReason}
                          className="border-amber-400 text-amber-800 hover:bg-amber-100 bg-white"
                          onClick={() => submitReason(downtime.active_event!.event_id, value)}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>
                    <Input
                      placeholder="Optional note (e.g. plate change for next job)"
                      value={reasonNote}
                      onChange={(e) => setReasonNote(e.target.value)}
                      className="bg-white"
                    />
                  </>
                )}
              </CardContent>
            </Card>
          )}

          {/* Stream + OCR panel — visible once video is loaded */}
          {videoLoaded && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* MJPEG stream */}
              <Card className="border border-slate-200 shadow-sm overflow-hidden">
                <CardHeader className="pb-2 pt-4">
                  <CardTitle className="text-sm font-semibold text-slate-700 flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${videoRunning ? "bg-red-500 animate-pulse" : "bg-slate-400"}`} />
                      {videoRunning ? "Live Feed" : "Preview — pick ROI, then Start OCR"}
                    </span>
                    <button
                      className="text-xs font-normal text-slate-400 hover:text-slate-700 flex items-center gap-1"
                      onClick={() => streamImgRef.current?.requestFullscreen?.()}
                    >
                      <Maximize2 className="h-3.5 w-3.5" /> Fullscreen
                    </button>
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    ref={streamImgRef}
                    key={streamKey}
                    src={api.getStreamUrl(VIDEO_CAM_ID)}
                    alt="Video feed"
                    className="w-full object-contain bg-black cursor-zoom-in"
                    style={{ maxHeight: "420px" }}
                    onDoubleClick={(e) => (e.target as HTMLImageElement).requestFullscreen?.()}
                  />
                </CardContent>
              </Card>

              {/* OCR Reading + history */}
              <Card className={`border shadow-sm ${videoReading?.value != null ? "border-green-300" : "border-slate-200"}`}>
                <CardHeader className="pb-2 pt-4">
                  <CardTitle className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                    OCR Reading
                    {videoRunning && !videoReading && (
                      <span className="text-xs font-normal text-slate-400 animate-pulse">waiting…</span>
                    )}
                    {videoReading?.value != null && (
                      <span className="text-xs font-normal px-2 py-0.5 rounded-full bg-green-100 text-green-700">
                        ✓ {readingHistory.length} reading{readingHistory.length !== 1 ? "s" : ""}
                      </span>
                    )}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {!videoRunning && !videoReading ? (
                    <p className="text-xs text-slate-400 text-center py-6">
                      Pick ROI if needed, then click Start OCR
                    </p>
                  ) : !videoReading ? (
                    <div className="space-y-3 py-2">
                      <p className="text-xs text-slate-400 text-center animate-pulse">Waiting for first OCR reading…</p>
                      <Skeleton className="h-14 w-32 mx-auto" />
                      <Skeleton className="h-4 w-full" />
                    </div>
                  ) : (
                    <>
                      {/* Latest value */}
                      <div className="text-center py-2">
                        <p className={`text-5xl font-bold font-mono tracking-tight ${videoReading.value != null ? "text-slate-900" : "text-slate-300"}`}>
                          {videoReading.value != null ? videoReading.value.toLocaleString() : "—"}
                        </p>
                        {videoReading.value == null && videoReading.job_card && !videoReading.job_card.present ? (
                          <p className="text-xs font-semibold text-amber-600 mt-1">
                            ⏸ Counter paused — waiting for a job card
                          </p>
                        ) : (
                          <p className="text-xs text-slate-400 mt-1">
                            {videoReading.confidence ? `conf ${Math.round(videoReading.confidence * 100)}%` : "latest reading"}
                            {videoReading.rate_per_second != null && (
                              <span className="ml-2">· {videoReading.rate_per_second}/sec</span>
                            )}
                          </p>
                        )}
                      </div>

                      {/* Job card state — shown once a job card ROI is configured */}
                      {videoReading.job_card && (
                        <div
                          className={`rounded-lg border px-3 py-2.5 flex items-center justify-between ${
                            videoReading.job_card.present
                              ? "border-blue-200 bg-blue-50"
                              : videoReading.job_card.value
                              ? "border-slate-200 bg-slate-50"
                              : "border-amber-200 bg-amber-50"
                          }`}
                        >
                          <div>
                            <p className="text-xs font-medium text-slate-500">Job Card</p>
                            <p className={`font-mono text-lg font-bold ${
                              videoReading.job_card.present ? "text-blue-700" : "text-slate-400"
                            }`}>
                              {videoReading.job_card.value ?? "—"}
                            </p>
                          </div>
                          <div className="text-right">
                            {videoReading.job_card.present ? (
                              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-700">
                                ● RUNNING {videoReading.job_card.source === "qr" ? "(QR)" : ""}
                              </span>
                            ) : videoReading.job_card.value ? (
                              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">
                                CARD REMOVED — job finished
                              </span>
                            ) : (
                              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700">
                                NO CARD
                              </span>
                            )}
                            {videoReading.job_card.since && videoReading.job_card.present && (
                              <p className="text-xs text-slate-400 mt-1">
                                since {new Date(videoReading.job_card.since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                              </p>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Suspense alert — machine producing but no job card in the slot */}
                      {videoReading.job_card && !videoReading.job_card.present &&
                        videoReading.rate_per_second != null && videoReading.rate_per_second > 0 && (
                        <div className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 animate-pulse">
                          <p className="text-xs font-semibold text-red-600">
                            ⚠ SUSPENSE — machine is producing without a job card. Admin entry required.
                          </p>
                        </div>
                      )}

                      {/* Reading history log */}
                      {readingHistory.length > 0 && (
                        <div className="rounded-lg border border-slate-100 overflow-hidden">
                          <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-100">
                            <p className="text-xs font-medium text-slate-500">Reading History ({readingHistory.length})</p>
                          </div>
                          <div className="max-h-40 overflow-y-auto divide-y divide-slate-50">
                            {readingHistory.map((r, i) => (
                              <div key={i} className="flex items-center justify-between px-3 py-1.5">
                                <span className="font-mono text-sm font-semibold text-slate-800">{r.value.toLocaleString()}</span>
                                <div className="flex items-center gap-2 text-xs text-slate-400">
                                  <span>{Math.round(r.confidence * 100)}%</span>
                                  <span>{r.time}</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {/* ── CURRENT JOB + PRODUCTION-PER-JOB LOG ── */}
          {videoLoaded && (currentJob || jobSessions.length > 0) && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
              {/* Current job card */}
              <Card className={`border shadow-sm ${currentJob ? "border-blue-300" : "border-slate-200"}`}>
                <CardHeader className="pb-2 pt-4">
                  <CardTitle className="text-sm font-semibold text-slate-700">Current Job</CardTitle>
                </CardHeader>
                <CardContent>
                  {currentJob ? (
                    <div className="space-y-2">
                      <p className="font-mono text-2xl font-bold text-blue-700">{currentJob.job_card}</p>
                      <p className="text-xs text-slate-500">{currentJob.machine_id}</p>
                      <div className="rounded-lg bg-slate-50 border border-slate-100 divide-y divide-slate-100 mt-2">
                        <ReadingRow label="Production so far" value={(currentJob.production ?? 0).toLocaleString()} />
                        <ReadingRow label="Counter" value={`${(currentJob.start_counter ?? 0).toLocaleString()} → ${(currentJob.end_counter ?? 0).toLocaleString()}`} />
                        <ReadingRow label="Started" value={fmtTime(currentJob.started_at)} />
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full mt-2 border-slate-300 text-slate-600 hover:bg-slate-50"
                        onClick={async () => {
                          try {
                            await jobApi.endCurrent(VIDEO_CAM_ID);
                            toast.success("Job ended.");
                            setCurrentJob(null);
                            setJobSessions(await jobApi.getSessions(VIDEO_CAM_ID));
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : "Could not end job");
                          }
                        }}
                      >
                        ■ End Job
                      </Button>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400 py-6 text-center">No job card in slot</p>
                  )}
                </CardContent>
              </Card>

              {/* Production-per-job log */}
              <Card className="border border-slate-200 shadow-sm lg:col-span-2">
                <CardHeader className="pb-2 pt-4">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-semibold text-slate-700">Production per Job</CardTitle>
                    <Badge variant="secondary">{jobSessions.length}</Badge>
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <div className="overflow-x-auto max-h-72 overflow-y-auto">
                    <table className="w-full text-xs">
                      <thead className="sticky top-0 bg-white">
                        <tr className="border-b border-slate-100 text-slate-400">
                          <th className="text-left px-4 py-2 font-medium">Job</th>
                          <th className="text-left px-2 py-2 font-medium">Machine</th>
                          <th className="text-right px-2 py-2 font-medium">Production</th>
                          <th className="text-left px-2 py-2 font-medium">Start</th>
                          <th className="text-left px-2 py-2 font-medium">End</th>
                          <th className="text-left px-2 py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50">
                        {jobSessions.map((j) => (
                          <tr key={j.id} className={j.status === "active" ? "bg-blue-50" : ""}>
                            <td className="px-4 py-2 font-mono font-semibold text-slate-800">{j.job_card}</td>
                            <td className="px-2 py-2 text-slate-500">{j.machine_id}</td>
                            <td className="px-2 py-2 text-right font-mono font-bold text-slate-900">
                              {(j.production ?? 0).toLocaleString()}
                            </td>
                            <td className="px-2 py-2 font-mono">{fmtTime(j.started_at)}</td>
                            <td className="px-2 py-2 font-mono">
                              {j.status === "active"
                                ? <span className="text-blue-600 font-semibold">RUNNING</span>
                                : fmtTime(j.ended_at)}
                            </td>
                            <td className="px-2 py-2 text-slate-400">{j.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* ── DOWNTIME LOG ── */}
          {videoLoaded && downtimeEvents.length > 0 && (
            <Card className="border border-slate-200 shadow-sm">
              <CardHeader className="pb-2 pt-4">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm font-semibold text-slate-700">
                    Downtime Log
                  </CardTitle>
                  <Badge variant="secondary">{downtimeEvents.length}</Badge>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-slate-400">
                        <th className="text-left px-4 py-2 font-medium">Machine</th>
                        <th className="text-left px-2 py-2 font-medium">Start</th>
                        <th className="text-left px-2 py-2 font-medium">End</th>
                        <th className="text-left px-2 py-2 font-medium">Duration</th>
                        <th className="text-left px-2 py-2 font-medium">Reason</th>
                        <th className="text-left px-2 py-2 font-medium">Job</th>
                        <th className="text-left px-2 py-2 font-medium">Times</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-50">
                      {downtimeEvents.map((ev) => (
                        <tr key={ev.event_id} className={ev.status === "active" ? "bg-amber-50" : ""}>
                          <td className="px-4 py-2 font-semibold text-slate-700">{ev.machine_id}</td>
                          <td className="px-2 py-2 font-mono">{fmtTime(ev.started_at)}</td>
                          <td className="px-2 py-2 font-mono">
                            {ev.status === "active"
                              ? <span className="text-amber-600 font-semibold">ONGOING</span>
                              : fmtTime(ev.ended_at)}
                          </td>
                          <td className="px-2 py-2 font-mono">
                            {ev.status === "active" && downtime
                              ? fmtDuration(downtime.idle_seconds)
                              : fmtDuration(ev.duration_s)}
                          </td>
                          <td className="px-2 py-2">
                            <select
                              className={`rounded border px-1.5 py-0.5 text-xs ${
                                ev.reason ? "border-slate-200 text-slate-700" : "border-red-300 text-red-600 font-semibold"
                              }`}
                              value={ev.reason ?? ""}
                              onChange={(e) => {
                                if (e.target.value) submitReason(ev.event_id, e.target.value as DowntimeReason);
                              }}
                            >
                              <option value="" disabled>PENDING — select</option>
                              {DOWNTIME_REASONS.map(({ value, label }) => (
                                <option key={value} value={value}>{label}</option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-2 font-mono">{ev.job_card ?? "—"}</td>
                          <td className="px-2 py-2 text-slate-400">{ev.time_source}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          )}

          {!videoLoaded && (
            <div className="flex flex-col items-center justify-center py-16 text-center rounded-xl border border-dashed border-slate-200">
              <Video className="h-10 w-10 text-slate-300 mb-3" />
              <p className="text-sm font-medium text-slate-500">
                {LIVE_SOURCES.includes(videoSourceType) ? "Configure your source and click Connect" : "Enter a path and click Load Video"}
              </p>
              <p className="text-xs text-slate-400 mt-1">Step 1: Connect → Step 2: Counter ROI + Job Card ROI → Step 3: Start OCR</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Tab button ───────────────────────────────────────────────────────────────

function TabBtn({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
        active
          ? "border-blue-600 text-blue-600"
          : "border-transparent text-slate-500 hover:text-slate-700"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

// ─── All Results ──────────────────────────────────────────────────────────────

function AllResults({ result }: { result: MultiOCRResponse }) {
  return (
    <Card className="border border-slate-200 shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-semibold text-slate-700">Detected Numbers</CardTitle>
          <Badge variant="secondary">{result.count} found</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {result.numbers.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-4">No numbers detected</p>
        ) : (
          result.numbers.map((num, i) => (
            <div key={i}>
              {i > 0 && <Separator className="mb-3" />}
              <div className="flex items-center justify-between">
                <span className="font-mono text-2xl font-bold text-slate-900">
                  {num.value.toLocaleString()}
                </span>
                <ConfidenceBadge value={num.confidence} />
              </div>
              <div className="mt-1.5 flex items-center gap-4 text-xs text-slate-400">
                <span>raw: &quot;{num.raw_text}&quot;</span>
                <span>bbox: {num.bbox.x},{num.bbox.y} {num.bbox.width}×{num.bbox.height}</span>
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100">
                <div
                  className={`h-1.5 rounded-full transition-all ${
                    num.confidence >= 0.85 ? "bg-green-500" : num.confidence >= 0.6 ? "bg-amber-400" : "bg-red-400"
                  }`}
                  style={{ width: `${Math.round(num.confidence * 100)}%` }}
                />
              </div>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

// ─── Single Result ────────────────────────────────────────────────────────────

function SingleResult({ result }: { result: OCRResponse }) {
  return (
    <Card className="border border-slate-200 shadow-sm">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm font-semibold text-slate-700">OCR Result</CardTitle>
          {result.success ? (
            <Badge className="bg-green-100 text-green-700 hover:bg-green-100">
              <CheckCircle className="h-3 w-3 mr-1" /> Success
            </Badge>
          ) : (
            <Badge variant="destructive">
              <XCircle className="h-3 w-3 mr-1" /> Failed
            </Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="text-center py-3">
          <p className="text-5xl font-bold font-mono tracking-tight text-slate-900">
            {result.value != null ? result.value.toLocaleString() : "—"}
          </p>
        </div>
        <div className="rounded-lg bg-slate-50 border border-slate-100 divide-y divide-slate-100">
          <ReadingRow label="Raw text" value={`"${result.raw_text}"`} />
          <ReadingRow label="Confidence" value={`${Math.round(result.confidence * 100)}%`} />
          {result.error && <ReadingRow label="Error" value={result.error} warn />}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Shared helpers ───────────────────────────────────────────────────────────

function ReadingRow({
  label,
  value,
  warn,
  ok,
}: {
  label: string;
  value: string;
  warn?: boolean;
  ok?: boolean;
}) {
  return (
    <div className="flex items-center justify-between px-3 py-2">
      <span className="text-xs text-slate-500">{label}</span>
      <span
        className={`text-xs font-medium ${
          warn ? "text-red-500" : ok ? "text-green-600" : "text-slate-700"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function ConfidenceBadge({ value }: { value: number }) {
  const pct = Math.round(value * 100);
  const color =
    value >= 0.85 ? "bg-green-100 text-green-700" : value >= 0.6 ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-600";
  return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${color}`}>{pct}%</span>;
}

function EmptyResults() {
  return (
    <div className="flex flex-col items-center justify-center h-full min-h-[200px] rounded-xl border border-dashed border-slate-200 text-center px-4">
      <Hash className="h-8 w-8 text-slate-300 mb-2" />
      <p className="text-sm text-slate-400">Upload an image and click Run OCR</p>
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <Card className="border border-slate-200">
      <CardHeader><Skeleton className="h-4 w-32" /></CardHeader>
      <CardContent className="space-y-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </CardContent>
    </Card>
  );
}
