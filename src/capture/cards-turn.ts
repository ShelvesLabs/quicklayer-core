// One set of cards beside the menu per client: of the editions loaded in it, only one draws them,
// whichever holds the capture. The one that leads draws them whenever it can, and another takes
// over once that one has no place left or fails.
import { createStore, type Store } from "../shared/store";
import type { LeaseState } from "./lease";

/** Where an edition draws its cards, usually their element or the menu's box. */
export interface CardsPlace {
  /** False once the client has dropped the place. */
  readonly isConnected: boolean;
}

/** What an edition knows of the turn. */
export interface CardsTurnState {
  /** This edition draws the cards now. */
  readonly mine: boolean;
  /** Another edition draws them now. */
  readonly elsewhere: boolean;
}

/** An edition's part in the turn. */
export interface CardsTurn {
  readonly state: Store<CardsTurnState>;
  /** Says whether this edition comes before the others: it says so while its cards are to show. */
  lead(leads: boolean): void;
  /** Says where this edition can draw the cards now, or null while it cannot. */
  offer(place: CardsPlace | null): void;
  /** Says its cards failed for good: until its place goes, any other edition with one draws
   *  before it. */
  giveUp(): void;
  /** Leaves the turn to the others (unload, update). Safe to call twice. */
  leave(): void;
}

// As the lease's: a change to the record's shape takes a new key.
const RECORD = Symbol.for("quicklayer.cards-turn.v1");

// How late the edition that leads may be as the menu opens before another draws in its place.
const LATE_MS = 250;

interface Seat {
  readonly owner: string;
  place: CardsPlace | null;
  failed: boolean;
  leads: boolean;
  readonly changed: () => void;
}

interface TurnRecord {
  /** Every edition in the turn. */
  seats: Seat[];
  /** Those with a place, in the order they got it or failed. */
  placed: Seat[];
  /** The one that draws. */
  drawing?: Seat;
  late?: ReturnType<typeof setTimeout>;
}

function recordOn(channel: object): TurnRecord {
  const found = Reflect.get(channel, RECORD) as TurnRecord | undefined;
  if (found) return found;
  const made: TurnRecord = { seats: [], placed: [] };
  Object.defineProperty(channel, RECORD, { value: made, configurable: true });
  return made;
}

// The one drawing stays while its place stands, so the cards never change hands while they show. A
// place put in the page after it was offered still counts when there is no other, and with every
// edition failed the last to fail stays, so none of them tries again.
function nextOf({ placed, drawing }: TurnRecord): Seat | undefined {
  const sound = placed.filter((seat) => !seat.failed);
  const standing = sound.filter((seat) => seat.place?.isConnected);
  if (drawing && standing.includes(drawing)) return drawing;
  return standing.find((seat) => seat.leads) ?? standing[0] ?? sound[0] ?? placed.at(-1);
}

// With the cards showing already, the one that leads draws the next time the menu opens.
const isAwaited = ({ seats, drawing }: TurnRecord, next: Seat) =>
  next !== drawing && seats.some((seat) => seat.leads && !seat.place);

function tell(seat: Seat): void {
  try {
    seat.changed();
  } catch {
    // One edition failing keeps no other from hearing.
  }
}

// The one to draw hears last, after the others took their cards away.
function give(record: TurnRecord, next: Seat | undefined): void {
  record.drawing = next;
  for (const seat of record.seats.filter((other) => other !== next)) tell(seat);
  if (next) tell(next);
}

function giveNext(record: TurnRecord): void {
  clearTimeout(record.late);
  record.late = undefined;
  give(record, nextOf(record));
}

// Telling the others may bring an offer back here, so what comes late is set before they hear.
function settle(record: TurnRecord): void {
  const next = nextOf(record);
  if (!next || !isAwaited(record, next)) {
    giveNext(record);
  } else if (!record.late) {
    record.late = setTimeout(() => giveNext(record), LATE_MS);
    give(record, undefined);
  }
}

// Those that go hear it before another edition gets the cards.
function drop(record: TurnRecord, gone: readonly Seat[]): void {
  const stays = (seat: Seat) => !gone.includes(seat);
  record.seats = record.seats.filter(stays);
  record.placed = record.placed.filter(stays);
  if (record.drawing && !stays(record.drawing)) record.drawing = undefined;
  gone.forEach(tell);
}

function toEnd(record: TurnRecord, seat: Seat): void {
  record.placed = record.placed.filter((other) => other !== seat);
  if (seat.place) record.placed.push(seat);
}

/**
 * Joins the cards' turn over the channel the editions share. An edition that holds the capture and
 * never joined, as one older than the turn, draws by itself: the others leave it the cards.
 *
 * @example
 * const turn = cardsTurn(globalThis, "my-edition", lease);
 * turn.state.subscribe(() => draw(turn.state.get().mine));
 * turn.offer(element);
 * // on unload
 * turn.leave();
 */
export function cardsTurn(
  channel: object,
  owner: string,
  lease: Pick<Store<{ readonly state: LeaseState | null }>, "get" | "subscribe">,
): CardsTurn {
  const record = recordOn(channel);
  const state = createStore<CardsTurnState>({ mine: false, elsewhere: false });
  const heldOutside = () => {
    const held = lease.get().state;
    if (held === null || held.held || held.holder === null) return false;
    return record.seats.every((other) => other.owner !== held.holder);
  };
  const now = (): CardsTurnState => {
    if (heldOutside()) return { mine: false, elsewhere: true };
    const { drawing } = record;
    return { mine: drawing === seat, elsewhere: drawing !== undefined && drawing !== seat };
  };
  const changed = () => {
    const was = state.get();
    const next = now();
    if (next.mine !== was.mine || next.elsewhere !== was.elsewhere) state.set(next);
  };
  const seat: Seat = { owner, place: null, failed: false, leads: false, changed };
  // The same edition loaded again: an earlier copy that went without leaving gives its seat up.
  drop(
    record,
    record.seats.filter((other) => other.owner === owner),
  );
  record.seats.push(seat);
  settle(record);
  const off = lease.subscribe(changed);
  const isSeated = () => record.seats.includes(seat);
  return {
    state,
    lead(leads) {
      if (!isSeated() || leads === seat.leads) return;
      seat.leads = leads;
      settle(record);
    },
    offer(place) {
      if (!isSeated()) return;
      const isNew = (seat.place === null) !== (place === null);
      seat.place = place;
      if (isNew) {
        seat.failed = false;
        toEnd(record, seat);
      }
      settle(record);
    },
    giveUp() {
      if (!isSeated() || !seat.place || seat.failed) return;
      seat.failed = true;
      toEnd(record, seat);
      settle(record);
    },
    leave() {
      off();
      if (!isSeated()) return;
      drop(record, [seat]);
      settle(record);
    },
  };
}
