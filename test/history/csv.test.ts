import { describe, expect, it } from "vitest";
import { exportCsv, readSessionsCsv } from "../../src/history/csv-export";
import { CSV_LIMIT_CHARS, CSV_LIMIT_ROWS } from "../../src/history/csv";
import { type CsvReading, readCsvPlan } from "../../src/history/csv-plan";
import { exportHistory } from "../../src/history/export";
import { readExport } from "../../src/history/import";
import type { ImportPlan } from "../../src/history/plan";
import { HistoryStore } from "../../src/history/store";
import { memoryKeyValue } from "../../src/platform";
import type { Session } from "../../src/sessions/sessions";
import { DAY, HOUR, MINUTE } from "../../src/shared/time";
import { replay, SEEDS, stream, T0 } from "../helpers";

const HERE = "e".repeat(32);
const THERE = "d".repeat(32);
const ACCOUNT = "a".repeat(32);

const full: Session = {
  id: "910001@1",
  appId: 910001,
  name: 'Starfall "Tactics", II',
  account: ACCOUNT,
  start: T0 - 9 * HOUR,
  end: T0 - 7 * HOUR,
  activeMs: 90 * MINUTE,
  idleMs: 30 * MINUTE,
  uncertainMs: 12 * MINUTE,
  interruptions: 3,
  restarts: 1,
  resumed: true,
  endReason: "suspend",
  flags: { suspendUncertain: true, clockAdjusted: true },
  battery: { state: "charge", from: 60, to: 80, used: 14, usedMs: 40 * MINUTE, unplugged: true },
  firstSeq: 1,
  lastSeq: 2,
  originSeq: 1,
};
const bare: Session = {
  ...full,
  id: `${THERE}/910002@4`,
  device: THERE,
  origin: "notebook",
  appId: 910002,
  name: undefined,
  account: undefined,
  start: T0 - 4 * HOUR,
  end: T0 - 3 * HOUR,
  activeMs: HOUR,
  idleMs: 0,
  uncertainMs: 0,
  interruptions: 0,
  restarts: 0,
  resumed: false,
  endReason: "stop",
  flags: {},
  battery: undefined,
};

async function inputOf(sessions: readonly Session[], more = {}) {
  const kv = memoryKeyValue({
    meta: { schema: 2, nextSeq: 9, run: 0, overflow: 0, device: HERE },
    sessions,
    ...more,
  });
  const store = await HistoryStore.open(kv);
  return { view: store.view(T0), now: T0, tzOffsetMin: 0 };
}

const kept = () =>
  inputOf([full, bare], {
    corrections: [{ sessionId: full.id, activeMs: 70 * MINUTE, at: T0 - HOUR }],
    daily: [
      {
        appId: 910001,
        day: Math.floor(T0 / DAY) - 40,
        device: HERE,
        name: "Starfall Tactics",
        start: T0 - 40 * DAY,
        end: T0 - 40 * DAY + 5 * HOUR,
        sessions: 3,
        activeMs: 4 * HOUR,
        longestMs: 3 * HOUR,
        continued: 2,
        corrected: 1,
      },
    ],
  });

const table = (csv: string) =>
  csv
    .trimEnd()
    .split("\r\n")
    .map((line) => line.split(","));

