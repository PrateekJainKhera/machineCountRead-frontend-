const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ValidationInfo {
  is_valid: boolean;
  confidence_ok: boolean;
  rate_ok: boolean;
  direction_ok: boolean;
  reason: string;
}

export interface OCRResponse {
  success: boolean;
  camera_id: string;
  value: number | null;
  raw_text: string;
  confidence: number;
  timestamp: string;
  error?: string;
  validation?: ValidationInfo;
}

export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DetectedNumber {
  value: number;
  raw_text: string;
  confidence: number;
  bbox: BBox;
}

export interface MultiOCRResponse {
  camera_id: string;
  count: number;
  numbers: DetectedNumber[];
  timestamp: string;
}

export interface JobCardInfo {
  value: string | null;
  confidence: number;
  source: "qr" | "ocr" | "none";
  present: boolean;
  since: string | null;
  last_seen: string | null;
}

export interface LatestReading {
  camera_id: string;
  value: number | null;
  confidence: number;
  raw_text: string;
  rate_per_second: number | null;
  polled_at: string | null;
  stale_seconds: number | null;
  validation?: ValidationInfo;
  job_card?: JobCardInfo | null;
}

export interface ROIConfig {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CameraStatus {
  camera_id: string;
  source: string;
  connected: boolean;
  has_frame: boolean;
  roi?: ROIConfig;
}

export interface RegisterCameraRequest {
  camera_id: string;
  source: string;
  machine_id?: string;
  roi?: ROIConfig;
  loop?: boolean;
  jobcard_roi?: ROIConfig;
  display_type?: "lcd" | "led";
  max_rate_per_second?: number;
}

// ─── HTTP helper ──────────────────────────────────────────────────────────────

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${url}`, options);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || "Request failed");
  }
  return res.json();
}

// ─── API ──────────────────────────────────────────────────────────────────────

export const api = {
  // Cameras
  listCameras: () => request<CameraStatus[]>("/ocr/cameras"),

  getCameraStatus: (cameraId: string) =>
    request<CameraStatus>(`/ocr/cameras/${cameraId}/status`),

  registerCamera: (data: RegisterCameraRequest) =>
    request<{ message: string; camera_id: string }>("/ocr/cameras/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }),

  deleteCamera: (cameraId: string) =>
    request<{ message: string }>(`/ocr/cameras/${cameraId}`, {
      method: "DELETE",
    }),

  stopOCR: (cameraId: string) =>
    request<{ message: string }>(`/ocr/cameras/${cameraId}/stop-ocr`, {
      method: "POST",
    }),

  updateRoi: (cameraId: string, roi: ROIConfig) =>
    request<{ message: string; camera_id: string }>(`/ocr/cameras/${cameraId}/roi`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(roi),
    }),

  updateJobcardRoi: (cameraId: string, roi: ROIConfig) =>
    request<{ message: string; camera_id: string }>(`/ocr/cameras/${cameraId}/jobcard-roi`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(roi),
    }),

  clearJobcardRoi: (cameraId: string) =>
    request<{ message: string }>(`/ocr/cameras/${cameraId}/jobcard-roi`, {
      method: "DELETE",
    }),

  // Live reading (use this for dashboard polling)
  getLatest: (cameraId: string) =>
    request<LatestReading>(`/ocr/latest/${cameraId}`),

  // Image upload tests
  readImage: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<OCRResponse>("/ocr/read-image", {
      method: "POST",
      body: form,
    });
  },

  readImageAll: (
    file: File,
    params?: {
      min_confidence?: number;
      min_height?: number;
      max_digits?: number;
    }
  ) => {
    const form = new FormData();
    form.append("file", file);
    const qs = new URLSearchParams();
    if (params?.min_confidence != null)
      qs.set("min_confidence", String(params.min_confidence));
    if (params?.min_height != null)
      qs.set("min_height", String(params.min_height));
    if (params?.max_digits != null)
      qs.set("max_digits", String(params.max_digits));
    const query = qs.toString() ? `?${qs}` : "";
    return request<MultiOCRResponse>(`/ocr/read-image-all${query}`, {
      method: "POST",
      body: form,
    });
  },

  getDebugUrl: (cameraId: string) => `${API_BASE}/ocr/debug/${cameraId}`,
  getStreamUrl: (cameraId: string) => `${API_BASE}/ocr/stream/${cameraId}`,
  getSnapshotUrl: (cameraId: string) => `${API_BASE}/ocr/snapshot/${cameraId}`,
};

// ─── Downtime Types ───────────────────────────────────────────────────────────

export type DowntimeReason =
  | "makeready" | "changeover" | "tea_break" | "lunch_break"
  | "maintenance" | "breakdown" | "idle" | "planned_stop" | "other";

export interface DowntimeEvent {
  event_id: number;
  camera_id: string;
  machine_id: string;
  started_at: string;
  ended_at: string | null;
  duration_s: number | null;
  status: "active" | "resolved";
  reason: DowntimeReason | null;
  note: string;
  job_card: string | null;
  counter_value: number | null;
  time_source: "auto" | "manual";
}

export interface DowntimeStatus {
  camera_id: string;
  idle: boolean;
  idle_seconds: number;
  threshold_s: number;
  active_event: DowntimeEvent | null;
}

// ─── Downtime API ─────────────────────────────────────────────────────────────

export const downtimeApi = {
  getStatus: (cameraId: string) =>
    request<DowntimeStatus>(`/downtime/status/${cameraId}`),

  getEvents: (cameraId?: string) =>
    request<DowntimeEvent[]>(`/downtime/events${cameraId ? `?camera_id=${cameraId}` : ""}`),

  setReason: (eventId: number, reason: DowntimeReason, note = "") =>
    request<DowntimeEvent>(`/downtime/events/${eventId}/reason`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason, note }),
    }),

  updateTimes: (eventId: number, started_at?: string, ended_at?: string) =>
    request<DowntimeEvent>(`/downtime/events/${eventId}/times`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ started_at, ended_at }),
    }),

  setThreshold: (cameraId: string, seconds: number) =>
    request<{ message: string }>(`/downtime/threshold/${cameraId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seconds }),
    }),
};

// ─── Job Session Types ────────────────────────────────────────────────────────

export interface JobSession {
  id: number;
  machine_id: string;
  camera_id: string;
  job_card: string;
  started_at: string;
  ended_at: string | null;
  start_counter: number | null;
  end_counter: number | null;
  production: number | null;
  status: "active" | "completed";
}

export const jobApi = {
  getCurrent: (cameraId: string) =>
    request<JobSession | null>(`/jobs/current/${cameraId}`),

  getSessions: (cameraId?: string, limit = 100) =>
    request<JobSession[]>(`/jobs/sessions?${cameraId ? `camera_id=${cameraId}&` : ""}limit=${limit}`),

  endCurrent: (cameraId: string) =>
    request<{ message: string }>(`/jobs/end/${cameraId}`, { method: "POST" }),
};
