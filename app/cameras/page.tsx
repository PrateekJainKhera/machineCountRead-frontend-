"use client";

import { useEffect, useState, useCallback } from "react";
import { api, CameraStatus, RegisterCameraRequest } from "@/lib/api";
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
import {
  Camera,
  Plus,
  Trash2,
  Wifi,
  WifiOff,
  RefreshCw,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { toast } from "sonner";

const emptyForm: RegisterCameraRequest = {
  camera_id: "",
  source: "",
};

export default function CamerasPage() {
  const [cameras, setCameras] = useState<CameraStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<RegisterCameraRequest>(emptyForm);
  const [roiEnabled, setRoiEnabled] = useState(false);
  const [roi, setRoi] = useState({ x: 0, y: 0, width: 200, height: 80 });
  const [registering, setRegistering] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchCameras = useCallback(async () => {
    try {
      const list = await api.listCameras();
      setCameras(list);
    } catch {
      toast.error("Cannot reach backend.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCameras();
  }, [fetchCameras]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.camera_id.trim() || !form.source.trim()) {
      toast.error("Camera ID and source are required.");
      return;
    }
    setRegistering(true);
    try {
      await api.registerCamera({
        ...form,
        roi: roiEnabled ? roi : undefined,
      });
      toast.success(`Camera "${form.camera_id}" registered.`);
      setForm(emptyForm);
      setRoiEnabled(false);
      fetchCameras();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Registration failed.");
    } finally {
      setRegistering(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteCamera(deleteTarget);
      toast.success(`Camera "${deleteTarget}" removed.`);
      setCameras((prev) => prev.filter((c) => c.camera_id !== deleteTarget));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-3xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Cameras</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Register and manage camera sources
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={fetchCameras}>
          <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
          Refresh
        </Button>
      </div>

      {/* Register form */}
      <Card className="border border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold text-slate-700 flex items-center gap-2">
            <Plus className="h-4 w-4 text-blue-600" />
            Register New Camera
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRegister} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="camera_id" className="text-xs font-medium">
                  Camera ID
                </Label>
                <Input
                  id="camera_id"
                  placeholder="e.g. machine_a_display"
                  value={form.camera_id}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, camera_id: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="source" className="text-xs font-medium">
                  Source
                </Label>
                <Input
                  id="source"
                  placeholder="rtsp://192.168.1.100/stream or 0"
                  value={form.source}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, source: e.target.value }))
                  }
                />
              </div>
            </div>

            {/* ROI toggle */}
            <div>
              <button
                type="button"
                onClick={() => setRoiEnabled((v) => !v)}
                className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-700 transition-colors"
              >
                {roiEnabled ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                Region of Interest (ROI) — optional
              </button>

              {roiEnabled && (
                <div className="mt-3 grid grid-cols-4 gap-3">
                  {(["x", "y", "width", "height"] as const).map((k) => (
                    <div key={k} className="space-y-1.5">
                      <Label className="text-xs font-medium capitalize">
                        {k}
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        value={roi[k]}
                        onChange={(e) =>
                          setRoi((r) => ({
                            ...r,
                            [k]: parseInt(e.target.value) || 0,
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Button type="submit" disabled={registering} className="w-full sm:w-auto">
              {registering ? (
                <span className="flex items-center gap-2">
                  <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  Registering...
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <Camera className="h-3.5 w-3.5" />
                  Register Camera
                </span>
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Camera list */}
      <Card className="border border-slate-200 shadow-sm">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold text-slate-700">
              Registered Cameras
            </CardTitle>
            <Badge variant="secondary">{cameras.length}</Badge>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-3">
              {[1, 2].map((i) => (
                <Skeleton key={i} className="h-16 w-full rounded-lg" />
              ))}
            </div>
          ) : cameras.length === 0 ? (
            <div className="flex flex-col items-center py-8 text-center">
              <Camera className="h-8 w-8 text-slate-300 mb-2" />
              <p className="text-sm text-slate-400">No cameras registered yet</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {cameras.map((cam, i) => (
                <div
                  key={cam.camera_id}
                  className={`flex items-start justify-between py-3 ${
                    i === 0 ? "" : ""
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`mt-0.5 h-2 w-2 rounded-full flex-shrink-0 ${
                        cam.connected ? "bg-green-500" : "bg-red-400"
                      }`}
                    />
                    <div>
                      <p className="text-sm font-semibold text-slate-800">
                        {cam.camera_id}
                      </p>
                      <p className="text-xs text-slate-400 mt-0.5 font-mono">
                        {cam.source}
                      </p>
                      <div className="flex items-center gap-2 mt-1.5">
                        <Badge
                          variant={cam.connected ? "default" : "destructive"}
                          className="text-xs h-5"
                        >
                          {cam.connected ? (
                            <Wifi className="h-2.5 w-2.5 mr-1" />
                          ) : (
                            <WifiOff className="h-2.5 w-2.5 mr-1" />
                          )}
                          {cam.connected ? "Connected" : "Offline"}
                        </Badge>
                        {cam.has_frame && (
                          <Badge variant="secondary" className="text-xs h-5">
                            Has frame
                          </Badge>
                        )}
                        {cam.roi && (
                          <Badge variant="outline" className="text-xs h-5">
                            ROI set
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-slate-400 hover:text-red-500 hover:bg-red-50 h-8 w-8"
                    onClick={() => setDeleteTarget(cam.camera_id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Source hints */}
      <Card className="border border-slate-100 bg-slate-50">
        <CardContent className="pt-4 pb-4">
          <p className="text-xs font-semibold text-slate-600 mb-2">
            Source examples
          </p>
          <div className="space-y-1 text-xs text-slate-500 font-mono">
            <p>rtsp://192.168.1.100:554/stream — IP camera</p>
            <p>0 — Webcam (first device)</p>
            <p>C:/videos/machine.mp4 — Video file</p>
          </div>
        </CardContent>
      </Card>

      {/* Delete confirmation dialog */}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Camera</DialogTitle>
            <DialogDescription>
              Are you sure you want to remove{" "}
              <span className="font-semibold text-slate-800">
                {deleteTarget}
              </span>
              ? This will stop the camera stream.
            </DialogDescription>
          </DialogHeader>
          <Separator />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleting}
            >
              {deleting ? "Removing..." : "Remove"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
