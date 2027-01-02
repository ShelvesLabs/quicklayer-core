// Restore points over the data library: the five newest automatic ones and every one the user
// made. Any of them can be removed.
import type { Data, SnapshotInfo, SnapshotKind } from "@shelveslabs/data";
import { HISTORY_DATASETS, PREFS_DATASET, SETTINGS_DATASET } from "../history/storage";

/** A saved copy of the history that can be brought back. */
export interface RestorePoint {
  /** Identifies the point for `useRestorePoint` and `removeRestorePoint`. */
  readonly id: string;
  /** When it was taken, in milliseconds since the epoch. */
  readonly createdAt: number;
  /** Its size in bytes. */
  readonly bytes: number;
  /** `user` for one made by hand, which only its removal takes; the others also rotate. */
  readonly made: "user" | "automatic";
}

const pointOf = (info: SnapshotInfo): RestorePoint => ({
  id: info.id,
  createdAt: info.createdAt,
  bytes: info.size,
  made: info.kind === "manual" ? "user" : "automatic",
});

/** The restore points, newest first; none when they cannot be read. */
export async function listPoints(data: Data): Promise<RestorePoint[]> {
  const listed = await data.snapshots.list();
  return listed.ok ? listed.value.map(pointOf) : [];
}

/** Takes a restore point; false when it could not be kept. */
export async function takePoint(data: Data, kind: SnapshotKind): Promise<boolean> {
  return (await data.snapshots.create(kind)).ok;
}

export async function removePoint(data: Data, id: string): Promise<boolean> {
  return (await data.snapshots.remove(id)).ok;
}

// The settings stay with the edition: a restore point brings back the history and the pause.
const RESTORED = [...HISTORY_DATASETS, PREFS_DATASET].map((dataset) => dataset.id);

/** What bringing a restore point back did. */
export type PointOutcome = "restored" | "unreadable" | "no-restore-point";

/** Brings back the first of the points that reads. A point of the history as it is now is saved
 *  first, and without one nothing changes, unless the user chose to go on without it. */
export async function restoreFirst(
  data: Data,
  ids: readonly string[],
  withoutRestorePoint = false,
): Promise<PointOutcome> {
  for (const id of ids) {
    const options = { datasets: RESTORED, mode: "replace", withoutRestorePoint } as const;
    const restored = await data.restore(id, options);
    if (restored.ok) return "restored";
    if (restored.code === "safety-failed") return "no-restore-point";
  }
  return "unreadable";
}

export interface PointSettings {
  readonly point: RestorePoint;
  readonly values: Readonly<Record<string, unknown>>;
}

const SETTINGS_ONLY = {
  datasets: [SETTINGS_DATASET.id],
  mode: "replace",
  withoutRestorePoint: true,
} as const;

export async function settingsInPoints(
  data: Data,
  taken: () => PointSettings["values"] | undefined,
): Promise<PointSettings | null> {
  for (const point of await listPoints(data)) {
    await data.restore(point.id, SETTINGS_ONLY);
    const values = taken();
    if (values) return { point, values };
  }
  return null;
}
