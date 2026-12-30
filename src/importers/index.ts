// Importers of other programs' history files, and the stages every import goes through.
export {
  type CheckRefusal,
  checkImport,
  type GameCheck,
  type ImportCheck,
  type NothingToAdd,
  type UnlinkedCheck,
} from "./check";
export type { ImportChoices } from "./choices";
export type { ChangedPlay, EditedPlay } from "./edited";
export type { HeldElsewhere } from "./elsewhere";
export type { LibraryShortcut, SourceGame } from "./games";
export type {
  HistoryImporter,
  ImportEngine,
  ImportRefusal,
  KnownFile,
  ReadContext,
  SourceDatabase,
} from "./importer";
export { type ImportNote, MAX_NOTE_NAMES, namedNote, type NoteCode } from "./notes";
export type { ImportTimes } from "./outcomes";
export type { DatedPlan } from "./plan";
export type { KeptPlay, PlayFileReason, PlayFilesPort, PlayText } from "./play-files";
export type {
  SourceReading,
  SourceSession,
  SourceTotal,
  StayedOut,
  StayedOutReason,
} from "./reading";
export {
  importerFor,
  type JsonMark,
  type KnownTables,
  type MarkedJson,
  recognizeJson,
  recognizeTables,
  type TablesMark,
} from "./recognition";
export type { GonePlay } from "./repeats";
export { type ImportRoom, roomFor } from "./room";
export type { RowGame, RowSession, RowTotal, SourceRows, UnknownRows } from "./rows";
export { HISTORY_IMPORTERS } from "./sources";
export {
  type ImportDone,
  type OpenImport,
  openImport,
  opensName,
  type RecognizedImport,
  readImport,
  recognizeImport,
  type StoreOptions,
  type StoreRefusal,
  storeImport,
  undoImport,
} from "./stages";
export { type TotalCheck, type TotalOutcome, totalChecks } from "./totals";
