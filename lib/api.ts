import { http, API_BASE } from "./axios";

// ─── Thin helpers — unwrap axios response to the payload ──────────────────────
const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, data?: unknown, params?: object): Promise<T> =>
  (await http.post<T>(url, data, { params })).data;
const put = async <T>(url: string, data?: unknown): Promise<T> =>
  (await http.put<T>(url, data)).data;
const del = async <T>(url: string): Promise<T> =>
  (await http.delete<T>(url)).data;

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
  ocr_running?: boolean;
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

// ─── OCR / Camera API ─────────────────────────────────────────────────────────

export const api = {
  // Cameras
  listCameras: () => get<CameraStatus[]>("/ocr/cameras"),

  getCameraStatus: (cameraId: string) =>
    get<CameraStatus>(`/ocr/cameras/${cameraId}/status`),

  registerCamera: (data: RegisterCameraRequest) =>
    post<{ message: string; camera_id: string }>("/ocr/cameras/register", data),

  deleteCamera: (cameraId: string) =>
    del<{ message: string }>(`/ocr/cameras/${cameraId}`),

  stopOCR: (cameraId: string) =>
    post<{ message: string }>(`/ocr/cameras/${cameraId}/stop-ocr`),

  startOCR: (cameraId: string) =>
    post<{ message: string }>(`/ocr/cameras/${cameraId}/start-ocr`),

  updateRoi: (cameraId: string, roi: ROIConfig) =>
    put<{ message: string; camera_id: string }>(`/ocr/cameras/${cameraId}/roi`, roi),

  updateJobcardRoi: (cameraId: string, roi: ROIConfig) =>
    put<{ message: string; camera_id: string }>(`/ocr/cameras/${cameraId}/jobcard-roi`, roi),

  clearJobcardRoi: (cameraId: string) =>
    del<{ message: string }>(`/ocr/cameras/${cameraId}/jobcard-roi`),

  // Live reading (use this for dashboard polling)
  getLatest: (cameraId: string) => get<LatestReading>(`/ocr/latest/${cameraId}`),

  // Image upload tests
  readImage: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return post<OCRResponse>("/ocr/read-image", form);
  },

  readImageAll: (
    file: File,
    params?: { min_confidence?: number; min_height?: number; max_digits?: number }
  ) => {
    const form = new FormData();
    form.append("file", file);
    return post<MultiOCRResponse>("/ocr/read-image-all", form, params);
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
    get<DowntimeStatus>(`/downtime/status/${cameraId}`),

  getEvents: (cameraId?: string) =>
    get<DowntimeEvent[]>("/downtime/events", cameraId ? { camera_id: cameraId } : undefined),

  setReason: (eventId: number, reason: DowntimeReason, note = "") =>
    put<DowntimeEvent>(`/downtime/events/${eventId}/reason`, { reason, note }),

  updateTimes: (eventId: number, started_at?: string, ended_at?: string) =>
    put<DowntimeEvent>(`/downtime/events/${eventId}/times`, { started_at, ended_at }),

  setThreshold: (cameraId: string, seconds: number) =>
    put<{ message: string }>(`/downtime/threshold/${cameraId}`, { seconds }),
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
    get<JobSession | null>(`/jobs/current/${cameraId}`),

  getSessions: (cameraId?: string, limit = 100) =>
    get<JobSession[]>("/jobs/sessions", { ...(cameraId ? { camera_id: cameraId } : {}), limit }),

  startJob: (cameraId: string) =>
    post<JobSession>(`/jobs/start/${cameraId}`),

  endCurrent: (cameraId: string) =>
    post<{ message: string }>(`/jobs/end/${cameraId}`),
};

// ─── Machine Master Types ─────────────────────────────────────────────────────

export interface Machine {
  id: number;
  machine_id: string;
  source: string;
  display_type: "lcd" | "led";
  max_rate_per_second: number | null;
  idle_threshold_s: number;
  enabled: boolean;
  counter_roi: ROIConfig | null;
  jobcard_roi: ROIConfig | null;
  // live engine status
  connected: boolean;
  has_frame: boolean;
  ocr_running: boolean;
}

export interface MachineConfig {
  machine_id: string;
  source: string;
  display_type?: "lcd" | "led";
  max_rate_per_second?: number | null;
  idle_threshold_s?: number;
  enabled?: boolean;
  counter_roi?: ROIConfig | null;
  jobcard_roi?: ROIConfig | null;
}

export type MachineUpdate = Partial<Omit<MachineConfig, "machine_id">>;

export const machineApi = {
  list: () => get<Machine[]>("/machines"),

  get: (machineId: string) => get<Machine>(`/machines/${machineId}`),

  create: (data: MachineConfig) => post<Machine>("/machines", data),

  update: (machineId: string, patch: MachineUpdate) =>
    put<Machine>(`/machines/${machineId}`, patch),

  remove: (machineId: string) =>
    del<{ message: string }>(`/machines/${machineId}`),
};
