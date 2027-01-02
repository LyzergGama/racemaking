"use client";

import { Compass } from "lucide-react";
import type { MapCamera } from "@/components/AppShellState";

type MapWorldHudProps = {
  /** Strictly visual camera viewport (never triggers discovery or GPS). */
  camera: MapCamera | null;
  /** Number of discovered sessions in the current 100 km radius, or null when not loaded. */
  sessionCount: number | null;
  /** Whether a discovery origin is currently active. */
  originActive: boolean;
};

function formatCoord(value: number, pos: string, neg: string): string {
  const hemi = value >= 0 ? pos : neg;
  return `${Math.abs(value).toFixed(3)}°${hemi}`;
}

/**
 * Compact open-world motorsport HUD overlay for /map:
 * displays a north-locked compass rose, live camera sector coordinates, zoom telemetry,
 * and active radar session count without obstructing map controls or attribution.
 */
export function MapWorldHud({ camera, sessionCount, originActive }: MapWorldHudProps) {
  const lat = camera ? camera.center[1] : -2.5;
  const lng = camera ? camera.center[0] : 118.0;
  const zoom = camera ? camera.zoom : 4.5;

  return (
    <div
      data-testid="map-world-hud"
      aria-hidden="true"
      style={{ bottom: "calc(2.5rem + var(--map-bottom-inset, 0px))" }}
      className="pointer-events-none absolute left-3 z-10 hidden items-stretch border border-line bg-obsidian/88 shadow-lg backdrop-blur-md sm:flex"
    >
      {/* Compact North Compass Module */}
      <div className="flex flex-col items-center justify-center border-r border-line bg-graphite/90 px-2.5 py-1.5">
        <span className="font-mono text-[8px] font-semibold leading-none tracking-widest text-signal">N</span>
        <Compass size={16} className="my-0.5 text-bone" />
        <span className="font-mono text-[9px] leading-none tabular-nums text-ash">000°</span>
      </div>

      {/* Live Sector Telemetry */}
      <div className="flex flex-col justify-center gap-0.5 px-2.5 py-1.5 font-mono text-[10px] leading-tight">
        <div className="flex items-center gap-2">
          <span className="text-ash">SEC</span>
          <span className="tabular-nums text-bone">
            {formatCoord(lat, "N", "S")} {formatCoord(lng, "E", "W")}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 text-[9px] uppercase tracking-wider">
          <span className="tabular-nums text-ash">Z{zoom.toFixed(1)}</span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={originActive ? "rm-status-pulse h-1.5 w-1.5 bg-acid" : "h-1.5 w-1.5 bg-ash/60"}
            />
            <span className={originActive ? "text-acid" : "text-ash"}>
              {sessionCount !== null ? `${String(sessionCount).padStart(2, "0")} RADAR` : "STANDBY"}
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
