// The programs whose history files this version reads.
import type { HistoryImporter } from "./importer";
import { source1 } from "./source-1";
import { source2 } from "./source-2";

/**
 * The importers this version has, in the order the choice shows them. Each one's `origin` never
 * changes and is never used again for another program.
 * @since 0.3.0
 */
export const HISTORY_IMPORTERS: readonly HistoryImporter[] = [source1, source2];