describe("the sessions as csv", () => {
  it("has a fixed header and one row for each closed session", async () => {
    const [header, , other] = exportCsv(await kept(), "sessions")
      .trimEnd()
      .split("\r\n");
    expect(header).toBe(
      "id,app_id,name,account,device,start,end,active_seconds,observed_seconds,idle_seconds," +
        "uncertain_seconds,source,corrected_at,interruptions,restarts,resumed,end_reason," +
        "start_uncertain,end_uncertain,sleep_uncertain,capped,clock_adjusted,battery_state," +
        "battery_from,battery_to,battery_used,battery_used_seconds,battery_unplugged,origin,play",
    );
    expect(other).toBe(
      `${THERE}/910002@4,910002,,,${THERE},2026-10-15T08:00:00.000Z,2026-10-15T09:00:00.000Z,` +
        "3600,3600,,,observed,,,,,,,,,,,,,,,,,notebook,",
    );
  });

  it("reads back the same sessions as the history file", async () => {
    const input = await kept();
    const file = readExport(exportHistory(input));
    expect(file?.sessions).toHaveLength(2);
    expect(readSessionsCsv(exportCsv(input, "sessions"))).toEqual({
      sessions: file?.sessions,
      daily: [],
      malformed: 0,
    });
  });

  it.each(SEEDS.slice(0, 20))("seed %i: reads back a random history's sessions", async (seed) => {
    const { events } = stream(seed, false, 100);
    const store = await HistoryStore.open(memoryKeyValue());
    await replay(store, events);
    const now = (events.at(-1)?.at ?? 0) + HOUR;
    const input = { view: store.view(now), now, tzOffsetMin: 0 };
    expect(readSessionsCsv(exportCsv(input, "sessions"))).toMatchObject({
      sessions: readExport(exportHistory(input))?.sessions,
    });
  });

  const HOSTILE = [
    "=HYPERLINK(1)",
    "+1",
    "-1",
    "@sum",
    "\tTab",
    "\rReturn",
    "\n=1",
    "'=quoted",
    "'plain",
    'say "hi"',
    "two\nlines",
    "semi;colon",
    "a;=1+1;b",
    "a;'=1+1",
    'a;"=1+1;b"',
    "a\t=1+1\tb",
    "a\n=1+1",
    "a\r\n\t@x",
    ";;=1",
    "a,-b",
    "'\"'=x",
    "a; =1+1",
    " =1",
  ];

  /** The cells of a reader that splits on `separator`, with quotes only where a cell starts. */
  const cellsOf = (text: string, separator: string) =>
    text
      .split(new RegExp(`[${separator}\\r\\n]`))
      .map((cell) => cell.replace(/^"+/, (quotes) => (quotes.length % 2 ? quotes.slice(1) : "")));

  it.each(HOSTILE)("keeps the name %j, and no cell starts a formula", async (name) => {
    const input = await inputOf([{ ...full, name }]);
    const csv = exportCsv(input, "sessions");
    expect(readSessionsCsv(csv)).toMatchObject({ sessions: [{ session: { name } }] });
    for (const text of [csv, exportCsv(input, "games"), exportCsv(input, "days")])
      for (const separator of [",", ";", "\t"])
        expect(cellsOf(text, separator).filter((cell) => /^[=+\-@]/.test(cell))).toEqual([]);
  });

  it("reads a copy a spreadsheet saved with another separator, order and blank lines", async () => {
    const [header, first] = table(exportCsv(await inputOf([bare]), "sessions"));
    const turned = [header, first].map((row) => [...(row ?? [])].reverse().join(";"));
    const file = readSessionsCsv(`﻿${turned[0]}\n\n${turned[1]}\n;;;\n`);
    expect(file).toMatchObject({ malformed: 0, sessions: [{ session: { origin: "notebook" } }] });
  });

  it("skips and counts a row that does not check", async () => {
    const csv = exportCsv(await inputOf([full, bare]), "sessions");
    const file = readSessionsCsv(
      csv.replace(",3600,3600,", ",1 h,3600,").replace(",true,", ",maybe,"),
    );
    expect(file).toEqual({ sessions: [], daily: [], malformed: 2 });
  });

  it("is refused without its columns or over the limit", () => {
    expect(readSessionsCsv("id,name\n1,2")).toBeNull();
    expect(readSessionsCsv("")).toBeNull();
    const header = "id,app_id,start,end,active_seconds,observed_seconds,source\n";
    expect(readSessionsCsv(header + " ".repeat(CSV_LIMIT_CHARS))).toBe("too-large");
    expect(readSessionsCsv(header + "x\n".repeat(CSV_LIMIT_ROWS))).toMatchObject({
      malformed: CSV_LIMIT_ROWS,
    });
    expect(readSessionsCsv(header + "x\n".repeat(CSV_LIMIT_ROWS + 1))).toBe("too-many");
    for (const other of ["id\n".repeat(CSV_LIMIT_ROWS + 2), " ".repeat(CSV_LIMIT_CHARS + 1)])
      expect(readSessionsCsv(other)).toBeNull();
    expect(planOf("id\n".repeat(CSV_LIMIT_ROWS + 2))).toBe("too-many");
  });
});

describe("the totals as csv", () => {
  it("tells each game, its folded days included", async () => {
    expect(table(exportCsv(await kept(), "games"))).toEqual([
      [
        "app_id",
        "name",
        "sessions",
        "active_seconds",
        "days",
        "corrected_sessions",
        "first_start",
        "last_end",
      ],
      [
        "910001",
        '"Starfall ""Tactics""',
        ' II"',
        "4",
        "18600",
        "2",
        "2",
        "2026-09-05T12:00:00.000Z",
        "2026-10-15T05:00:00.000Z",
      ],
      ["910002", "", "1", "3600", "1", "0", "2026-10-15T08:00:00.000Z", "2026-10-15T09:00:00.000Z"],
    ]);
  });

  it("tells each game's local days", async () => {
    const [, first, second] = table(exportCsv(await kept(), "days"));
    expect(first?.slice(0, 11)).toEqual([
      "2026-09-05",
      "910001",
      "Starfall Tactics",
      "",
      HERE,
      "",
      "3",
      "14400",
      "10800",
      "2",
      "1",
    ]);
    expect(second?.[0]).toBe("2026-10-15");
    const evening = { ...bare, start: T0 - 11 * HOUR, end: T0 - 10 * HOUR };
    const west = { ...(await inputOf([evening])), tzOffsetMin: 180 };
    expect(table(exportCsv(west, "days"))[1]?.[0]).toBe("2026-10-14");
  });

  it("tells each device, this one marked", async () => {
    const rows = table(exportCsv(await kept(), "devices"));
    expect(rows[0]?.slice(0, 6)).toEqual([
      "device",
      "this_device",
      "origin",
      "games",
      "sessions",
      "active_seconds",
    ]);
    expect(rows.slice(1).map((row) => row.slice(0, 6))).toEqual([
      [HERE, "true", "", "1", "4", "18600"],
      [THERE, "", "notebook", "1", "1", "3600"],
    ]);
  });
});

const notes: CsvReading = {
  origin: "my-notes",
  columns: { start: "Started", duration: "Time", name: "Game", appId: "App", id: "Id" },
  durationUnit: "minutes",
};

const planOf = (csv: string, reading: Partial<CsvReading> = {}) =>
  readCsvPlan(csv, { ...notes, ...reading }) as ImportPlan;

describe("another table of sessions", () => {
  it.each([",", ";", "\t"])("is read by the columns named, separated by %j", (separator) => {
    const lines = [
      ["Id", "Game", "App", "Started", "Time", "Mood"],
      ["7", `"Moss${separator} ""Valley""\nII"`, "910002", "2026-10-15T08:00:00Z", "90", "good"],
      ["", "Lantern Road", "", "2026-10-15 09:00:30.5-03:00", "1.5", ""],
    ].map((row) => row.join(separator));
    expect(planOf(`﻿${lines.join("\n")}`)).toEqual({
      origin: "my-notes",
      sessions: [
        {
          id: "7",
          appId: 910002,
          name: `Moss${separator} "Valley"\nII`,
          start: Date.UTC(2026, 9, 15, 8),
          end: Date.UTC(2026, 9, 15, 9, 30),
          activeMs: 90 * MINUTE,
        },
        {
          appId: null,
          name: "Lantern Road",
          start: Date.UTC(2026, 9, 15, 12, 0, 30, 500),
          end: Date.UTC(2026, 9, 15, 12, 2, 0, 500),
          activeMs: 90_000,
        },
      ],
      days: [],
      totals: [],
      leftOut: [{ reason: "malformed", count: 0 }],
    });
  });

  it("asks for the unit, the columns and the time zone rather than guess them", () => {
    const csv = "Id,Game,App,Started,Time\n1,Moss,,2026-10-15 08:00,30";
    expect(planOf(csv, { durationUnit: undefined })).toBe("unit-needed");
    expect(planOf(csv)).toBe("time-zone-needed");
    expect(planOf(csv, { timeZone: "Nowhere/Land" })).toBe("bad-time-zone");
    expect(planOf(csv, { columns: { ...notes.columns, end: "Ended" } })).toBe("missing-column");
    expect(planOf(csv, { columns: { start: "Started", name: "Game" } })).toBe("missing-column");
    expect(planOf(csv, { columns: { start: "Started", end: "Time" } })).toBe("missing-column");
    expect(planOf(" ".repeat(CSV_LIMIT_CHARS + 1))).toBe("too-large");
  });

  it.each([
    ["2026-07-01T12:00", Date.UTC(2026, 6, 1, 16)],
    ["2026-01-10T12:00", Date.UTC(2026, 0, 10, 17)],
    // Twice on the clock: the first of the two. Never on it: as the clock before the jump.
    ["2026-11-01T01:30", Date.UTC(2026, 10, 1, 5, 30)],
    ["2026-03-08T02:30", Date.UTC(2026, 2, 8, 7, 30)],
  ])("places %s in its time zone", (written, instant) => {
    const csv = `Game,Started,Time\nMoss,${written},30`;
    const columns = { start: "Started", duration: "Time", name: "Game" };
    const { sessions } = planOf(csv, { columns, timeZone: "America/New_York" });
    expect(sessions[0]?.start).toBe(instant);
  });

  it("takes the time from start to end, and counts since the epoch when told", () => {
    const columns = { start: "From", end: "To", appId: "App" };
    const csv = `App,From,To\n5,${T0 / 1000 - 3600},${T0 / 1000}`;
    expect(planOf(csv, { columns, instants: "seconds", account: ACCOUNT }).sessions).toEqual([
      { appId: 5, account: ACCOUNT, start: T0 - HOUR, end: T0, activeMs: HOUR },
    ]);
  });

  it("counts and skips the rows that do not read", () => {
    const rows = [
      "a,Moss,1,2026-02-30T08:00Z,30",
      "h,Moss,1,2026-10-15T08:00+99:99,30",
      "b,Moss,1,15/10/2026 08:00,30",
      'c,Moss,1,2026-10-15T08:00Z,"1,5"',
      "d,Moss,1,2026-10-15T08:00Z,",
      "e,Moss,one,2026-10-15T08:00Z,30",
      "f,Moss",
      'g,"Moss"y,1,2026-10-15T08:00Z,30',
    ];
    const { sessions, leftOut } = planOf(`Id,Game,App,Started,Time\n${rows.join("\n")}`);
    expect(sessions).toMatchObject([{ id: "g", name: '"Moss"y' }]);
    expect(leftOut).toEqual([{ reason: "malformed", count: 7 }]);
  });

  it("goes into a history once, and its games with no id wait to be linked", async () => {
    const csv = [
      "Id,Game,App,Started,Time",
      "1,Moss Valley,910002,2026-10-14T08:00:00Z,30",
      "2,Moss Valley,,2026-10-14T18:00:00Z,30",
    ].join("\n");
    const store = await HistoryStore.open(memoryKeyValue());
    expect(store.previewPlan(planOf(csv), T0)).toMatchObject({
      sessions: { added: 1 },
      unlinked: [{ name: "Moss Valley", entries: 1, activeMs: 30 * MINUTE }],
    });
    expect(await store.mergePlan(planOf(csv), T0)).toMatchObject({ sessions: 1 });
    expect(await store.mergePlan(planOf(csv), T0)).toMatchObject({ sessions: 0 });
  });
});
