// Where a history comes from: QuickLayer's own file, and each program whose play this version
// reads, by the history it keeps on the device or by a file the user picks.
import { ShEmptyState, ShFocusable, ShNavRow, ShSection } from "@shelveslabs/ui";
import { type ReactNode, useEffect, useState } from "react";
import type { Engine, HistoryImporter, KeptPlay, PlayFilesPort } from "../index";
import { otherOptions } from "./account-choice";
import { whenLabel } from "./backup";
import { type HistoryFiles, listsFolders } from "./files";
import { joined, type Writing } from "./stats-text";

/** A history found on the device, and the account here it is of. */
export interface FoundPlay extends KeptPlay {
  readonly whose: string | null;
}

type Found = Readonly<Record<string, readonly FoundPlay[]>>;

const NOTHING: Found = {};

async function foundBy(port: PlayFilesPort, importer: HistoryImporter) {
  const kept = await port.find(importer);
  const found = kept.map(async (each) => ({ ...each, whose: await port.account(each.account) }));
  return [importer.origin, await Promise.all(found)] as const;
}

/** What the programs keep on this device, looked for once as the page opens. */
export function useFoundPlay(
  port: PlayFilesPort | undefined,
  importers: readonly HistoryImporter[],
): Found {
  const [found, setFound] = useState(NOTHING);
  useEffect(() => {
    let live = true;
    const withDatabase = port ? importers.filter((importer) => importer.database) : [];
    void Promise.all(withDatabase.map((importer) => foundBy(port as PlayFilesPort, importer)))
      .then((all) => live && setFound(Object.fromEntries(all)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [port, importers]);
  return found;
}

const TEXT = ".json";

/** The endings of the files the user can pick for a program: a database needs the edition's
 *  reader and a path, which a host's own picker does not give. */
export function endingsFor(
  { endings }: HistoryImporter,
  files: HistoryFiles | undefined,
  readsDatabases: boolean,
): readonly string[] {
  if (!files) return [];
  const all = readsDatabases && listsFolders(files);
  return all ? endings : endings.filter((ending) => ending === TEXT);
}

interface SourcesProps {
  readonly files?: HistoryFiles;
  readonly port?: PlayFilesPort;
  readonly importers: readonly HistoryImporter[];
  readonly found: Found;
  /** False once the device said it reads no database. */
  readonly readsDatabases: boolean;
  readonly engine: Pick<Engine, "state">;
  readonly writing: Writing;
  readonly onOwn: () => void;
  readonly onChoose: (importer: HistoryImporter, endings: readonly string[]) => void;
  readonly onKept: (importer: HistoryImporter, kept: KeptPlay) => void;
}

function sizeText(bytes: number, tag: string): string {
  const [unit, size] = bytes < 1e6 ? ["kilobyte", bytes / 1e3] : ["megabyte", bytes / 1e6];
  const format = { style: "unit", unit: String(unit), maximumFractionDigits: 1 } as const;
  return new Intl.NumberFormat(tag, format).format(Number(size));
}

/** Names the accounts of the histories found: this one, by the name each had here, or numbered. */
function useAccountNames({ engine, found, writing }: SourcesProps) {
  const { t } = writing;
  const { account, accountNames } = engine.state.get();
  const all = Object.values(found).flatMap((each) => each.map(({ whose }) => whose));
  const others = [...new Set(all)].filter((id) => id !== null && id !== account) as string[];
  const names = new Map(
    otherOptions(others, accountNames, t).map(({ value, label }) => [value, String(label)]),
  );
  return (whose: string | null) => {
    if (whose === null) return t("stats.account.other");
    return names.get(whose) ?? t("stats.account.this");
  };
}

interface ProgramProps extends SourcesProps {
  readonly importer: HistoryImporter;
  readonly nameOf: (whose: string | null) => string;
}

/** What to pick, and how the files the program exports are named. */
function endingsText({ exportPrefix }: HistoryImporter, endings: readonly string[], w: Writing) {
  const list = new Intl.ListFormat(w.tag, { type: "disjunction" }).format(endings);
  if (!exportPrefix || !endings.includes(TEXT)) return list;
  return w.t("import.files.named", { endings: list, prefix: exportPrefix });
}

function KeptRows(props: ProgramProps & { readonly kept: readonly FoundPlay[] }) {
  const { importer, nameOf, writing, onKept } = props;
  const { t, tag } = writing;
  return props.kept.map((kept) => (
    <ShNavRow
      key={kept.account}
      label={t("import.files.found")}
      description={joined(
        [nameOf(kept.whose), sizeText(kept.size, tag), whenLabel(kept.modified, tag)],
        t,
      )}
      onActivate={() => onKept(importer, kept)}
    />
  ));
}

function ChooseRow({ importer, writing, onChoose, endings }: ProgramProps & { endings: Endings }) {
  if (endings.length === 0) return null;
  return (
    <ShNavRow
      label={writing.t("import.files.choose")}
      description={endingsText(importer, endings, writing)}
      onActivate={() => onChoose(importer, endings)}
    />
  );
}

type Endings = readonly string[];

/** One program's ways in, the file it exports first where it exports one; none, no section. */
function Program(props: ProgramProps) {
  const { importer, readsDatabases } = props;
  const endings = endingsFor(importer, props.files, readsDatabases);
  const found = readsDatabases ? (props.found[importer.origin] ?? []) : [];
  if (found.length + endings.length === 0) return null;
  const rows = [
    <ChooseRow key="choose" {...props} endings={endings} />,
    <KeptRows key="kept" {...props} kept={found} />,
  ];
  return (
    <ShSection variant="page" title={importer.name}>
      {endings.includes(TEXT) ? rows : rows.reverse()}
    </ShSection>
  );
}

/** The page with no way in: an edition that binds neither files nor programs opens it by error. */
export const NoSource = ({ writing: { t } }: Pick<SourcesProps, "writing">): ReactNode => (
  <ShFocusable className="sh-focusable" focusable>
    <ShEmptyState title={t("import.files.none")} body={t("import.files.none-body")} />
  </ShFocusable>
);

/** That nothing is written yet, and what a database copied by hand may lack. */
function joinedNotes({ files, port, importers, readsDatabases, writing: { t } }: SourcesProps) {
  const picks = port ? importers.flatMap((each) => endingsFor(each, files, readsDatabases)) : [];
  const copy = picks.includes(".db") ? [t("import.files.copy")] : [];
  return [t("import.files.note"), ...copy].join(" ");
}

/** The first step: what there is to import from. */
export function Sources(props: SourcesProps) {
  const { files, port, importers, writing } = props;
  const { t } = writing;
  const nameOf = useAccountNames(props);
  if (!files && !port) return <NoSource writing={writing} />;
  return (
    <>
      {files ? (
        <ShSection variant="page" title="QuickLayer">
          <ShNavRow
            label={t("panel.file.label")}
            description={t("import.files.own")}
            onActivate={props.onOwn}
          />
        </ShSection>
      ) : null}
      {(port ? importers : []).map((importer) => (
        <Program key={importer.origin} {...props} importer={importer} nameOf={nameOf} />
      ))}
      <ShSection note={joinedNotes(props)} />
    </>
  );
}
